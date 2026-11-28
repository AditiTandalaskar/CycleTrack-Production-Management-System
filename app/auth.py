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
                   u.is_active, u.is_demo, u.must_change_password, r.role_key AS role, r.display_name AS role_display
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


MIN_PASSWORD_LENGTH = 8


def validate_new_password(password: str) -> Optional[str]:
    """Return a problem description, or None if the password is acceptable."""
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"use at least {MIN_PASSWORD_LENGTH} characters"
    if not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password):
        return "use both letters and numbers"
    return None


def change_password(user_id: int, current_password: str, new_password: str, confirm_password: str) -> tuple[bool, str]:
    if new_password != confirm_password:
        return False, "The two new passwords do not match."
    problem = validate_new_password(new_password)
    if problem:
        return False, f"New password is too weak: {problem}."
    if new_password == current_password:
        return False, "The new password must be different from the current one."

    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute("SELECT password_hash FROM users WHERE id = %s AND is_active = 1", (user_id,))
        row = cursor.fetchone()
        if not row or not verify_password(current_password, row["password_hash"]):
            cursor.close()
            return False, "Current password is incorrect."
        cursor.execute(
            """UPDATE users SET password_hash = %s, must_change_password = 0, password_changed_at = NOW()
               WHERE id = %s""",
            (hash_password(new_password), user_id),
        )
        cursor.execute(
            """INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
               VALUES ('user', %s, 'PASSWORD_CHANGED', %s, NULL, NULL, 'User changed own password.')""",
            (user_id, user_id),
        )
        conn.commit()
        cursor.close()
    return True, "Password changed."


def render_password_change(user: dict, first_login: bool) -> None:
    st.subheader("Set your own password" if first_login else "Change password")
    if first_login:
        st.info(
            "This is your first sign-in. Please replace the starting password with your own "
            "before you continue."
        )
    with st.form("password_change_form"):
        current = st.text_input("Current password", type="password")
        new = st.text_input(f"New password (at least {MIN_PASSWORD_LENGTH} characters, letters and numbers)", type="password")
        confirm = st.text_input("Repeat new password", type="password")
        submitted = st.form_submit_button("Save new password", type="primary")
    if submitted:
        ok, msg = change_password(user["id"], current, new, confirm)
        if ok:
            user["must_change_password"] = 0
            st.session_state["current_user"] = user
            st.session_state.pop("show_password_change", None)
            st.success(msg)
            st.rerun()
        else:
            st.error(msg)
    if not first_login and st.button("Cancel"):
        st.session_state.pop("show_password_change", None)
        st.rerun()
