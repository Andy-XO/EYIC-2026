"""Runtime configuration.

One switch matters here: DATABASE_URL. It defaults to a local SQLite file so the
service runs on a laptop with nothing installed, and takes a PostgreSQL URL in
production without any other change, because every model below is plain
SQLAlchemy with no dialect-specific columns.
"""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="KC_", extra="ignore")

    app_name: str = "KabadiChain API"
    environment: str = "development"

    # sqlite for local work, postgresql+psycopg://user:pass@host/db in production
    database_url: str = "sqlite:///./kabadichain.db"

    # Signing key for the short-lived access tokens the devices carry.
    # Generated per deployment. Devices authenticate with their own key pair, so
    # losing this rotates sessions, it does not lose identities.
    jwt_secret: str = "change-me-in-production"
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 60 * 24 * 14  # a collector may not see a tower for days

    challenge_ttl_seconds: int = 300
    cors_origins: list[str] = ["*"]

    # Anomaly thresholds, configurable because the pilot will move them.
    weight_gap_ratio: float = 0.5
    price_outlier_z: float = 2.0
    gps_mismatch_km: float = 5.0


@lru_cache
def settings() -> Settings:
    return Settings()
