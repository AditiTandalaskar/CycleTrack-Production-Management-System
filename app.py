import streamlit as st
from app.auth import render_password_change
from app.branding import APP_FULL_NAME, APP_NAME
from app.ui_theme import apply_theme_css
from app.views.login import render_login_page
from app.views.operator_views import render_operator_workspace
from app.views.management_views import render_management_workspace

st.set_page_config(
    page_title=APP_FULL_NAME,
    layout="wide",
)

if "dark_mode" not in st.session_state:
    st.session_state["dark_mode"] = False

apply_theme_css(st.session_state["dark_mode"])

user = st.session_state.get("current_user")

with st.sidebar:
    st.markdown(f"### {APP_NAME}")
    dark_toggle = st.toggle("Dark Navy Theme", value=st.session_state["dark_mode"])
    if dark_toggle != st.session_state["dark_mode"]:
        st.session_state["dark_mode"] = dark_toggle
        st.rerun()

if not user:
    render_login_page()
    st.stop()

if user.get("must_change_password"):
    render_password_change(user, first_login=True)
    st.stop()

with st.sidebar:
    st.divider()
    st.write(f"**{user['full_name']}**")
    st.caption(f"{user['role_display']} · {user['employee_code']}")

    if user["role"] == "operator":
        nav_options = ["My Overview", "Log Shift Production", "My Records & Corrections"]
    elif user["role"] == "supervisor":
        nav_options = [
            "Review Corrections",
            "Split-Shift Hours",
            "Production Overview",
            "Machine Performance",
            "Job & Operation Analysis",
            "Downtime Analysis",
            "AI Reports",
            "All Records",
        ]
    elif user["role"] in ("manager", "plant_head"):
        nav_options = [
            "Production Overview",
            "Machine Performance",
            "Job & Operation Analysis",
            "Downtime Analysis",
            "AI Reports",
            "All Records & CSV Report",
        ]
    else:
        nav_options = [
            "Production Overview",
            "Supervisor Permissions",
            "Machine Performance",
            "Job & Operation Analysis",
            "Downtime Analysis",
            "AI Reports",
            "All Records & CSV Report",
            "Split-Shift Hours",
            "Plant Setup & Audit",
        ]

    selected_page = st.radio("Navigation", nav_options)

    st.divider()
    if st.button("Change Password", use_container_width=True):
        st.session_state["show_password_change"] = True
    if st.button("Sign Out", use_container_width=True):
        st.session_state.pop("current_user", None)
        st.rerun()

st.title(APP_FULL_NAME)
if st.session_state.get("show_password_change"):
    render_password_change(user, first_login=False)
    st.stop()
if user["role"] == "operator":
    render_operator_workspace(selected_page)
else:
    render_management_workspace(selected_page)
