"""
Shared helpers for the Python scripts (plant setup and synthetic data).

The app itself runs on Node.js; Python is only used for these one-off
scripts. Connection settings come from the same .env file the app uses.
"""
import os
from pathlib import Path

import bcrypt
import mysql.connector
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent

# Same rules as server/auth.ts
MIN_PASSWORD_LENGTH = 8
BCRYPT_ROUNDS = 12


def load_env() -> None:
    load_dotenv(PROJECT_ROOT / ".env")


def connect():
    """Connect as the app's least-privilege MySQL user from .env."""
    load_env()
    password = os.getenv("DB_PASSWORD", "")
    if not password or password.startswith("CHANGE_ME") or password == "REPLACE_WITH_STRONG_PASSWORD":
        raise SystemExit("Set DB_PASSWORD in .env first (the password of the prod_app MySQL user).")
    return mysql.connector.connect(
        host=os.getenv("DB_HOST", "127.0.0.1"),
        port=int(os.getenv("DB_PORT", "3306")),
        database=os.getenv("DB_NAME", "production_mgmt"),
        user=os.getenv("DB_USER", "prod_app"),
        password=password,
        autocommit=False,
    )


def validate_new_password(password: str) -> str | None:
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"Password must be at least {MIN_PASSWORD_LENGTH} characters."
    if not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password):
        return "Password must contain both letters and numbers."
    return None


def hash_password(password: str) -> str:
    """bcrypt hash that the Node app (bcryptjs) can verify."""
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=BCRYPT_ROUNDS)).decode("utf-8")
