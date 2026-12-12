from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import hashlib
import html
import re
import xml.etree.ElementTree as ET
from typing import List
import httpx
from google_play_scraper import Sort, reviews as gp_reviews

from app.models import RawFeedbackItem, SourceType

UC_PLAY_APP_ID = "com.urbanclap.urbanclap"
UC_IOS_APP_ID = "1032480595"
INDIA_SUBS_SET = {
    "india", "bangalore", "mumbai", "delhi", "pune", "hyderabad", "chennai",
    "kolkata", "indianrealestate", "twoxindia", "indianskincareaddicts",
    "askindia", "indianworkplace", "gurgaon", "noida", "ahmedabad",
}
INDIA_KEYWORDS = (
    "urban company", "urbanclap", "bangalore", "bengaluru", "mumbai",
    "delhi", "pune", "hyderabad", "chennai", "gurgaon", "noida", "india",
)
HOME_SERVICE_KEYWORDS = (
    "urban company", "urbanclap", "ac ", "air conditioner", "deep clean",
    "cleaning", "plumber", "plumbing", "electrician", "carpenter", "salon",
    "haircut", "pest control", "maid", "chimney", "geyser", "appliance",
    "washing machine", "sofa", "bathroom", "repair", "technician",
)
OFFTOPIC_SUBS = {
    "flatmatesmumbai", "travelinindia", "globaloffensivetrade",
    "indianworkplace", "puneclassifieds", "developersindia",
}
NOISE_KEYWORDS = (
    "jobminglr", "hiring", "vacancy", "work culture", "salary",
    "ctc", "resume", "job opening", "flatmate", "roommate", "pg available",
)


def _make_id(prefix: str, text: str) -> str:
    digest = hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()[:10]
    return f"{prefix}_{digest}"


