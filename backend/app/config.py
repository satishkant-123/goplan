from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # AI & External API Keys (Day 2 mein inhe fill karenge)
    GEMINI_API_KEY: str = ""
    TAVILY_API_KEY: str = ""
    ORS_API_KEY: str = ""

    # Supabase Settings (Day 1 Part 2 mein fill kar chuke ho)
    SUPABASE_URL: str
    SUPABASE_ANON_KEY: str
    SUPABASE_JWT_SECRET: str

    # .env file se values automatically load karne ke liye
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()