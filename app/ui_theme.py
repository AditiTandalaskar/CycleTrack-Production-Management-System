import streamlit as st


def apply_theme_css() -> None:
    """Layout polish only. All colours come from .streamlit/config.toml, so
    light and dark mode stay readable on every widget."""
    st.markdown(
        """
        <style>
          .pm-muted {
            opacity: 0.72;
            font-size: 0.875rem;
          }
          div[data-testid="stMetric"] {
            background-color: var(--st-secondary-background-color, rgba(128,128,128,0.06));
            border: 1px solid rgba(128, 128, 128, 0.22);
            border-radius: 10px;
            padding: 0.85rem 1rem;
          }
        </style>
        """,
        unsafe_allow_html=True,
    )
