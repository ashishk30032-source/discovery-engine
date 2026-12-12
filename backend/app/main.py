import io
import json
import os
from pathlib import Path
from typing import List

import truststore
truststore.inject_into_ssl()

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pypdf import PdfReader

from app.analyzer import (
    analyze_batch_with_gemini,
    answer_custom_question,
    build_analytics_summary,
    evaluate_golden_set,
)
from app.models import (
    AnalyzeBatchRequest,
    AnalyzedFeedbackItem,
    CustomTextIngestRequest,
    FetchPublicDataRequest,
    GoldenSetEvalRequest,
    GoldenSetItem,
    RawFeedbackItem,
    SourceType,
)
from app.scrapers import (
    fetch_app_store_reviews,
    fetch_play_store_reviews,
    fetch_public_news_earnings,
    fetch_reddit_discussions,
    parse_custom_blob,
)

load_dotenv()

app = FastAPI(
    title="Urban Company — AI Customer Discovery Engine",
    description="Public-data behavioral discovery engine for 90-day repeat booking growth.",
    version="1.0.0",
)

cors_origins = [
    o.strip()
    for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health():
    has_env_key = bool(
        os.getenv("GEMINI_API_KEY") and os.getenv("GEMINI_API_KEY") != "your_gemini_api_key_here"
    )
    model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    return {"status": "ok", "has_env_gemini_key": has_env_key, "model": model}


@app.post("/api/ingest/public")
async def ingest_public_data(req: FetchPublicDataRequest):
    play_items = fetch_play_store_reviews(
        count=req.play_store_count,
        ratings=req.play_store_ratings,
    )
    app_items = await fetch_app_store_reviews(count=req.app_store_count)
    reddit_items, reddit_warning = await fetch_reddit_discussions(
        queries=req.reddit_queries,
        limit=req.reddit_limit,
        days=req.reddit_days,
    )
    news_items = await fetch_public_news_earnings(limit=req.news_limit)

    all_items: List[RawFeedbackItem] = play_items + app_items + reddit_items + news_items
    return {
        "counts": {
            "play_store": len(play_items),
            "app_store": len(app_items),
            "reddit": len(reddit_items),
            "news_earnings": len(news_items),
            "total": len(all_items),
        },
        "warnings": [w for w in [reddit_warning] if w],
        "items": [item.model_dump() for item in all_items],
    }


@app.post("/api/ingest/custom")
def ingest_custom_text(req: CustomTextIngestRequest):
    items = parse_custom_blob(
        req.raw_blob,
        source=req.source,
        delimiter=req.delimiter,
        import_mode=req.import_mode,
    )
    return {
        "count": len(items),
        "items": [item.model_dump() for item in items],
    }


@app.post("/api/ingest/file")
async def ingest_uploaded_file(
    file: UploadFile = File(...),
    source: SourceType = Form(SourceType.EARNINGS_TRANSCRIPT),
):
    filename = (file.filename or "").lower()
    content_bytes = await file.read()
    text = ""
    if filename.endswith(".pdf"):
        reader = PdfReader(io.BytesIO(content_bytes))
        text = "\n\n".join((page.extract_text() or "") for page in reader.pages)
    elif filename.endswith(".txt") or filename.endswith(".md") or filename.endswith(".csv"):
        text = content_bytes.decode("utf-8", errors="ignore")
    else:
        raise HTTPException(status_code=400, detail="Unsupported file type. Upload .txt, .md, .csv, or .pdf.")

    # Split into ~1000-char paragraph chunks for clean LLM extraction
    paragraphs = [p.strip() for p in text.split("\n\n") if len(p.strip()) >= 30]
    if not paragraphs:
        paragraphs = [text[i : i + 1000].strip() for i in range(0, len(text), 1000) if len(text[i : i + 1000].strip()) >= 30]

    items = parse_custom_blob("\n---\n".join(paragraphs[:40]), source=source, delimiter="---")
    return {
        "count": len(items),
        "items": [item.model_dump() for item in items],
    }


@app.post("/api/analyze")
def analyze_feedback(req: AnalyzeBatchRequest):
    try:
        analyzed = analyze_batch_with_gemini(
            items=req.items,
            api_key_override=req.api_key_override,
        )
        summary = build_analytics_summary(analyzed)
        return {
            "summary": summary,
            "items": [a.model_dump() for a in analyzed],
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Analysis failed: {str(e)}")


@app.post("/api/summarize")
def summarize_analyzed(items: List[AnalyzedFeedbackItem]):
    return {"summary": build_analytics_summary(items)}


from pydantic import BaseModel as _PydBase


class AskQuestionRequest(_PydBase):
    question: str
    items: List[AnalyzedFeedbackItem]


@app.post("/api/ask")
def ask_discovery_engine(req: AskQuestionRequest):
    try:
        return answer_custom_question(req.question, req.items)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Question failed: {str(e)}")


@app.get("/api/golden-set/sample")
def get_sample_golden_set():
    sample_path = Path(__file__).parent / "golden_set_sample.json"
    with open(sample_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return {"items": data}


@app.post("/api/golden-set/evaluate")
def run_golden_set_evaluation(req: GoldenSetEvalRequest):
    try:
        validated = [GoldenSetItem.model_validate(i) for i in req.items]
        result = evaluate_golden_set(
            golden_items=validated,
            api_key_override=req.api_key_override,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Golden set evaluation failed: {str(e)}")


# Optional: serve built React frontend in production if dist exists
frontend_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if frontend_dist.exists():
    app.mount("/", StaticFiles(directory=str(frontend_dist), html=True), name="static")
