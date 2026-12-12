import json
import os
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional

from google import genai
from google.genai import types
from pydantic import BaseModel

from app.models import (
    AnalyzedFeedbackItem,
    ExternalAlternative,
    GoldenSetItem,
    MetricLever,
    RawFeedbackItem,
    RepeatBehavior,
)


class _BatchExtractionResponse(BaseModel):
    results: List[AnalyzedFeedbackItem]


SYSTEM_INSTRUCTION = """You are a Senior Consumer Growth Product Researcher at Urban Company (India).
Your job is to analyze public customer feedback, Reddit household discussions, and earnings/forum excerpts
to understand WHY customers do or do not book another service within 90 days of a completed booking.

CRITICAL RULES:
1. Do NOT default to 'bad experience' or 'needs discounts'. Pay special attention to customers who had an OKAY or GOOD experience (3-5 stars, or neutral Reddit posts) yet STILL did not return or used a local alternative.
2. Separate `is_service_failure_rant` (no-shows, damage, rude pro, refund fights) from non-failure behavioral signals (forgot UC does this category, defaulted to watchman/WhatsApp/local bhaiya, didn't realize maintenance was due, single-category lock-in).
3. Map each item to the most accurate `metric_lever`:
   - P_need: Customer didn't realize/remember a home maintenance or personal service need was due.
   - P_recall: Customer had a need later, but didn't think of UC (e.g., "I only use UC for Salon, didn't know/think of them for plumbing").
   - P_choose_uc: Customer knew UC exists, but chose a local bhaiya, society watchman, WhatsApp group, maid, or DIY instead (explain why in `why_repeat_or_not`).
   - P_complete: Customer tried to book again on UC but hit clarity/UX/slot-selection friction.
   - Out of Scope: Purely about pricing, discounts, coupons, memberships, or pro payouts/supply ops.
4. For `opportunity_theme`, pick the BEST-FITTING canonical theme from this list whenever applicable (so similar signals cluster together instead of creating singletons):
   - "Single-Category Mental Lock-In"
   - "Defaulting to Local / Watchman / WhatsApp"
   - "Post-Service Memory & Trigger Gap"
   - "Package Selection & Booking Friction"
   - "Episodic / Occasion-Only Usage"
   - "Support & Communication Friction"
   - "Positive Repeat & Reliability"
   - "General App Praise (No Churn Signal)"
5. Keep `verbatim_quote` grounded in the actual input text. Never invent quotes."""


def _get_client(api_key_override: Optional[str] = None) -> genai.Client:
    key = (api_key_override or os.getenv("GEMINI_API_KEY") or "").strip()
    if not key or key == "your_gemini_api_key_here":
        raise ValueError("Missing Gemini API key. Set GEMINI_API_KEY in .env or provide it in the UI.")
    return genai.Client(api_key=key)


def _analyze_chunk(
    chunk: List[RawFeedbackItem],
    client: genai.Client,
    model_name: str,
) -> List[AnalyzedFeedbackItem]:
    payload = [
        {
            "id": item.id,
            "source": item.source.value,
            "rating": item.rating,
            "text": item.text,
        }
        for item in chunk
    ]
    prompt = (
        "Analyze each feedback item below and return structured behavioral extractions "
        "matching the exact schema. Preserve each item's `id`, `source`, `rating`, and `raw_text`.\n\n"
        f"ITEMS:\n{json.dumps(payload, ensure_ascii=False)}"
    )

    candidate_models = [model_name, "gemini-3.5-flash", "gemini-4-hydrogen"]
    response = None
    last_err = None
    for attempt in range(3):
        target_model = candidate_models[min(attempt, len(candidate_models) - 1)]
        try:
            response = client.models.generate_content(
                model=target_model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_INSTRUCTION,
                    response_mime_type="application/json",
                    response_schema=_BatchExtractionResponse,
                    temperature=0.1,
                ),
            )
            break
        except Exception as err:
            last_err = err
            if "503" in str(err) or "UNAVAILABLE" in str(err) or "429" in str(err):
                time.sleep(1.0 * (attempt + 1))
                continue
            raise
    if response is None:
        raise last_err

    parsed = _BatchExtractionResponse.model_validate_json(response.text)
    by_id = {x.id: x for x in chunk}
    out: List[AnalyzedFeedbackItem] = []
    for res in parsed.results:
        if res.id in by_id:
            res.raw_text = by_id[res.id].text
            res.source = by_id[res.id].source
            res.rating = by_id[res.id].rating
        out.append(res)
    return out


def analyze_batch_with_gemini(
    items: List[RawFeedbackItem],
    api_key_override: Optional[str] = None,
    batch_size: int = 15,
) -> List[AnalyzedFeedbackItem]:
    if not items:
        return []

    client = _get_client(api_key_override)
    model_name = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    chunks = [items[i : i + batch_size] for i in range(0, len(items), batch_size)]

    if len(chunks) == 1:
        return _analyze_chunk(chunks[0], client, model_name)

    analyzed: List[AnalyzedFeedbackItem] = []
    with ThreadPoolExecutor(max_workers=min(4, len(chunks))) as pool:
        for chunk_results in pool.map(lambda c: _analyze_chunk(c, client, model_name), chunks):
            analyzed.extend(chunk_results)

    return analyzed


