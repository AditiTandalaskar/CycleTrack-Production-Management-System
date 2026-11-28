from datetime import date
import pandas as pd
import streamlit as st
from app.auth import require_roles
from app.calculations import (
    aggregate_metrics,
    calculate_above_target,
    calculate_hourly_target_rate,
    calculate_production_efficiency,
    calculate_reject_rate,
    calculate_shortfall,
    calculate_target_quantity,
    convert_duration_to_minutes,
)
from app.queries import (
    create_production_record,
    fetch_correction_requests,
    fetch_production_records,
    get_master_data,
    get_slot_allocations,
    request_correction,
    resubmit_approved_record,
)


def render_operator_workspace(page: str) -> None:
    user = require_roles(("operator",))
    master = get_master_data(active_only=True)
    st.caption(f"Signed in as {user['full_name']} ({user['employee_code']}) · Viewing your own records only.")

    if page == "My Overview":
        records = fetch_production_records(user)
        summary = aggregate_metrics(records)
        c1, c2, c3, c4, c5, c6 = st.columns(6)
        c1.metric("Total Target", f"{summary['total_target']:,} pcs")
        c2.metric("Good Output", f"{summary['total_good_output']:,} pcs")
        eff = summary["overall_production_efficiency"]
        c3.metric("Production Efficiency", f"{eff}%" if eff is not None else "Unavailable")
        c4.metric("Shortfall", f"{summary['total_shortfall']:,} pcs")
        rr = summary["overall_reject_rate"]
        c5.metric("Reject Rate", f"{rr}%" if rr is not None else "Unavailable")
        c6.metric("Total Downtime", f"{summary['total_downtime_minutes']:.0f} min")

        st.subheader("Your Recent Submissions")
        if not records:
            st.info("You have not submitted any production records yet.")
        else:
            df = pd.DataFrame(
                [
                    {
                        "Date": r["production_date"],
                        "Shift": r["shift_code"],
                        "Machine": r["machine_code"],
                        "Job": f"{r['job_code']} - {r['part_name']}",
                        "Op": r["operation_code"],
                        "Target (pcs)": r["target_quantity"],
                        "Good (pcs)": r["good_actual_qty"],
                        "Rejected (pcs)": r["rejected_qty"],
                        "Efficiency (%)": r["production_efficiency"] if r["production_efficiency"] is not None else "Unavailable",
                        "Shortfall (pcs)": r["shortfall"],
                        "Downtime (min)": r["total_downtime_minutes"],
                    }
                    for r in records[:10]
                ]
            )
            st.dataframe(df, use_container_width=True, hide_index=True)

    elif page == "Log Shift Production":
        st.subheader("Log Shift Production Record")
        st.caption("Night shift (20:00–08:00) is grouped under its start date.")

        col1, col2, col3 = st.columns(3)
        prod_date = col1.date_input("Production Date", value=date.today(), max_value=date.today())
        shift_code = col2.selectbox("Shift", ["DAY", "NIGHT"], format_func=lambda s: "Day (08:00–20:00)" if s == "DAY" else "Night (20:00–08:00)")
        machine_opts = {f"{m['machine_code']} ({m['machine_type']})": m for m in master["machines"]}
        machine_label = col3.selectbox("Machine", list(machine_opts.keys()))
        machine_obj = machine_opts[machine_label]
        machine_id = machine_obj["id"]

        allocs = get_slot_allocations(prod_date.isoformat(), shift_code, machine_id)
        if allocs:
            st.info(
                "Supervisor split-shift target allocations active for this machine & shift: "
                + "; ".join(f"{a['job_code']} ({a['operation_code']}): {a['allocated_hours']} hr" for a in allocs)
            )

        col4, col5 = st.columns(2)
        job_opts = {f"{j['job_code']} — {j['part_name']}": j["id"] for j in master["jobs"]}
        job_label = col4.selectbox("Job / Part", list(job_opts.keys()))
        job_id = job_opts[job_label]

        compatible_ops = [
            o for o in master["operations"] if o.get("machine_type", "CNC") in ("ANY", machine_obj["machine_type"])
        ] or master["operations"]
        op_opts = {f"{o['operation_code']} — {o['operation_name']}": o for o in compatible_ops}
        op_label = col5.selectbox(f"Operation Number ({machine_obj['machine_type']})", list(op_opts.keys()))
        op_obj = op_opts[op_label]

        if allocs:
            matched_alloc = next(
                (a for a in allocs if a["job_id"] == job_id and a["operation_id"] == op_obj["id"]),
                None,
            )
            allocated_hours = float(matched_alloc["allocated_hours"]) if matched_alloc else 0.0
        else:
            allocated_hours = float(master["settings"]["productive_hours_per_shift"])

        matched_std = next(
            (
                s
                for s in master.get("job_operation_standards", [])
                if s["job_id"] == job_id and s["operation_id"] == op_obj["id"]
            ),
            None,
        )
        default_cyc = int(matched_std["cycle_time_seconds"]) if matched_std else int(op_obj["default_cycle_seconds"])

        col6, col7, col8 = st.columns(3)
        cycle_sec = col6.number_input(
            "Cycle Time (seconds per part)",
            min_value=1,
            step=1,
            value=default_cyc,
            disabled=bool(matched_std),
            key=f"cyc_{job_id}_{op_obj['id']}",
        )
        if matched_std:
            col6.caption(
                f"Standard cycle time locked: {matched_std['cycle_time_seconds']}s "
                f"({matched_std['cycle_time_seconds'] / 60:.2f} min/part)."
            )
        good_qty = col7.number_input("Good Actual Quantity (pieces)", min_value=0, step=1, value=0)
        rejected_qty = col8.number_input("Rejected Quantity (pieces, 0 if none)", min_value=0, step=1, value=0)

        target_preview = calculate_target_quantity(int(cycle_sec), allocated_hours)
        hourly_rate = calculate_hourly_target_rate(target_preview, allocated_hours)
        eff_preview = calculate_production_efficiency(int(good_qty), target_preview)
        shortfall_preview = calculate_shortfall(int(good_qty), target_preview)
        above_preview = calculate_above_target(int(good_qty), target_preview)
        reject_rate_preview = calculate_reject_rate(int(good_qty), int(rejected_qty))

        st.markdown('<div class="aavishkar-card">', unsafe_allow_html=True)
        st.write(
            f"**Target Calculation Preview:** `floor(({allocated_hours} productive hrs × 3,600) ÷ {int(cycle_sec)} s)` = "
            f"**{target_preview if target_preview is not None else 'Unavailable'} pcs** "
            f"(Planning hourly average: {hourly_rate if hourly_rate is not None else 'Unavailable'} pcs/hr)"
        )
        st.write(
            f"Production Efficiency: **{f'{eff_preview}%' if eff_preview is not None else 'Unavailable'}** · "
            f"Shortfall: **{shortfall_preview} pcs** · "
            f"Above-target: **+{above_preview} pcs** · "
            f"Reject Rate: **{f'{reject_rate_preview}%' if reject_rate_preview is not None else 'Unavailable'}**"
        )
        st.markdown("</div>", unsafe_allow_html=True)

        st.subheader("Downtime Stoppages")
        stoppage_count = st.number_input("Number of downtime stoppages in this shift (0 if none)", min_value=0, max_value=15, step=1, value=0)
        reason_opts = {r["reason_name"]: r for r in master["downtime_reasons"]}
        stoppages_input = []
        for idx in range(int(stoppage_count)):
            sc1, sc2, sc3, sc4 = st.columns([2.5, 1.2, 1, 2.5])
            r_label = sc1.selectbox(f"Stoppage #{idx + 1} Reason", list(reason_opts.keys()), key=f"dt_r_{idx}")
            r_obj = reason_opts[r_label]
            val = sc2.number_input("Duration", min_value=0.1, step=1.0, value=15.0, key=f"dt_v_{idx}")
            unit = sc3.selectbox("Unit", ["minutes", "hours"], key=f"dt_u_{idx}")
            note = sc4.text_input(
                "Note (Required for Other)" if r_obj["requires_note"] else "Note (Optional)",
                key=f"dt_n_{idx}",
            )
            stoppages_input.append(
                {
                    "reason_id": r_obj["id"],
                    "entered_value": val,
                    "entered_unit": unit,
                    "note": note,
                }
            )
        total_dt_preview = sum(convert_duration_to_minutes(s["entered_value"], s["entered_unit"]) for s in stoppages_input)
        st.caption(f"Total downtime across stoppages: {total_dt_preview:.2f} minutes (tracked separately from shift target).")

        notes = st.text_area("General Shift Notes (Optional)")
        if st.button("Submit Shift Production Record", type="primary"):
            ok, msg = create_production_record(
                user=user,
                production_date=prod_date.isoformat(),
                shift_code=shift_code,
                machine_id=machine_id,
                job_id=job_id,
                operation_id=op_obj["id"],
                cycle_time_seconds=int(cycle_sec),
                good_actual_qty=int(good_qty),
                rejected_qty=int(rejected_qty),
                stoppages=stoppages_input,
                notes=notes,
            )
            if ok:
                st.success(msg)
            else:
                st.error(msg)

    elif page == "My Records & Corrections":
        st.subheader("My Submitted Records & One-Time Correction Workflow")
        fc1, fc2, fc3 = st.columns(3)
        use_date_filter = fc1.checkbox("Filter by date range", value=False)
        d_from = fc2.date_input("From Date", value=date.today(), disabled=not use_date_filter)
        d_to = fc3.date_input("To Date", value=date.today(), disabled=not use_date_filter)
        shift_filter = st.selectbox("Shift Filter", ["ALL", "DAY", "NIGHT"])

        records = fetch_production_records(
            user,
            date_from=d_from.isoformat() if use_date_filter else None,
            date_to=d_to.isoformat() if use_date_filter else None,
            shift_code=None if shift_filter == "ALL" else shift_filter,
        )
        if not records:
            st.info("No records match your filters.")
            return

        for r in records:
            header = f"{r['production_date']} · {r['shift_code']} · {r['machine_code']} · {r['job_code']} ({r['operation_code']}) — Good: {r['good_actual_qty']} / Target: {r['target_quantity']}"
            with st.expander(header):
                st.write(
                    f"Rejected: **{r['rejected_qty']} pcs** · Efficiency: **{r['production_efficiency']}%** · "
                    f"Shortfall: **{r['shortfall']} pcs** · Downtime: **{r['total_downtime_minutes']} min**"
                )
                if r["notes"]:
                    st.write(f"Notes: {r['notes']}")

                if r["edit_window_open"] == 1 and r["is_locked"] == 0:
                    st.info("Supervisor approved your one-time edit. Resubmitting will permanently lock this record.")
                    edit_std = next(
                        (
                            s
                            for s in master.get("job_operation_standards", [])
                            if s["job_id"] == r["job_id"] and s["operation_id"] == r["operation_id"]
                        ),
                        None,
                    )
                    with st.form(f"edit_rec_{r['id']}"):
                        ec1, ec2, ec3 = st.columns(3)
                        e_cyc = ec1.number_input(
                            "Cycle Time (s)",
                            min_value=1,
                            value=int(edit_std["cycle_time_seconds"]) if edit_std else int(r["cycle_time_seconds"]),
                            disabled=bool(edit_std),
                        )
                        e_good = ec2.number_input("Good Actual Qty", min_value=0, value=int(r["good_actual_qty"]))
                        e_rej = ec3.number_input("Rejected Qty", min_value=0, value=int(r["rejected_qty"]))
                        e_notes = st.text_area("Notes", value=r["notes"] or "")
                        if st.form_submit_button("Resubmit & Lock Record", type="primary"):
                            ok, msg = resubmit_approved_record(user, r["id"], int(e_cyc), int(e_good), int(e_rej), e_notes)
                            if ok:
                                st.success(msg)
                                st.rerun()
                            else:
                                st.error(msg)
                elif r["correction_request"]:
                    cr = r["correction_request"]
                    st.write(f"Correction Request Status: **{cr['status']}** · Supervisor Note: {cr['review_note'] or 'Pending'}")
                elif r["is_locked"] == 1:
                    st.caption("Record is permanently locked.")
                else:
                    with st.form(f"req_corr_{r['id']}"):
                        reason = st.text_input("Correction Reason")
                        summary_text = st.text_input("Proposed Changes Summary")
                        if st.form_submit_button("Request One-Time Correction"):
                            ok, msg = request_correction(user, r["id"], reason, summary_text)
                            if ok:
                                st.success(msg)
                                st.rerun()
                            else:
                                st.error(msg)

        st.subheader("Correction Request History")
        reqs = fetch_correction_requests(user)
        if reqs:
            st.dataframe(
                pd.DataFrame(
                    [
                        {
                            "Record": f"{c['production_date']} {c['shift_code']} {c['machine_code']}",
                            "Status": c["status"],
                            "Reason": c["request_reason"],
                            "Proposed": c["proposed_changes_summary"],
                            "Supervisor Response": c["review_note"] or "Pending",
                        }
                        for c in reqs
                    ]
                ),
                use_container_width=True,
                hide_index=True,
            )
