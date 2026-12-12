from enum import Enum
from typing import List, Optional
from pydantic import BaseModel, Field


class SourceType(str, Enum):
    PLAY_STORE = "play_store"
    APP_STORE = "app_store"
    REDDIT = "reddit"
    TRUSTPILOT = "trustpilot"
    MOUTHSHUT = "mouthshut"
    QUORA = "quora"
    CONSUMER_COMPLAINTS = "consumer_complaints"
    PISSED_CONSUMER = "pissed_consumer"
    CONSUMER_COURT = "consumer_court"
    EARNINGS_TRANSCRIPT = "earnings_transcript"
    FORUM_YOUTUBE = "forum_youtube"
    SOCIAL_MEDIA = "social_media"
    CUSTOMER_INTERVIEW = "customer_interview"
    CUSTOM = "custom"


class ServiceCategory(str, Enum):
    SALON = "Salon & Grooming"
    CLEANING = "Home Cleaning"
    AC_APPLIANCE = "AC & Appliances"
    PLUMBING_ELECTRICAL = "Plumbing, Electrical & Carpentry"
    PEST_CONTROL = "Pest Control"
    PAINTING = "Painting & Waterproofing"
    MULTI_OR_GENERAL = "Multi-Category / General"
    OTHER = "Other"


class ExperiencePolarity(str, Enum):
    POSITIVE = "Positive"
    NEUTRAL = "Neutral / Okay"
    NEGATIVE = "Negative"


class RepeatBehavior(str, Enum):
    REPEAT_USER = "Repeat User"
    ONE_TIME_SILENT_CHURN = "One-Time / Silent Churn Risk"
    SWITCHED_TO_LOCAL = "Switched to Local Alternative"
    FAILURE_CHURN = "Churned Due to Service Failure"
    UNKNOWN = "Unknown"


class ExternalAlternative(str, Enum):
    LOCAL_BHAIYA = "Local Provider / Bhaiya"
    SOCIETY_WATCHMAN = "Society / Watchman / Electrician"
    WHATSAPP_NEIGHBOUR = "Neighbour / WhatsApp Group"
    MAID_COOK = "Domestic Help / Maid"
    DIY = "DIY / Self"
    NONE = "None Mentioned"


class MetricLever(str, Enum):
    P_NEED = "P_need (Need Recognition & Timing)"
    P_RECALL = "P_recall (Category Recall & Mental Availability)"
    P_CHOOSE_UC = "P_choose_uc (Choosing UC vs Local Alternatives)"
    P_COMPLETE = "P_complete (Booking Clarity & Completion)"
    OUT_OF_SCOPE = "Out of Scope (Pricing / Discounts / Pro Ops)"


class RawFeedbackItem(BaseModel):
    id: str
    source: SourceType
    rating: Optional[int] = None
    title: Optional[str] = None
    text: str
    author_context: Optional[str] = None
    url: Optional[str] = None
    created_at: Optional[str] = None


class AnalyzedFeedbackItem(BaseModel):
    id: str
    source: SourceType
    rating: Optional[int] = None
    raw_text: str
    category: ServiceCategory
    city_tier: str = Field(description="Metro, Tier-2, or Unspecified")
    household_type: str = Field(
        default="Unspecified",
        description="Working Couple / Family, Bachelor / Flatmates, Family with Elderly, or Unspecified",
    )
    need_trigger: str = Field(
        default="Unspecified",
        description="Breakdown / Emergency, Seasonal / Guest Event, Routine / Recurring, or Unspecified",
    )
    experience_polarity: ExperiencePolarity
    is_service_failure_rant: bool = Field(
        description="True if primarily a complaint about no-show, damage, refund, or rude pro."
    )
    repeat_behavior: RepeatBehavior
    external_alternative: ExternalAlternative
    metric_lever: MetricLever
    opportunity_theme: str = Field(
        description="Concise 3-6 word behavioral theme, e.g., 'Single-category mental lock-in'"
    )
    why_repeat_or_not: str = Field(
        description="1-sentence explanation of why the customer returned or did not return."
    )
    verbatim_quote: str = Field(
        description="Short exact quote from raw_text capturing the behavioral signal."
    )
    confidence: float = Field(ge=0.0, le=1.0)


class FetchPublicDataRequest(BaseModel):
    play_store_count: int = Field(default=30, ge=0, le=100)
    play_store_ratings: List[int] = Field(default=[3, 4, 5, 1, 2])
    app_store_count: int = Field(default=20, ge=0, le=50)
    reddit_limit: int = Field(default=25, ge=0, le=60)
    reddit_days: int = Field(default=365, ge=0, le=3650)
    news_limit: int = Field(default=10, ge=0, le=30)
    reddit_queries: List[str] = Field(
        default=[
            "Urban Company",
            "deep cleaning",
            "AC service",
            "plumber electrician",
        ]
    )


class AnalyzeBatchRequest(BaseModel):
    items: List[RawFeedbackItem]
    api_key_override: Optional[str] = None


class CustomTextIngestRequest(BaseModel):
    source: SourceType = SourceType.CUSTOM
    raw_blob: str
    delimiter: str = "---"
    import_mode: str = "multiple"


class GoldenSetItem(BaseModel):
    id: str
    text: str
    source: SourceType = SourceType.CUSTOM
    rating: Optional[int] = None
    human_category: ServiceCategory
    human_is_failure_rant: bool
    human_repeat_behavior: RepeatBehavior
    human_metric_lever: MetricLever
    human_notes: Optional[str] = None


class GoldenSetEvalRequest(BaseModel):
    items: List[GoldenSetItem]
    api_key_override: Optional[str] = None
