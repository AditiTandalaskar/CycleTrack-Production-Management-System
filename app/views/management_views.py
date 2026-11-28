from datetime import date
import pandas as pd
import plotly.express as px
import streamlit as st
from app.auth import hash_password, require_roles, validate_new_password
from app.calculations import aggregate_metrics
from app.db import db_connection
from app.views.ai_report_view import render_ai_reports
from app.queries import (
    create_shift_allocation,
    fetch_audit_logs,
    fetch_correction_requests,
    fetch_owner_supervisor_oversight,
    fetch_production_records,
    get_master_data,
    list_all_allocations,
    review_correction_request,
    upsert_job_operation_standard,
)


def render_management_workspace(page: str) -> None:
    user = require_roles(("supervisor", "manager", "plant_head", "owner"))
    master = get_master_data(active_only=False)

    if page in (
        "Production Overview",
        "Machine Performance",
        "Job & Operation Analysis",
        "Downtime Analysis",
        "All Records",
        "All Records & CSV Report",
    ):
        fc1, fc2, fc3, fc4 = st.columns(4)
        use_dates = fc1.checkbox("Filter dates", value=False)
        d_from = fc2.date_input("From Date", value=date.today(), disabled=not use_dates)
        d_to = fc3.date_input("To Date", value=date.today(), disabled=not use_dates)
        shift_filter = fc4.selectbox("Shift", ["ALL", "DAY", "NIGHT"])
        search_text = st.text_input("Search operator, machine, job, or notes")

        records = fetch_production_records(
            user=user,
            date_from=d_from.isoformat() if use_dates else None,
            date_to=d_to.isoformat() if use_dates else None,
            shift_code=None if shift_filter == "ALL" else shift_filter,
            search_text=search_text,
        )
        summary = aggregate_metrics(records)

        k1, k2, k3, k4, k5, k6 = st.columns(6)
        k1.metric("Total Target", f"{summary['total_target']:,} pcs")
        k2.metric("Good Output", f"{summary['total_good_output']:,} pcs")
        eff = summary["overall_production_efficiency"]
        k3.metric("Production Efficiency", f"{eff}%" if eff is not None else "–")
        k4.metric("Shortfall", f"{summary['total_shortfall']:,} pcs")
        rr = summary["overall_reject_rate"]
        k5.metric("Reject Rate", f"{rr}%" if rr is not None else "–")
        k6.metric("Total Downtime", f"{summary['total_downtime_minutes']:.0f} min")

        if page == "Production Overview":
            if not records:
                st.info("No production records match your filters.")
                return
            df = pd.DataFrame(records)
            daily = df.groupby("production_date", as_index=False).agg(
                Target=("target_quantity", "sum"),
                Good=("good_actual_qty", "sum"),
            )
            fig = px.bar(
                daily,
                x="production_date",
                y=["Target", "Good"],
                barmode="group",
                title="Daily Target vs. Good Actual Output",
                color_discrete_map={"Target": "#93C5FD", "Good": "#0284C7"},
            )
            st.plotly_chart(fig, use_container_width=True)

            st.subheader("Concise Shift Summary")
            shift_groups = {}
            for r in records:
                key = (r["production_date"], r["shift_code"])
                shift_groups.setdefault(key, []).append(r)
            shift_rows = []
            for (pdate, sh), grp in sorted(shift_groups.items(), reverse=True):
                agg = aggregate_metrics(grp)
                shift_rows.append(
                    {
                        "Date": pdate,
                        "Shift": sh,
                        "Machines": len({g["machine_code"] for g in grp}),
                        "Operators": len({g["operator_code"] for g in grp}),
                        "Target (pcs)": agg["total_target"],
                        "Good Output (pcs)": agg["total_good_output"],
                        "Rejects (pcs)": agg["total_rejects"],
                        "Shortfall (pcs)": agg["total_shortfall"],
                        "Efficiency (%)": agg["overall_production_efficiency"],
                        "Downtime (min)": agg["total_downtime_minutes"],
                    }
                )
            st.dataframe(pd.DataFrame(shift_rows), use_container_width=True, hide_index=True)

        elif page == "Machine Performance":
            st.subheader("Machine Performance (8 CNC & 2 VMC)")
            m_rows = []
            for m in master["machines"]:
                grp = [r for r in records if r["machine_id"] == m["id"]]
                agg = aggregate_metrics(grp)
                m_rows.append(
                    {
                        "Machine": m["machine_code"],
                        "Type": m["machine_type"],
                        "Records": agg["record_count"],
                        "Target": agg["total_target"],
                        "Good Output": agg["total_good_output"],
                        "Rejects": agg["total_rejects"],
                        "Shortfall": agg["total_shortfall"],
                        "Above Target": agg["total_above_target"],
                        "Efficiency (%)": agg["overall_production_efficiency"],
                        "Downtime (min)": agg["total_downtime_minutes"],
                    }
                )
            st.dataframe(pd.DataFrame(m_rows), use_container_width=True, hide_index=True)

        elif page == "Job & Operation Analysis":
            st.subheader("Job & Operation Analysis")
            groups = {}
            for r in records:
                key = (r["job_code"], r["part_name"], r["operation_code"], r["operation_name"])
                groups.setdefault(key, []).append(r)
            j_rows = []
            for (jc, pn, oc, on), grp in groups.items():
                agg = aggregate_metrics(grp)
                j_rows.append(
                    {
                        "Job Code": jc,
                        "Part Name": pn,
                        "Operation": f"{oc} - {on}",
                        "Records": agg["record_count"],
                        "Target": agg["total_target"],
                        "Good Output": agg["total_good_output"],
                        "Rejects": agg["total_rejects"],
                        "Reject Rate (%)": agg["overall_reject_rate"],
                        "Efficiency (%)": agg["overall_production_efficiency"],
                    }
                )
            st.dataframe(pd.DataFrame(j_rows), use_container_width=True, hide_index=True)

        elif page == "Downtime Analysis":
            st.subheader("Downtime Analysis by Reason")
            st.caption("Stoppage durations are shown as reported without claiming exact parts lost.")
            reason_totals = {}
            for r in records:
                for stp in r["stoppages"]:
                    rname = stp["reason_name"]
                    entry = reason_totals.setdefault(rname, {"events": 0, "minutes": 0.0})
                    entry["events"] += 1
                    entry["minutes"] += float(stp["duration_minutes"])
            if not reason_totals:
                st.info("No downtime events recorded across filtered records.")
            else:
                dt_df = pd.DataFrame(
                    [
                        {"Reason": k, "Events": v["events"], "Total Minutes": round(v["minutes"], 2)}
                        for k, v in reason_totals.items()
                    ]
                ).sort_values("Total Minutes", ascending=False)
                fig = px.bar(
                    dt_df,
                    x="Total Minutes",
                    y="Reason",
                    orientation="h",
                    color_discrete_sequence=["#0284C7"],
                )
                st.plotly_chart(fig, use_container_width=True)
                st.dataframe(dt_df, use_container_width=True, hide_index=True)

        elif page in ("All Records", "All Records & CSV Report"):
            st.subheader(f"Production Records ({len(records)})")
            if not records:
                st.info("No production records match your filters.")
                return
            export_df = pd.DataFrame(
                [
                    {
                        "Record ID": r["id"],
                        "Production Date": r["production_date"],
                        "Shift": r["shift_code"],
                        "Machine": r["machine_code"],
                        "Operator": f"{r['operator_code']} - {r['operator_name']}",
                        "Job": f"{r['job_code']} - {r['part_name']}",
                        "Operation": r["operation_code"],
                        "Allocated Hours": r["allocated_hours"],
                        "Cycle Time (s)": r["cycle_time_seconds"],
                        "Target Quantity": r["target_quantity"],
                        "Good Actual Quantity": r["good_actual_qty"],
                        "Rejected Quantity": r["rejected_qty"],
                        "Total Produced": r["total_produced"],
                        "Production Efficiency (%)": r["production_efficiency"] if r["production_efficiency"] is not None else "Unavailable",
                        "Shortfall": r["shortfall"],
                        "Above-Target Output": r["above_target"],
                        "Reject Rate (%)": r["reject_rate"] if r["reject_rate"] is not None else "Unavailable",
                        "Total Downtime (min)": r["total_downtime_minutes"],
                        "Review Flags": r.get("review_flags") or "",
                        "Notes": r["notes"] or "",
                    }
                    for r in records
                ]
            )
            if user["role"] in ("manager", "plant_head", "owner"):
                st.download_button(
                    label="Download On-Demand CSV Report",
                    data=export_df.to_csv(index=False).encode("utf-8"),
                    file_name=f"production_report_{date.today().isoformat()}.csv",
                    mime="text/csv",
                    type="primary",
                )
            st.dataframe(export_df, use_container_width=True, hide_index=True)

    elif page == "AI Reports":
        render_ai_reports(user)

    elif page == "Review Corrections":
        require_roles(("supervisor",))
        flagged = [r for r in fetch_production_records(user=user) if r.get("review_flags")]
        st.subheader(f"Entries Flagged for Review ({len(flagged)})")
        if flagged:
            st.caption(
                "Saved entries that passed the hard checks but look unusual "
                "(efficiency above 120%, reject rate above 20%, or very long downtime)."
            )
            st.dataframe(
                pd.DataFrame(
                    [
                        {
                            "Record ID": r["id"],
                            "Date": r["production_date"],
                            "Shift": r["shift_code"],
                            "Machine": r["machine_code"],
                            "Operator": r["operator_name"],
                            "Job": r["job_code"],
                            "Target": r["target_quantity"],
                            "Good": r["good_actual_qty"],
                            "Rejected": r["rejected_qty"],
                            "Downtime (min)": r["total_downtime_minutes"],
                            "Flags": r["review_flags"],
                        }
                        for r in flagged
                    ]
                ),
                use_container_width=True,
                hide_index=True,
            )
        else:
            st.caption("No flagged entries.")

        st.subheader("Operator Correction Requests Review")
        status_choice = st.selectbox("Status Filter", ["PENDING", "APPROVED", "COMPLETED", "REJECTED", "ALL"])
        reqs = fetch_correction_requests(user, status_choice)
        if not reqs:
            st.info("No correction requests match this status.")
            return
        for cr in reqs:
            with st.expander(
                f"#{cr['id']} · {cr['requested_by_name']} · {cr['production_date']} {cr['shift_code']} · {cr['machine_code']} [{cr['status']}]"
            ):
                st.write(f"Current values: Target {cr['target_quantity']} · Good {cr['good_actual_qty']} · Rejected {cr['rejected_qty']}")
                st.write(f"**Operator Reason:** {cr['request_reason']}")
                st.write(f"**Proposed Change:** {cr['proposed_changes_summary']}")
                if cr["status"] == "PENDING":
                    note = st.text_input("Supervisor Decision Note (Required)", key=f"sup_note_{cr['id']}")
                    b1, b2 = st.columns(2)
                    if b1.button("Approve (1 Edit)", key=f"app_{cr['id']}", type="primary"):
                        ok, msg = review_correction_request(user, cr["id"], "APPROVED", note)
                        st.success(msg) if ok else st.error(msg)
                        if ok:
                            st.rerun()
                    if b2.button("Reject", key=f"rej_{cr['id']}"):
                        ok, msg = review_correction_request(user, cr["id"], "REJECTED", note)
                        st.success(msg) if ok else st.error(msg)
                        if ok:
                            st.rerun()
                else:
                    st.caption(f"Reviewed by {cr['reviewed_by_name']}: {cr['review_note']}")

    elif page == "Split-Shift Hours":
        require_roles(("supervisor", "owner"))
        st.subheader("Split-Shift Target Hour Allocations")
        st.caption("Allocate shared-machine hours before operators submit separate records for the shift.")
        with st.form("alloc_form"):
            ac1, ac2, ac3 = st.columns(3)
            a_date = ac1.date_input("Production Date", value=date.today())
            a_shift = ac2.selectbox("Shift", ["DAY", "NIGHT"])
            m_opts = {f"{m['machine_code']} ({m['machine_type']})": m["id"] for m in master["machines"] if m["is_active"]}
            a_machine = m_opts[ac3.selectbox("Machine", list(m_opts.keys()))]
            ac4, ac5, ac6 = st.columns(3)
            j_opts = {f"{j['job_code']} — {j['part_name']}": j["id"] for j in master["jobs"] if j["is_active"]}
            a_job = j_opts[ac4.selectbox("Job / Part", list(j_opts.keys()))]
            o_opts = {f"{o['operation_code']} — {o['operation_name']}": o["id"] for o in master["operations"] if o["is_active"]}
            a_op = o_opts[ac5.selectbox("Operation", list(o_opts.keys()))]
            a_hrs = ac6.number_input("Allocated Productive Hours", min_value=0.5, max_value=float(master["settings"]["productive_hours_per_shift"]), step=0.5, value=4.0)
            a_note = st.text_input("Allocation Note (Optional)")
            if st.form_submit_button("Save Split-Shift Allocation", type="primary"):
                ok, msg = create_shift_allocation(user, a_date.isoformat(), a_shift, a_machine, a_job, a_op, float(a_hrs), a_note)
                st.success(msg) if ok else st.error(msg)
        allocs = list_all_allocations()
        if allocs:
            st.dataframe(pd.DataFrame(allocs)[["production_date", "shift_code", "machine_code", "job_code", "operation_code", "allocated_hours", "allocated_by_name", "note"]], use_container_width=True, hide_index=True)

    elif page == "Supervisor Permissions":
        require_roles(("owner",))
        st.subheader("Supervisor Permissions & Activity Oversight")
        oversight = fetch_owner_supervisor_oversight(user)
        if oversight["supervisor_summary"]:
            st.markdown("**Permissions & Split-Shift Allocations by Supervisor**")
            st.dataframe(pd.DataFrame(oversight["supervisor_summary"]), use_container_width=True, hide_index=True)
        if oversight["supervisor_operator_matrix"]:
            st.markdown("**Supervisor → Operator Permission Breakdown**")
            st.dataframe(pd.DataFrame(oversight["supervisor_operator_matrix"]), use_container_width=True, hide_index=True)
        if oversight["operator_permission_summary"]:
            st.markdown("**Correction Requests by Operator**")
            st.dataframe(pd.DataFrame(oversight["operator_permission_summary"]), use_container_width=True, hide_index=True)
        all_reqs = fetch_correction_requests(user, "ALL")
        if all_reqs:
            st.markdown("**All Correction Requests & Supervisor Decisions**")
            st.dataframe(
                pd.DataFrame(all_reqs)[
                    ["id", "production_date", "shift_code", "machine_code", "job_code", "requested_by_name", "status", "reviewed_by_name", "review_note", "requested_at", "reviewed_at"]
                ],
                use_container_width=True,
                hide_index=True,
            )

    elif page == "Plant Setup & Audit":
        require_roles(("owner",))
        st.subheader("System Settings, User Provisioning & Audit Trail")
        with st.form("settings_form"):
            sc1, sc2, sc3 = st.columns(3)
            p_hrs = sc1.number_input("Productive Hours / Shift", min_value=0.5, max_value=24.0, step=0.5, value=float(master["settings"]["productive_hours_per_shift"]))
            s_hrs = sc2.number_input("Shift Duration (Hours)", min_value=1.0, max_value=24.0, step=0.5, value=float(master["settings"]["shift_duration_hours"]))
            ret_m = sc3.number_input("Retention Policy (Months)", min_value=1, max_value=120, step=1, value=int(master["settings"]["retention_months"]))
            if st.form_submit_button("Update System Settings", type="primary"):
                with db_connection() as conn:
                    cur = conn.cursor()
                    cur.execute(
                        "UPDATE system_settings SET productive_hours_per_shift=%s, shift_duration_hours=%s, retention_months=%s WHERE id=1",
                        (p_hrs, s_hrs, int(ret_m)),
                    )
                    conn.commit()
                    cur.close()
                st.success("System settings saved.")

        with st.form("new_user_form"):
            st.markdown("**Create New Individual User Account**")
            uc1, uc2, uc3, uc4 = st.columns(4)
            u_name = uc1.text_input("Username")
            u_emp = uc2.text_input("Employee Code")
            u_full = uc3.text_input("Full Name")
            u_role = uc4.selectbox("Role", ["operator", "supervisor", "manager", "plant_head", "owner"])
            u_pw = st.text_input("Starting password (the person must change it at first sign-in)", type="password")
            if st.form_submit_button("Create User"):
                pw_problem = validate_new_password(u_pw)
                if not u_name.strip() or pw_problem:
                    st.error(f"Username is required and the starting password must be strong ({pw_problem or 'ok'}).")
                else:
                    with db_connection() as conn:
                        cur = conn.cursor(dictionary=True)
                        cur.execute("SELECT id FROM roles WHERE role_key=%s", (u_role,))
                        r_row = cur.fetchone()
                        cur.execute(
                            "INSERT INTO users (username, employee_code, full_name, role_id, password_hash, is_active, is_demo) VALUES (%s, %s, %s, %s, %s, 1, 0)",
                            (u_name.strip().lower(), u_emp.strip().upper(), u_full.strip(), r_row["id"], hash_password(u_pw)),
                        )
                        conn.commit()
                        cur.close()
                    st.success("User created.")

        with st.form("std_cycle_form"):
            st.markdown("**Configure Standard Cycle Time (Job + Operation)**")
            jc_opts = {f"{j['job_code']} — {j['part_name']}": j["id"] for j in master["jobs"] if j["is_active"]}
            oc_opts = {f"{o['operation_code']} — {o['operation_name']}": o["id"] for o in master["operations"] if o["is_active"]}
            sc1, sc2, sc3 = st.columns(3)
            sel_job = jc_opts[sc1.selectbox("Job / Part", list(jc_opts.keys()))]
            sel_op = oc_opts[sc2.selectbox("Operation", list(oc_opts.keys()))]
            sel_cyc = sc3.number_input("Standard Cycle Time (s/part)", min_value=1, step=1, value=60)
            if st.form_submit_button("Save Standard Cycle Time"):
                ok, msg = upsert_job_operation_standard(user, sel_job, sel_op, int(sel_cyc))
                st.success(msg) if ok else st.error(msg)

        logs = fetch_audit_logs(user, limit=100)
        if logs:
            st.subheader("Immutable Audit Trail")
            st.dataframe(pd.DataFrame(logs)[["id", "created_at", "action", "entity_type", "entity_id", "actor_name", "actor_role", "reason"]], use_container_width=True, hide_index=True)