def build_analytics_summary(items: List[AnalyzedFeedbackItem]) -> Dict[str, Any]:
    """Compute mutually-exclusive funnel counts & bias-corrected opportunity clusters."""
    total = len(items)
    if total == 0:
        return {
            "total_items": 0,
            "failure_rants_count": 0,
            "non_failure_count": 0,
            "out_of_scope_count": 0,
            "controllable_non_failure_count": 0,
            "source_breakdown": {},
            "raw_lever_counts": {},
            "bias_corrected_lever_counts": {},
            "category_breakdown": {},
            "alternatives_breakdown": {},
            "alternatives_mentions_count": 0,
            "repeat_behavior_breakdown": {},
            "opportunity_clusters": [],
            "excluded_records": [],
        }

    # Mutually exclusive partition: total == failure_rants + non_failure_out_of_scope + controllable
    failure_rants = [x for x in items if x.is_service_failure_rant]
    non_failure = [x for x in items if not x.is_service_failure_rant]
    non_failure_out_of_scope = [
        x for x in non_failure if x.metric_lever == MetricLever.OUT_OF_SCOPE
    ]
    controllable = [
        x for x in non_failure if x.metric_lever != MetricLever.OUT_OF_SCOPE
    ]

    source_counts = Counter(x.source.value for x in items)
    raw_levers = Counter(x.metric_lever.value for x in items)
    corrected_levers = Counter(x.metric_lever.value for x in non_failure)
    categories = Counter(
        x.category.value
        for x in non_failure
        if x.category.value != "Multi-Category / General"
    )
    alt_items = [
        x.external_alternative.value
        for x in non_failure
        if x.external_alternative != ExternalAlternative.NONE
    ]
    alternatives = Counter(alt_items)
    repeat_behaviors = Counter(x.repeat_behavior.value for x in items)

    theme_groups: Dict[str, List[AnalyzedFeedbackItem]] = defaultdict(list)
    for item in controllable:
        normalized_theme = item.opportunity_theme.strip().title()
        theme_groups[normalized_theme].append(item)

    opportunity_clusters = []
    denom = max(1, len(controllable))
    for theme, group in sorted(theme_groups.items(), key=lambda kv: len(kv[1]), reverse=True):
        top_lever = Counter(x.metric_lever.value for x in group).most_common(1)[0][0]
        cats = [x.category.value for x in group if x.category.value != "Multi-Category / General"]
        top_cat = Counter(cats).most_common(1)[0][0] if cats else "—"
        alts = [x.external_alternative.value for x in group if x.external_alternative != ExternalAlternative.NONE]
        top_alt = Counter(alts).most_common(1)[0][0] if alts else "—"
        pos_count = sum(1 for x in group if x.experience_polarity.value == "Positive")
        is_strength = (
            "praise" in theme.lower()
            or "positive" in theme.lower()
            or (pos_count == len(group) and all(x.repeat_behavior == RepeatBehavior.REPEAT_USER for x in group))
        )
        opportunity_clusters.append(
            {
                "theme": theme,
                "signal_type": "Strength" if is_strength else "Friction / Opportunity",
                "count": len(group),
                "low_evidence": len(group) < 3,
                "share_of_controllable_pct": round((len(group) / denom) * 100, 1),
                "primary_lever": top_lever,
                "top_category": top_cat,
                "top_alternative": top_alt,
                "sample_quotes": [x.verbatim_quote for x in group[:3]],
                "records": [
                    {
                        "id": x.id,
                        "source": x.source.value,
                        "rating": x.rating,
                        "quote": x.verbatim_quote,
                        "reason": x.why_repeat_or_not,
                        "raw_text": x.raw_text,
                    }
                    for x in group
                ],
            }
        )

    excluded_records = [
        {
            "id": x.id,
            "source": x.source.value,
            "rating": x.rating,
            "bucket": "Service Failure Rant" if x.is_service_failure_rant else "Out-of-Scope (Price / Ops)",
            "reason": x.why_repeat_or_not,
            "raw_text": x.raw_text,
        }
        for x in (failure_rants + non_failure_out_of_scope)
    ]

    return {
        "total_items": total,
        "failure_rants_count": len(failure_rants),
        "non_failure_count": len(non_failure),
        "out_of_scope_count": len(non_failure_out_of_scope),
        "controllable_non_failure_count": len(controllable),
        "source_breakdown": dict(source_counts),
        "raw_lever_counts": dict(raw_levers),
        "bias_corrected_lever_counts": dict(corrected_levers),
        "category_breakdown": dict(categories),
        "alternatives_breakdown": dict(alternatives),
        "alternatives_mentions_count": len(alt_items),
        "repeat_behavior_breakdown": dict(repeat_behaviors),
        "opportunity_clusters": opportunity_clusters[:15],
        "excluded_records": excluded_records[:50],
    }


