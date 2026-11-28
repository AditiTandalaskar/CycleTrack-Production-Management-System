import streamlit as st
from app.auth import authenticate_user

SHAFT_SVG = """
<svg viewBox="0 0 520 190" style="width:100%;max-width:500px;height:auto;" xmlns="http://www.w3.org/2000/svg">
  <rect x="6" y="6" width="508" height="178" rx="8" fill="none" stroke="#0284C7" stroke-opacity="0.3" />
  <line x1="24" y1="95" x2="496" y2="95" stroke="#0284C7" stroke-width="1.2" stroke-dasharray="8 4 2 4" />
  <polygon points="56,78 68,70 68,120 56,112" fill="#BAE6FD" fill-opacity="0.45" stroke="#0284C7" stroke-width="1.5"/>
  <rect x="68" y="70" width="44" height="50" fill="#BAE6FD" fill-opacity="0.4" stroke="#0284C7" stroke-width="1.5"/>
  <rect x="112" y="56" width="84" height="78" fill="#BAE6FD" fill-opacity="0.5" stroke="#0284C7" stroke-width="1.5"/>
  <rect x="196" y="38" width="38" height="114" fill="#BAE6FD" fill-opacity="0.6" stroke="#0284C7" stroke-width="1.7"/>
  <rect x="234" y="62" width="136" height="66" fill="#BAE6FD" fill-opacity="0.45" stroke="#0284C7" stroke-width="1.5"/>
  <rect x="370" y="72" width="60" height="46" fill="#BAE6FD" fill-opacity="0.4" stroke="#0284C7" stroke-width="1.5"/>
  <polygon points="430,72 444,80 444,110 430,118" fill="#BAE6FD" fill-opacity="0.45" stroke="#0284C7" stroke-width="1.5"/>
  <text x="260" y="168" text-anchor="middle" font-size="11" font-family="monospace" fill="#0284C7">
    2W/3W TRANSMISSION SHAFT · OP-10 / OP-20 · PLANT 1
  </text>
</svg>
"""


def render_login_page() -> None:
    st.title("Aavishkar Engineering Private Limited")
    st.markdown(
        '<p class="aavishkar-muted">Internal CNC & VMC Production Management System — Plant 1, MIDC Waluj</p>',
        unsafe_allow_html=True,
    )

    col_left, col_right = st.columns([1.25, 1], gap="large")
    with col_left:
        st.markdown('<div class="aavishkar-card">', unsafe_allow_html=True)
        st.subheader("Daily CNC & VMC Shift Production Logging and Review")
        st.write("Every shift, every spindle, every part — tracked digitally from shop floor to plant review.")
        st.markdown(SHAFT_SVG, unsafe_allow_html=True)
        st.caption("Plant 1 Fleet: 8 CNC & 2 VMC · Shift window: 12 hours · Target basis: 8 productive hours")
        st.markdown("</div>", unsafe_allow_html=True)

    with col_right:
        with st.form("login_form"):
            st.subheader("Sign in to your account")
            username = st.text_input("Username", placeholder="Enter your assigned username")
            password = st.text_input("Password", type="password")
            submitted = st.form_submit_button("Sign In", type="primary", use_container_width=True)
            if submitted:
                user = authenticate_user(username, password)
                if user:
                    st.session_state["current_user"] = user
                    st.rerun()
                else:
                    st.error("Invalid username or password, or account is inactive.")
        st.caption(
            "ISO 9001:2015 Certified · Plot No. M-75, MIDC Waluj, Chhatrapati Sambhajinagar. "
            "Contact your Plant Owner or Supervisor for credential assistance."
        )
