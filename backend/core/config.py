"""
SL Academy Platform - Configuration Management
Loads and validates environment variables using Pydantic Settings
"""

from typing import List, Optional
from urllib.parse import quote

from pydantic import AliasChoices, Field, field_validator
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables"""

    # pydantic-settings v2: model_config replaces the inner Config class.
    # populate_by_name=True lets code access fields by their Python name even
    # when a validation_alias is set (e.g. settings.supabase_anon_key works).
    model_config = SettingsConfigDict(
        env_file=".env",
        case_sensitive=False,
        extra="ignore",
        populate_by_name=True,
    )

    # Supabase Configuration
    # supabase_url, supabase_service_key, supabase_jwt_secret: the env var name
    # matches the uppercased field name, so no alias needed.
    supabase_url: str = Field(default="https://placeholder.supabase.co")
    # Railway uses SUPABASE_KEY (not SUPABASE_ANON_KEY) — alias both names so
    # either convention works.
    supabase_anon_key: str = Field(
        default="placeholder",
        validation_alias=AliasChoices("SUPABASE_KEY", "SUPABASE_ANON_KEY"),
    )
    supabase_service_key: str = Field(default="placeholder")
    # JWT secret for local token validation (Settings > API > JWT Secret in Supabase dashboard)
    supabase_jwt_secret: str = Field(default="")
    # Strict local JWT validation settings. These are intentionally empty by
    # default so production startup cannot silently trust another issuer.
    supabase_jwt_issuer: str = Field(default="")
    supabase_jwt_audience: str = Field(default="")
    jwt_clock_skew_seconds: int = Field(default=60, ge=0, le=300)
    allow_remote_jwt_fallback: bool = Field(default=False)
    jwt_validation_timeout_seconds: float = Field(default=8.0, gt=0, le=30)

    # Database
    # S4.3: In production, point to Supabase Pooler (port 6543, transaction mode)
    # to avoid exhausting direct Postgres connections under load.
    # Example: postgresql://postgres.[project]:[pwd]@aws-0-[region].pooler.supabase.com:6543/postgres
    database_url: str = Field(default="postgresql://localhost")

    # API Configuration
    api_host: str = Field(default="0.0.0.0")
    api_port: int = Field(default=8000)
    api_reload: bool = Field(default=False)

    # CORS Configuration — raw comma-separated string; use cors_origins_list to get the parsed list
    cors_origins: str = Field(
        default="http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:3004,http://localhost:3005,http://localhost:3006,http://localhost:3007,http://localhost:3008,http://localhost:3009,http://localhost:3010,https://sl-academy.vercel.app",
    )

    # CSRF protection for browser-cookie sessions. Keep this list explicit so
    # an origin allowed for another integration cannot silently become trusted.
    csrf_allowed_origins: str = Field(default="")
    csrf_previous_token_grace_seconds: int = Field(default=30, ge=1, le=300)
    csrf_token_ttl_seconds: int = Field(default=3600, ge=60, le=86400)

    @property
    def cors_origins_list(self) -> List[str]:
        """Returns the parsed list of CORS origins."""
        if not self.cors_origins:
            return ["http://localhost:3000"]
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def csrf_allowed_origins_list(self) -> List[str]:
        """Return the CSRF allowlist, falling back to the CORS allowlist."""
        raw = self.csrf_allowed_origins or self.cors_origins
        return [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]

    # Session Configuration
    session_secret_key: str = Field(default="temporary_secret_key_change_me_in_production_32_chars")
    # Janela deslizante da sessão: renovada a cada request, expira só após esse
    # tempo de inatividade. Mín. 5min, máx. 7 dias.
    session_max_age: int = Field(default=43200, ge=300, le=604800)

    # AI Configuration — OpenAI (embeddings/RAG) + Groq (LLM completions)
    openai_api_key: str = Field(default="")
    groq_api_key: str = Field(default="")

    @field_validator("session_secret_key")
    @classmethod
    def validate_session_secret(cls, v: str) -> str:
        if v == "temporary_secret_key_change_me_in_production_32_chars":
            raise ValueError(
                "SESSION_SECRET_KEY is set to the default insecure value. "
                "Generate a secure key with: "
                'python -c "import secrets; print(secrets.token_urlsafe(48))"'
            )
        if len(v) < 32:
            raise ValueError("SESSION_SECRET_KEY must be at least 32 characters long")
        return v

    @field_validator("supabase_url")
    @classmethod
    def validate_supabase_url(cls, v: str) -> str:
        if v == "https://placeholder.supabase.co":
            raise ValueError(
                "SUPABASE_URL must be set to a real Supabase project URL (env: SUPABASE_URL)"
            )
        if not v.startswith("https://"):
            raise ValueError("SUPABASE_URL must start with https://")
        return v

    ai_model: str = Field(default="llama-3.3-70b-versatile")

    # Rate Limiting
    rate_limit_enabled: bool = Field(default=True)
    rate_limit_unavailable_retry_after_seconds: int = Field(default=30, ge=1, le=3600)
    invite_resend_quota: int = Field(default=3, ge=1)
    invite_resend_quota_window_seconds: int = Field(default=86400, ge=60)
    invite_resend_rate_limit: int = Field(default=30, ge=1)
    invite_resend_rate_limit_window_seconds: int = Field(default=3600, ge=60)
    invite_resend_idempotency_retention_hours: int = Field(default=72, ge=1, le=72)
    redis_operation_timeout_seconds: float = Field(default=2.0, gt=0, le=2.0)

    # On-call spreadsheet import. These values intentionally have no fallback:
    # importing a file is enabled only when every security and capacity boundary
    # is explicitly configured by the deployment.
    on_call_import_receipt_hmac_secret: Optional[str] = Field(default=None, min_length=32)
    on_call_import_receipt_ttl_seconds: Optional[int] = Field(default=None, ge=60, le=86400)
    on_call_import_max_rows: Optional[int] = Field(default=None, ge=1, le=5000)
    on_call_import_effective_insert_timeout_seconds: Optional[float] = Field(
        default=None, gt=0, le=300
    )
    on_call_import_max_xlsx_uncompressed_bytes: Optional[int] = Field(
        default=None, ge=1_048_576, le=104_857_600
    )
    on_call_import_preview_rate_limit: Optional[int] = Field(default=None, ge=1)
    on_call_import_preview_rate_window_seconds: Optional[int] = Field(default=None, ge=1)
    on_call_import_confirm_rate_limit: Optional[int] = Field(default=None, ge=1)
    on_call_import_confirm_rate_window_seconds: Optional[int] = Field(default=None, ge=1)
    on_call_import_retry_rate_limit: Optional[int] = Field(default=None, ge=1)
    on_call_import_retry_rate_window_seconds: Optional[int] = Field(default=None, ge=1)

    # Environment
    environment: str = Field(default="development")
    debug: bool = Field(default=False)

    # Frontend URLs by domain
    doctor_frontend_url: str = Field(default="http://localhost:3000")
    manager_frontend_url: str = Field(default="http://localhost:3001")

    # Primary frontend URL used for invite/recovery link construction.
    # SITE_URL is the fallback.  At least one MUST be set — the backend will
    # refuse to start if both are empty (see validate_invite_url_config below).
    frontend_url: str = Field(default="")
    site_url: str = Field(default="")

    # Redis / Cache
    redis_url: str = Field(default="")
    redis_host: str = Field(default="")
    redis_port: int = Field(default=6379)
    redis_db: int = Field(default=0)
    redis_password: str = Field(default="")

    # Celery (Async Task Queue)
    celery_broker_url: str = Field(default="redis://localhost:6379/0")
    celery_result_backend: str = Field(default="redis://localhost:6379/1")

    cache_ttl_default: int = Field(default=300)
    cache_ttl_lessons: int = Field(default=600)
    cache_ttl_indicators: int = Field(default=300)
    cache_ttl_profile: int = Field(default=900)

    # Scoring
    scoring_pass_threshold: float = Field(default=70.0)

    # Logging
    log_level: str = Field(default="INFO")

    # Monitoring — Sentry (opt-in: leave empty to disable)
    sentry_dsn: str = Field(default="", env="SENTRY_DSN")

    @model_validator(mode="after")
    def build_redis_url_from_host_fields(self):
        if not self.redis_url and self.redis_host:
            auth = f":{quote(self.redis_password)}@" if self.redis_password else ""
            self.redis_url = f"redis://{auth}{self.redis_host}:{self.redis_port}/{self.redis_db}"
        return self

    @model_validator(mode="after")
    def validate_invite_url_config(self) -> "Settings":
        """Ensure at least one frontend URL is configured for invite link construction.

        Raises:
            ValueError: If neither ``FRONTEND_URL`` nor ``SITE_URL`` is set in the
                environment.  The backend must not start without a valid base URL
                for constructing invite and recovery links.
        """
        if not (self.frontend_url or self.site_url):
            raise ValueError(
                "At least one of FRONTEND_URL or SITE_URL must be configured. "
                "These fields are required for constructing invite and recovery links. "
                "Set FRONTEND_URL (e.g. https://sl-academy.vercel.app) in your environment."
            )
        return self

    @model_validator(mode="after")
    def validate_production_jwt_config(self) -> "Settings":
        """Require every local JWT trust boundary to be explicit in production."""
        if self.environment.lower() == "production":
            missing = [
                name
                for name, value in (
                    ("SUPABASE_JWT_SECRET", self.supabase_jwt_secret),
                    ("SUPABASE_JWT_ISSUER", self.supabase_jwt_issuer),
                    ("SUPABASE_JWT_AUDIENCE", self.supabase_jwt_audience),
                )
                if not value
            ]
            if missing:
                raise ValueError(
                    "Production requires explicit JWT configuration: " + ", ".join(missing)
                )
            if self.allow_remote_jwt_fallback:
                raise ValueError("ALLOW_REMOTE_JWT_FALLBACK must be false in production")
        return self

    def require_on_call_import_config(self) -> None:
        """Fail closed until all import security and capacity limits are explicit.

        Import endpoints call this guard before parsing a file or reserving an
        idempotency operation. Keeping the settings nullable avoids enabling a
        future flow merely because a generic application default was introduced.
        """
        required = (
            ("ON_CALL_IMPORT_RECEIPT_HMAC_SECRET", self.on_call_import_receipt_hmac_secret),
            ("ON_CALL_IMPORT_RECEIPT_TTL_SECONDS", self.on_call_import_receipt_ttl_seconds),
            ("ON_CALL_IMPORT_MAX_ROWS", self.on_call_import_max_rows),
            (
                "ON_CALL_IMPORT_EFFECTIVE_INSERT_TIMEOUT_SECONDS",
                self.on_call_import_effective_insert_timeout_seconds,
            ),
            (
                "ON_CALL_IMPORT_MAX_XLSX_UNCOMPRESSED_BYTES",
                self.on_call_import_max_xlsx_uncompressed_bytes,
            ),
            ("ON_CALL_IMPORT_PREVIEW_RATE_LIMIT", self.on_call_import_preview_rate_limit),
            (
                "ON_CALL_IMPORT_PREVIEW_RATE_WINDOW_SECONDS",
                self.on_call_import_preview_rate_window_seconds,
            ),
            ("ON_CALL_IMPORT_CONFIRM_RATE_LIMIT", self.on_call_import_confirm_rate_limit),
            (
                "ON_CALL_IMPORT_CONFIRM_RATE_WINDOW_SECONDS",
                self.on_call_import_confirm_rate_window_seconds,
            ),
            ("ON_CALL_IMPORT_RETRY_RATE_LIMIT", self.on_call_import_retry_rate_limit),
            (
                "ON_CALL_IMPORT_RETRY_RATE_WINDOW_SECONDS",
                self.on_call_import_retry_rate_window_seconds,
            ),
        )
        missing = [name for name, value in required if value is None or value == ""]
        if missing:
            raise ValueError(
                "On-call import is disabled until its required configuration is set: "
                + ", ".join(missing)
            )


# Global settings instance
settings = Settings()