class _CustomQuestionResponse(BaseModel):
    answer: str
    evidence_count: int
    sample_quotes: List[str]


def answer_custom_question(
    question: str,
    items: List[AnalyzedFeedbackItem],
    api_key_override: Optional[str] = None,
) -> Dict[str, Any]:
    """Answer any user research question strictly grounded in the analyzed corpus."""
    if not items or not question.strip():
        return {"answer": "No analyzed records or question provided.", "evidence_count": 0, "sample_quotes": []}

    client = _get_client(api_key_override)
    model_name = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

    compact_records = [
        {
            "source": x.source.value,
            "category": x.category.value,
            "city": x.city_tier,
            "household": x.household_type,
            "trigger": x.need_trigger,
            "repeat": x.repeat_behavior.value,
            "alt": x.external_alternative.value,
            "theme": x.opportunity_theme,
            "why": x.why_repeat_or_not,
            "quote": x.verbatim_quote,
        }
        for x in items[:80]
    ]

    prompt = (
        "Answer the PM's research question below using ONLY the analyzed records provided. "
        "Be concise (2-4 sentences). Cite exact counts where clear, include up to 2 short verbatim quotes "
        "from the records, and honestly state if the current corpus lacks evidence for part of the question "
        "(e.g., suggesting what to probe in user interviews). Never invent data.\n\n"
        f"QUESTION: {question.strip()}\n\n"
        f"ANALYZED RECORDS ({len(compact_records)}):\n{json.dumps(compact_records, ensure_ascii=False)}"
    )

    response = client.models.generate_content(
        model=model_name,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=_CustomQuestionResponse,
            temperature=0.1,
        ),
    )
    parsed = _CustomQuestionResponse.model_validate_json(response.text)
    return parsed.model_dump()


def evaluate_golden_set(
    golden_items: List[GoldenSetItem],
    api_key_override: Optional[str] = None,
) -> Dict[str, Any]:
    """Run Gemini on hand-labelled Golden Set and compute agreement metrics for the AI Evidence Log."""
    raw_items = [
        RawFeedbackItem(
            id=g.id,
            source=g.source,
            rating=g.rating,
            text=g.text,
        )
        for g in golden_items
    ]
    predictions = analyze_batch_with_gemini(raw_items, api_key_override=api_key_override)
    pred_by_id = {p.id: p for p in predictions}

    comparisons = []
    cat_matches = 0
    rant_matches = 0
    repeat_matches = 0
    lever_matches = 0

    for g in golden_items:
        p = pred_by_id.get(g.id)
        if not p:
            continue
        cat_ok = p.category == g.human_category
        rant_ok = p.is_service_failure_rant == g.human_is_failure_rant
        repeat_ok = p.repeat_behavior == g.human_repeat_behavior
        lever_ok = p.metric_lever == g.human_metric_lever

        cat_matches += int(cat_ok)
        rant_matches += int(rant_ok)
        repeat_matches += int(repeat_ok)
        lever_matches += int(lever_ok)

        comparisons.append(
            {
                "id": g.id,
                "text": g.text,
                "human_category": g.human_category.value,
                "ai_category": p.category.value,
                "category_match": cat_ok,
                "human_is_failure_rant": g.human_is_failure_rant,
                "ai_is_failure_rant": p.is_service_failure_rant,
                "rant_match": rant_ok,
                "human_repeat_behavior": g.human_repeat_behavior.value,
                "ai_repeat_behavior": p.repeat_behavior.value,
                "repeat_match": repeat_ok,
                "human_metric_lever": g.human_metric_lever.value,
                "ai_metric_lever": p.metric_lever.value,
                "lever_match": lever_ok,
                "ai_theme": p.opportunity_theme,
                "ai_reason": p.why_repeat_or_not,
                "human_notes": g.human_notes,
            }
        )

    n = max(1, len(comparisons))
    is_live_sample = all(g.id.startswith("live_gs_") for g in golden_items)
    if is_live_sample:
        overall = round(((rant_matches + lever_matches) / (2 * n)) * 100, 1)
        cat_pct = None
    else:
        overall = round(
            ((cat_matches + rant_matches + repeat_matches + lever_matches) / (4 * n)) * 100,
            1,
        )
        cat_pct = round((cat_matches / n) * 100, 1)

    return {
        "total_evaluated": len(comparisons),
        "agreement_rates": {
            "category_pct": cat_pct,
            "failure_rant_filter_pct": round((rant_matches / n) * 100, 1),
            "repeat_behavior_pct": round((repeat_matches / n) * 100, 1),
            "metric_lever_pct": round((lever_matches / n) * 100, 1),
            "overall_avg_pct": overall,
        },
        "comparisons": comparisons,
    }
