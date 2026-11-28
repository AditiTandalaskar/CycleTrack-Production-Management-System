from typing import Optional
import bcrypt
import streamlit as st
from app.db import db_connection


def hash_password(plain_password: str) -> str:
    return bcrypt.hashpw(plain_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain_password: str, stored_hash: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), stored_hash.encode("utf-8"))
    except ValueError:
        return False


def authenticate_user(username: str, password: str) -> Optional[dict]:
    clean_user = username.strip().lower()
    if not clean_user or not password:
        return None

    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT u.id, u.username, u.employee_code, u.full_name, u.password_hash,
                   u.is_active, u.is_demo, r.role_key AS role, r.display_name AS role_display
            FROM users u
            JOIN roles r ON r.id = u.role_id
            WHERE LOWER(u.username) = %s
            LIMIT 1
            """,
            (clean_user,),
        )
        user = cursor.fetchone()
        cursor.close()

    if not user or not user["is_active"]:
        return None
    if not verify_password(password, user["password_hash"]):
        return None

    user.pop("password_hash", None)
    return user


def require_current_user() -> dict:
    user = st.session_state.get("current_user")
    if not user:
        st.error("Authentication required. Please sign in.")
        st.stop()
    return user


def require_roles(allowed_roles: tuple[str, ...]) -> dict:
    user = require_current_user()
    if user["role"] not in allowed_roles:
        st.error("Access denied. Your role does not have permission for this view or action.")
        st.stop()
    return user
