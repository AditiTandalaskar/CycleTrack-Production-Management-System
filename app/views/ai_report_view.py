from datetime import date

import streamlit as st

from app.ai_reports import ReportError, gemini_model_name, generate_daily_report, generate_monthly_report
from app.queries import fetch_production_records


def _show_audit(result: dict) -> None:
    unknown = result["unverified_numbers"]
    if unknown:
        st.warning(
            "Number check: these figures in the AI text were not found in the computed data, "
            f"so treat them with care: {', '.join(unknown)}"
        )
    else:
        st.success("Number check passed: every figure in the AI text matches the computed data.")
    source = "cached report (data unchanged)" if result["cached"] else f"generated now with {gemini_model_name()}"
    st.caption(f"Source: {source} · data signature {result['snapshot']['source_signature']}")


def render_ai_reports(user: dict) -> None:
    st.subheader("AI Reports")
    st.caption(
        "The system calculates every number from the production records. Gemini only writes "
        "the explanation, and each report is checked against the computed data."
    )
    tab_daily, tab_month = st.tabs(["Daily report", "Monthly comparison"])

    with tab_daily:
        day = st.date_input("Production date", value=date.today(), key="ai_day")
        force = st.checkbox("Regenerate even if a cached report exists", key="ai_day_force")
        if st.button("Generate daily report", type="primary"):
            records = fetch_production_records(user=user, date_from=day.isoformat(), date_to=day.isoformat())
            try:
                with st.spinner("Asking Gemini…"):
                    result = generate_daily_report(user, day.isoformat(), records, force=force)
            except ReportError as err:
                st.error(str(err))
            else:
                rep = result["report"]
                st.markdown(f"### {rep['headline']}")
                for line in rep["summary_lines"]:
                    st.markdown(f"- {line}")
                st.markdown("**Priority actions for the next shift**")
                for a in rep["priority_actions"]:
                    st.markdown(f"1. {a}")
                _show_audit(result)
                with st.expander("Computed data sent to the AI"):
                    st.json(result["snapshot"])

    with tab_month:
        today = date.today()
        month = st.text_input("Month (YYYY-MM)", value=f"{today.year}-{today.month:02d}", key="ai_month")
        force_m = st.checkbox("Regenerate even if a cached report exists", key="ai_month_force")
        if st.button("Generate monthly report", type="primary"):
            try:
                y, m = (int(x) for x in month.split("-"))
                assert 1 <= m <= 12
            except (ValueError, AssertionError):
                st.error("Enter the month as YYYY-MM, for example 2026-11.")
                return
            py, pm = (y - 1, 12) if m == 1 else (y, m - 1)
            records = fetch_production_records(
                user=user, date_from=f"{py}-{pm:02d}-01", date_to=f"{y}-{m:02d}-31"
            )
            try:
                with st.spinner("Asking Gemini…"):
                    result = generate_monthly_report(user, f"{y}-{m:02d}", records, force=force_m)
            except ReportError as err:
                st.error(str(err))
            else:
                rep = result["report"]
                st.markdown(f"**Summary.** {rep['executive_summary']}")
                c1, c2 = st.columns(2)
                c1.markdown("**What went well**\n" + "\n".join(f"- {x}" for x in rep["what_went_well"]))
                c2.markdown("**What went wrong**\n" + "\n".join(f"- {x}" for x in rep["what_went_wrong"]))
                st.markdown("**Downtime causes**")
                st.table(rep["downtime_root_causes"])
                st.markdown("**Improvement suggestions**")
                st.table(rep["growth_suggestions"])
                _show_audit(result)
                with st.expander("Computed data sent to the AI"):
                    st.json(result["snapshot"])