def fetch_play_store_reviews(
    count: int = 30,
    ratings: List[int] = (3, 4, 5, 1, 2),
) -> List[RawFeedbackItem]:
    """Fetch public Google Play Store reviews stratified by star rating to mitigate 1-star bias."""
    if count <= 0:
        return []

    items: List[RawFeedbackItem] = []
    seen_ids = set()
    per_rating = max(1, count // max(1, len(ratings)))

    for score in ratings:
        try:
            result, _ = gp_reviews(
                UC_PLAY_APP_ID,
                lang="en",
                country="in",
                sort=Sort.NEWEST,
                count=per_rating,
                filter_score_with=score,
            )
            for r in result:
                content = (r.get("content") or "").strip()
                if len(content) < 20:
                    continue
                item_id = _make_id("ps", f"{r.get('reviewId', '')}_{content}")
                if item_id in seen_ids:
                    continue
                seen_ids.add(item_id)
                created_raw = str(r.get("at") or "")[:10]
                items.append(
                    RawFeedbackItem(
                        id=item_id,
                        source=SourceType.PLAY_STORE,
                        rating=r.get("score"),
                        text=content,
                        author_context=f"Play Store ({r.get('score')}★)",
                        created_at=created_raw or None,
                    )
                )
        except Exception:
            continue

    return items[:count]


async def fetch_app_store_reviews(count: int = 20) -> List[RawFeedbackItem]:
    """Fetch public Apple App Store India RSS reviews."""
    if count <= 0:
        return []

    url = f"https://itunes.apple.com/in/rss/customerreviews/id={UC_IOS_APP_ID}/sortBy=mostRecent/json"
    items: List[RawFeedbackItem] = []
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(url, headers={"User-Agent": "UC-Discovery-Engine/1.0"})
            if resp.status_code != 200:
                return []
            data = resp.json()
            entries = data.get("feed", {}).get("entry", [])
            for entry in entries:
                content = entry.get("content", {}).get("label", "").strip()
                title = entry.get("title", {}).get("label", "").strip()
                rating_str = entry.get("im:rating", {}).get("label")
                if not content or len(content) < 20:
                    continue
                rating = int(rating_str) if rating_str and rating_str.isdigit() else None
                full_text = f"{title}. {content}" if title else content
                updated_str = (entry.get("updated", {}).get("label", "") or "")[:10]
                items.append(
                    RawFeedbackItem(
                        id=_make_id("ios", full_text),
                        source=SourceType.APP_STORE,
                        rating=rating,
                        title=title,
                        text=full_text,
                        author_context=f"App Store ({rating}★)" if rating else "App Store",
                        created_at=updated_str or None,
                    )
                )
                if len(items) >= count:
                    break
    except Exception:
        return []

    return items


async def fetch_reddit_discussions(
    queries: List[str],
    limit: int = 25,
    days: int = 365,
) -> tuple[List[RawFeedbackItem], str | None]:
    """Fetch live public Reddit posts from Indian city & household communities via PullPush."""
    if limit <= 0 or not queries:
        return [], None

    items: List[RawFeedbackItem] = []
    seen_ids = set()
    headers = {"User-Agent": "UC-PM-Research/1.0"}
    after_ts = (
        int(datetime.now(timezone.utc).timestamp()) - (days * 86400)
        if days and days > 0
        else None
    )

    async with httpx.AsyncClient(timeout=15.0, headers=headers) as client:
        for q in queries:
            try:
                url = "https://api.pullpush.io/reddit/search/submission/"
                sub_match = re.match(r"^\s*r/([A-Za-z0-9_]+)\s+(.+)$", q)
                if sub_match:
                    params = {"subreddit": sub_match.group(1), "q": sub_match.group(2).strip(), "size": 25}
                else:
                    params = {"q": q, "size": 25}
                if after_ts:
                    params["after"] = after_ts
                resp = await client.get(url, params=params)
                if resp.status_code != 200:
                    continue
                posts = resp.json().get("data", [])
                for post in posts:
                    title = (post.get("title") or "").strip()
                    selftext = (post.get("selftext") or "").strip()
                    if selftext in ("[removed]", "[deleted]"):
                        selftext = ""
                    sub = (post.get("subreddit") or "reddit").strip()
                    combined = f"[r/{sub}] {title}\n{selftext}".strip()
                    lower_all = combined.lower()
                    if sub.lower() in OFFTOPIC_SUBS:
                        continue
                    if any(nk in lower_all for nk in NOISE_KEYWORDS):
                        continue
                    if sub.lower() not in INDIA_SUBS_SET and not any(k in lower_all for k in INDIA_KEYWORDS):
                        continue
                    if not any(k in lower_all for k in HOME_SERVICE_KEYWORDS):
                        continue
                    if len(combined) < 35:
                        continue
                    combined = combined[:1400]
                    # Dedupe by normalized text so cross-posted/duplicate titles don't repeat
                    norm_key = re.sub(r"\s+", " ", title.lower())
                    item_id = _make_id("rd", norm_key or combined)
                    if item_id in seen_ids:
                        continue
                    seen_ids.add(item_id)
                    utc_ts = post.get("created_utc")
                    date_str = (
                        datetime.fromtimestamp(float(utc_ts), tz=timezone.utc).strftime("%Y-%m-%d")
                        if utc_ts
                        else None
                    )
                    items.append(
                        RawFeedbackItem(
                            id=item_id,
                            source=SourceType.REDDIT,
                            title=title,
                            text=combined,
                            author_context=f"r/{sub}",
                            url=f"https://www.reddit.com{post.get('permalink', '')}",
                            created_at=date_str,
                        )
                    )
                    if len(items) >= limit:
                        return items, None
            except Exception:
                continue

    return items, None


async def fetch_public_news_earnings(limit: int = 10) -> List[RawFeedbackItem]:
    """Fetch public Urban Company earnings, investor, and industry news via Google News India RSS."""
    if limit <= 0:
        return []
    url = "https://news.google.com/rss/search?q=Urban+Company+earnings+OR+repeat+customers+OR+home+services&hl=en-IN&gl=IN&ceid=IN:en"
    items: List[RawFeedbackItem] = []
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(url)
            if resp.status_code != 200:
                return []
            root = ET.fromstring(resp.text)
            for node in root.findall(".//item"):
                title = html.unescape((node.findtext("title") or "").strip())
                desc_raw = html.unescape(node.findtext("description") or "")
                desc = re.sub(r"<[^>]+>", " ", desc_raw).strip()
                desc = re.sub(r"\s+", " ", desc)
                if not title and not desc:
                    continue
                if title and desc and (title[:45].lower() in desc.lower() or desc[:45].lower() in title.lower()):
                    text = desc if len(desc) >= len(title) else title
                else:
                    text = f"{title}. {desc}".strip(". ")
                if len(text) < 25:
                    continue
                pub_raw = node.findtext("pubDate") or ""
                pub_date = None
                try:
                    if pub_raw:
                        pub_date = parsedate_to_datetime(pub_raw).strftime("%Y-%m-%d")
                except Exception:
                    pub_date = None
                items.append(
                    RawFeedbackItem(
                        id=_make_id("news", title),
                        source=SourceType.EARNINGS_TRANSCRIPT,
                        title=title,
                        text=text[:1200],
                        author_context="Google News IN",
                        url=node.findtext("link"),
                        created_at=pub_date,
                    )
                )
                if len(items) >= limit:
                    break
    except Exception:
        return []
    return items


def parse_custom_blob(
    raw_blob: str,
    source: SourceType,
    delimiter: str = "---",
    import_mode: str = "multiple",
) -> List[RawFeedbackItem]:
    """Split pasted transcripts, YouTube comments, or forum threads into feedback items."""
    if import_mode == "single_doc":
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n+", raw_blob) if len(p.strip()) >= 30]
        if not paragraphs and len(raw_blob.strip()) >= 20:
            text = raw_blob.strip()
            paragraphs = [text[i : i + 1000].strip() for i in range(0, len(text), 1000)]
        chunks = paragraphs[:40]
    elif delimiter and delimiter in raw_blob:
        chunks = [c.strip() for c in raw_blob.split(delimiter) if len(c.strip()) >= 3]
    else:
        chunks = [c.strip() for c in raw_blob.splitlines() if len(c.strip()) >= 3]

    return [
        RawFeedbackItem(
            id=_make_id("cust", chunk),
            source=source,
            text=chunk[:1500],
            author_context=source.value,
        )
        for chunk in chunks
    ]
