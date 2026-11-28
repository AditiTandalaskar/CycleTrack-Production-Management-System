import os
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class AppConfig:
    db_host: str
    db_port: int
    db_name: str
    db_user: str
    db_password: str
    app_env: str


def load_config() -> AppConfig:
    host = os.getenv("DB_HOST", "127.0.0.1").strip()
    port_raw = os.getenv("DB_PORT", "3306").strip()
    db_name = os.getenv("DB_NAME", "aavishkar_production").strip()
    db_user = os.getenv("DB_USER", "").strip()
    db_password = os.getenv("DB_PASSWORD", "")
    app_env = os.getenv("APP_ENV", "local_demo").strip()

    if not db_user or not db_password:
        raise RuntimeError(
            "Database credentials are missing. Copy .env.example to .env and set DB_USER and DB_PASSWORD."
        )
    if db_user.lower() == "root":
        raise RuntimeError(
            "Connecting as MySQL root is prohibited. Configure the least-privilege aavishkar_app user in .env."
        )

    return AppConfig(
        db_host=host,
        db_port=int(port_raw),
        db_name=db_name,
        db_user=db_user,
        db_password=db_password,
        app_env=app_env,
    )
