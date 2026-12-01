"""
Synthetic production data for CycleTrack: one year of realistic shift entries
for the plant (8 CNC + 2 VMC, 14 operators, Day and Night 12-hour shifts).

Usage (from the project folder, with the virtual environment active):
    python scripts/generate_synthetic_data.py --dry-run       # show what it would create
    python scripts/generate_synthetic_data.py                 # write one year ending yesterday
    python scripts/generate_synthetic_data.py --list-batches
    python scripts/generate_synthetic_data.py --delete-batch 1

The data is made by a model of the shop floor, not copied from anywhere:
  - each machine runs a real part and operation from the routing (OP-10 / OP-20
    on CNC pairs, OP-30 on VMC) and changes job every 1-3 weeks with a setup stop;
  - shift output = run time x 60 / standard cycle time x a speed factor, where
    the speed depends on the operator, night shift (slower), the operator's
    learning curve (new joiners) and tool wear;
  - parts flow through the routing: OP-20 can only machine pieces OP-10 has
    already made (and OP-30 only pieces from OP-20). Pieces waiting between
    operations are work in progress; when a later operation runs out of them,
    the rest of its shift is logged as "no load: waiting for parts";
  - line balancing: when OP-20 would run out of parts, the supervisor splits the
    shift (OP-20 for the waiting pieces, then OP-10 of the same part);
  - stoppages per shift: tool changes (more likely as the tool wears), job
    setups, monthly maintenance, rare long breakdowns, plant-wide power cuts,
    "no load" when demand is low, and "other" with a note;
  - rejects 1-3 %, a little higher at night and with a worn tool;
  - Sundays and festival holidays off; busy weeks before Diwali (two Sunday
    overtime day shifts, almost no "no load"), slow weeks after it;
  - planted problems for the dashboards to find: CNC-5 spindle trouble
    (Jul-Sep), a bad insert batch on CNC-3/CNC-4 (June), counting mistakes and
    empty entries that the data checks flag for the supervisor.

Every entry passes the app's data checks (the same rules as server/dataChecks.ts)
and carries the flags those rules give. Each run is one batch listed in
synthetic_batches / synthetic_batch_rows, so it can be removed cleanly.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
import json
import math
import random
import sys
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

# --------------------------------------------------------------------------
# Plant calendar
# --------------------------------------------------------------------------

# Maharashtra public holidays the plant closes for (2025-12 to 2026-12),
# plus the Diwali shutdown (8-11 Nov 2026).
HOLIDAYS = {
    date(2025, 12, 25): "Christmas",
    date(2026, 1, 26): "Republic Day",
    date(2026, 3, 3): "Holi",
    date(2026, 3, 20): "Gudi Padwa",
    date(2026, 5, 1): "Maharashtra Day",
    date(2026, 8, 15): "Independence Day",
    date(2026, 9, 14): "Ganesh Chaturthi",
    date(2026, 10, 21): "Dussehra",
    date(2026, 11, 8): "Diwali (Lakshmi Pujan)",
    date(2026, 11, 9): "Diwali shutdown",
    date(2026, 11, 10): "Diwali (Balipratipada)",
    date(2026, 11, 11): "Bhaubeej",
    date(2026, 12, 25): "Christmas",
}
PRE_DIWALI = (date(2026, 10, 12), date(2026, 11, 7))
POST_DIWALI = (date(2026, 11, 12), date(2026, 11, 21))
# Sundays worked (Day shift only) to meet pre-Diwali orders
OVERTIME_SUNDAYS = {date(2026, 10, 18), date(2026, 10, 25), date(2026, 11, 1)}

# Planted problems
SPINDLE_TROUBLE = ("CNC-5", date(2026, 7, 1), date(2026, 9, 15))
SPINDLE_REPAIR_DAY = date(2026, 9, 16)
BAD_INSERT_BATCH = ({"CNC-3", "CNC-4"}, date(2026, 6, 15), date(2026, 6, 27))

SHIFT_MINUTES = 12 * 60
PLANNED_HOURS = 8

# Same limits as server/dataChecks.ts
MAX_OUTPUT_FACTOR = 1.3
HIGH_EFFICIENCY_LIMIT = 1.2
HIGH_REJECT_LIMIT = 0.2


def in_range(d: date, span: tuple[date, date]) -> bool:
    return span[0] <= d <= span[1]


def is_working_day(d: date) -> bool:
    if d in HOLIDAYS:
        return False
    return d.weekday() != 6 or d in OVERTIME_SUNDAYS


def shifts_on(d: date) -> list[str]:
    if not is_working_day(d):
        return []
    return ["DAY"] if d.weekday() == 6 else ["DAY", "NIGHT"]


# --------------------------------------------------------------------------
# Plant layout: who runs what
# --------------------------------------------------------------------------

# Machine pairs run OP-10 and OP-20 of the same part, so parts flow from one to the other.
CNC_PAIRS = [("CNC-1", "CNC-2"), ("CNC-3", "CNC-4"), ("CNC-5", "CNC-6"), ("CNC-7", "CNC-8")]
VMC_MACHINES = ["VMC-1", "VMC-2"]

# Two teams of 7 rotate between Day and Night every week. Each operator has a
# fixed station (one machine, or a CNC pair when cycles are long enough).
STATIONS = [("CNC-1", "CNC-2"), ("CNC-3", "CNC-4"), ("CNC-5",), ("CNC-6",), ("CNC-7", "CNC-8"), ("VMC-1",), ("VMC-2",)]
TEAM_A = ["op01", "op02", "op03", "op04", "op05", "op06", "op07"]
TEAM_B = ["op08", "op09", "op13", "op14", "op10", "op11", "op12"]
# New joiners and who covered their station before they joined
JOINERS = {"op13": (date(2026, 3, 2), "op08"), "op14": (date(2026, 7, 6), "op09")}
# Operator skill: speed relative to the standard (fixed per person)
SKILL = {
    "op01": 1.01, "op02": 0.98, "op03": 1.00, "op04": 0.96, "op05": 1.02, "op06": 0.99, "op07": 0.97,
    "op08": 1.00, "op09": 0.98, "op10": 1.01, "op11": 0.97, "op12": 0.99, "op13": 0.98, "op14": 0.97,
}

# Base reject rate per machine (1-3 %)
BASE_REJECT = {
    "CNC-1": 0.014, "CNC-2": 0.016, "CNC-3": 0.018, "CNC-4": 0.017, "CNC-5": 0.022,
    "CNC-6": 0.015, "CNC-7": 0.020, "CNC-8": 0.019, "VMC-1": 0.024, "VMC-2": 0.021,
}

OTHER_NOTES = [
    "Waiting for first-piece approval from QC",
    "Raw material not at machine",
    "Crane busy, could not load the next bin",
    "Coolant top-up",
    "Gauge sent for calibration, waited for spare",
]
SHIFT_NOTES = [
    "Insert changed mid-shift",
    "Chips clogging the conveyor, cleared twice",
    "Ran with spare chuck jaws",
    "Bin count verified with supervisor",
]


def team_for(d: date, shift: str) -> list[str]:
    """Team A is on Day in even ISO weeks and on Night in odd ones."""
    week = d.isocalendar()[1]
    day_team = TEAM_A if week % 2 == 0 else TEAM_B
    night_team = TEAM_B if day_team is TEAM_A else TEAM_A
    return day_team if shift == "DAY" else night_team


def operator_for(d: date, shift: str, machine: str) -> str:
    team = team_for(d, shift)
    for idx, station in enumerate(STATIONS):
        if machine in station:
            op = team[idx]
            if op in JOINERS and d < JOINERS[op][0]:
                return JOINERS[op][1]
            return op
    raise KeyError(machine)


def learning_factor(op: str, d: date) -> float:
    """New joiners start at about 78 % of their skill and get close to 100 % within ~2 months."""
    if op not in JOINERS:
        return 1.0
    days = (d - JOINERS[op][0]).days
    return 1.0 - 0.22 * math.exp(-max(days, 0) / 21)


# --------------------------------------------------------------------------
# Data checks (same rules as server/dataChecks.ts)
# --------------------------------------------------------------------------


def check_record(target: int, good: int, rejected: int, downtime: float, allocated_hours: float) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    flags: list[str] = []
    produced = good + rejected
    productive = allocated_hours * 60
    if target > 0 and produced > math.ceil(target * MAX_OUTPUT_FACTOR):
        errors.append("OUTPUT_ABOVE_MAXIMUM")
    if downtime > SHIFT_MINUTES:
        errors.append("DOWNTIME_ABOVE_SHIFT")
    if errors:
        return errors, flags
    if target > 0 and good > target * HIGH_EFFICIENCY_LIMIT:
        flags.append("HIGH_EFFICIENCY")
    if produced > 0 and rejected / produced > HIGH_REJECT_LIMIT:
        flags.append("HIGH_REJECTS")
    if downtime > productive:
        flags.append("DOWNTIME_OVER_PRODUCTIVE")
    if downtime >= productive and produced > 0:
        flags.append("OUTPUT_DESPITE_FULL_DOWNTIME")
    if produced == 0 and downtime == 0:
        flags.append("NO_OUTPUT_NO_DOWNTIME")
    return errors, flags


def target_quantity(cycle_seconds: int, hours: float) -> int:
    return math.floor(hours * 3600 / cycle_seconds)


# --------------------------------------------------------------------------
# Generation (pure: no database)
# --------------------------------------------------------------------------


@dataclass
class Stop:
    reason: str
    minutes: int
    note: str = ""


@dataclass
class Entry:
    production_date: date
    shift: str
    machine: str
    job: str
    operation: str
    operator: str
    allocated_hours: float
    cycle_seconds: int
    target: int
    good: int
    rejected: int
    stops: list[Stop] = field(default_factory=list)
    notes: str = ""
    flags: list[str] = field(default_factory=list)
    reviewed_by: str | None = None
    review_note: str | None = None
    # Pieces written above what was really made (a planted counting mistake); they never reach the next operation.
    over_counted: int = 0

    @property
    def downtime(self) -> int:
        return sum(s.minutes for s in self.stops)


@dataclass
class Allocation:
    production_date: date
    shift: str
    machine: str
    job: str
    operation: str
    hours: float
    supervisor: str
    note: str = "Urgent order split"


@dataclass
class MachineState:
    job: str
    operation: str
    days_left: int
    parts_since_tool_change: int = 0
    tool_life: int = 2500
    just_changed: bool = True


# A VMC part whose pieces already waiting for OP-30 exceed this is not started again on a CNC pair
# (the planner does not pile up stock in front of the slower VMCs).
MAX_WIP_BEFORE_VMC = 3000


# Below this many pieces waiting for OP-30, the planner tries to start that part on a free CNC pair
# so the VMCs are not left without work.
LOW_WIP_BEFORE_VMC = 800


def pick_cnc_job(
    rng: random.Random, standards: dict, current: str | None, wip: dict | None = None, running: set | None = None
) -> str:
    jobs = sorted({j for (j, op) in standards if op == "OP-10" and (j, "OP-20") in standards})
    wip = wip or {}
    running = running or set()
    vmc_jobs = sorted({j for (j, op) in standards if op == "OP-30"})
    short = [j for j in vmc_jobs if j != current and j not in running and wip.get((j, "OP-30"), 0) < LOW_WIP_BEFORE_VMC]
    if short and rng.random() < 0.7:
        return rng.choice(short)
    choices = [
        j for j in jobs
        if j != current and wip.get((j, "OP-30"), 0) <= MAX_WIP_BEFORE_VMC
    ] or [j for j in jobs if j != current] or jobs
    return rng.choice(choices)


def pick_vmc_job(rng: random.Random, standards: dict, current: str | None, other: str | None, wip: dict | None = None) -> str:
    """The planner gives a VMC the OP-30 part with the most pieces waiting for it."""
    jobs = sorted({j for (j, op) in standards if op == "OP-30"})
    choices = [j for j in jobs if j not in (current, other)] or jobs
    wip = wip or {}
    most = max(wip.get((j, "OP-30"), 0) for j in choices)
    if most > 0:
        choices = [j for j in choices if wip.get((j, "OP-30"), 0) == most]
    return rng.choice(choices)


def previous_operation(standards: dict, job: str, operation: str) -> str | None:
    """The operation before this one in the part's routing (OP-20 -> OP-10), or None for the first."""
    ops = sorted(op for (j, op) in standards if j == job)
    i = ops.index(operation)
    return ops[i - 1] if i > 0 else None


def generate(start: date, end: date, standards: dict[tuple[str, str], int], seed: int = 2026) -> tuple[list[Entry], list[Allocation]]:
    """
    standards: (job_code, operation_code) -> standard cycle seconds, from the routing.
    Returns the shift entries and the split-shift allocations, oldest first.
    """
    rng = random.Random(seed)
    entries: list[Entry] = []
    allocations: list[Allocation] = []

    # Work in progress: (job, operation) -> good pieces from the previous operation waiting for this one.
    wip: dict[tuple[str, str], int] = defaultdict(int)
    state: dict[str, MachineState] = {}
    for a, b in CNC_PAIRS:
        job = pick_cnc_job(rng, standards, None)
        days = rng.randint(6, 18)
        state[a] = MachineState(job, "OP-10", days)
        state[b] = MachineState(job, "OP-20", days)
    vmc_job = None
    for m in VMC_MACHINES:
        vmc_job = pick_vmc_job(rng, standards, None, vmc_job if m == "VMC-2" else None)
        state[m] = MachineState(vmc_job, "OP-30", rng.randint(6, 18))

    maintenance_day = {m: 3 + i * 2 for i, m in enumerate(list(BASE_REJECT))}
    planted_counting = set()
    planted_empty = set()

    d = start
    while d <= end:
        shifts = shifts_on(d)
        if shifts:
            # Job changes happen at the start of a working day.
            for a, b in CNC_PAIRS:
                if state[a].days_left <= 0:
                    running = {state[x].job for x, _ in CNC_PAIRS if x != a}
                    job = pick_cnc_job(rng, standards, state[a].job, wip, running)
                    days = rng.randint(6, 18)
                    state[a] = MachineState(job, "OP-10", days, tool_life=state[a].tool_life)
                    state[b] = MachineState(job, "OP-20", days, tool_life=state[b].tool_life)
            for m in VMC_MACHINES:
                if state[m].days_left <= 0:
                    other = state["VMC-2" if m == "VMC-1" else "VMC-1"].job
                    state[m] = MachineState(pick_vmc_job(rng, standards, state[m].job, other, wip), "OP-30", rng.randint(6, 18))

            pre_diwali = in_range(d, PRE_DIWALI)
            post_diwali = in_range(d, POST_DIWALI)

            for shift in shifts:
                # Load shedding / grid trips hit the whole plant at once.
                power_cut = rng.randint(30, 150) if rng.random() < 0.10 else 0
                # Machines in routing order, so pieces made at OP-10 this shift can go on to OP-20.
                for machine, ms in sorted(state.items(), key=lambda kv: (kv[1].operation, kv[0])):
                    op = operator_for(d, shift, machine)
                    cycle = standards[(ms.job, ms.operation)]
                    # Occasionally a supervisor splits the 8 productive hours between two jobs.
                    split = (
                        machine.startswith("CNC")
                        and not ms.just_changed
                        and not pre_diwali
                        and rng.random() < 0.035
                    )
                    plan: list[tuple[str, str, float, bool]] = []
                    # Line balancing: OP-20 is usually faster than OP-10. When the pieces waiting for it would
                    # last only part of the shift, the supervisor splits the shift: OP-20 until they are done,
                    # then the same part's OP-10 for the remaining hours (fills the buffer for the next shift).
                    balance_hours = None
                    if machine.startswith("CNC") and ms.operation == "OP-20" and not split:
                        per_hour = 3600 / cycle * 0.85
                        hours_of_work = wip[(ms.job, "OP-20")] / per_hour
                        if hours_of_work < PLANNED_HOURS - 1:
                            balance_hours = 0 if hours_of_work < 0.5 else min(max(round(hours_of_work), 1), PLANNED_HOURS - 1)
                    if balance_hours == 0:
                        # Hardly anything waiting (e.g. the day the pair starts a new part): OP-10 all shift.
                        plan = [(ms.job, "OP-10", PLANNED_HOURS, ms.just_changed)]
                    elif balance_hours is not None:
                        plan = [
                            (ms.job, "OP-20", balance_hours, ms.just_changed),
                            (ms.job, "OP-10", PLANNED_HOURS - balance_hours, False),
                        ]
                        sup = "sup01" if shift == "DAY" else "sup02"
                        for job, oper, hours, _ in plan:
                            allocations.append(Allocation(d, shift, machine, job, oper, hours, sup, "Balancing OP-10 / OP-20"))
                    elif split:
                        first = rng.choice([3, 4, 5])
                        other_job = pick_cnc_job(rng, standards, ms.job, wip)
                        plan = [(ms.job, ms.operation, first, False), (other_job, ms.operation, PLANNED_HOURS - first, True)]
                        sup = "sup01" if shift == "DAY" else "sup02"
                        for job, oper, hours, _ in plan:
                            allocations.append(Allocation(d, shift, machine, job, oper, hours, sup, "Urgent order split"))
                    else:
                        plan = [(ms.job, ms.operation, PLANNED_HOURS, ms.just_changed)]

                    for part_idx, (job, oper, hours, setup) in enumerate(plan):
                        cyc = standards[(job, oper)]
                        planned = hours * 60
                        stops: list[Stop] = []
                        share = hours / PLANNED_HOURS
                        if balance_hours and part_idx == 1:
                            stops.append(Stop("NEW_JOB_SETUP", rng.randint(15, 30), "Changeover from OP-20 to OP-10"))
                        if setup:
                            stops.append(Stop("NEW_JOB_SETUP", rng.randint(60, 150)))
                            stops.append(Stop("OTHER", rng.randint(20, 45), "Waiting for first-piece approval from QC"))
                        if power_cut:
                            # A power cut hits the whole shift; in a split shift each part gets its share.
                            cut = round(power_cut * share)
                            if cut > 0:
                                stops.append(Stop("POWER_OFF", cut))
                        wear = min(1.0, ms.parts_since_tool_change / ms.tool_life)
                        if rng.random() < (0.2 + 0.6 * wear) * share:
                            stops.append(Stop("TOOL_CHANGE", rng.randint(15, 40)))
                            ms.parts_since_tool_change = 0
                            ms.tool_life = rng.randint(2000, 3200)
                            wear = 0.0
                        if shift == "DAY" and d.day == maintenance_day[machine] and part_idx == 0:
                            stops.append(Stop("MACHINE_MAINTENANCE", rng.randint(60, 120)))
                        if machine == SPINDLE_TROUBLE[0] and d == SPINDLE_REPAIR_DAY and shift == "DAY":
                            stops.append(Stop("MACHINE_MAINTENANCE", 480, "Spindle bearing replaced"))
                        breakdown_p = 0.015
                        if machine == SPINDLE_TROUBLE[0] and in_range(d, SPINDLE_TROUBLE[1:]):
                            breakdown_p = 0.22
                        if rng.random() < breakdown_p * share:
                            note = "Spindle vibration, bearing noise" if breakdown_p > 0.05 else ""
                            stops.append(Stop("BREAKDOWN", rng.randint(60, 300), note))
                        no_load_p = 0.0 if pre_diwali else (0.3 if post_diwali else 0.07)
                        if rng.random() < no_load_p * share:
                            idle = int(rng.choice([60, 120, 180, 240, planned]))
                            if idle == planned:
                                stops = [Stop("NO_LOAD", idle, "No material planned for this machine")]
                            else:
                                stops.append(Stop("NO_LOAD", idle))
                        if rng.random() < 0.06 * share:
                            stops.append(Stop("OTHER", rng.randint(15, 45), rng.choice(OTHER_NOTES)))

                        # In a split shift, a part's stops can not be longer than the hours given to it.
                        limit = SHIFT_MINUTES if len(plan) == 1 else planned
                        downtime = sum(s.minutes for s in stops)
                        while downtime > limit and stops:
                            excess = downtime - limit
                            last = stops[-1]
                            if last.minutes > excess:
                                last.minutes -= excess
                            else:
                                stops.pop()
                            downtime = sum(s.minutes for s in stops)
                        run = max(planned - downtime, 0)

                        speed = 0.88 * SKILL[op] * learning_factor(op, d) * (1 - 0.05 * wear)
                        if shift == "NIGHT":
                            speed *= 0.95
                        if pre_diwali:
                            speed *= 1.02
                        speed *= rng.gauss(1.0, 0.03)
                        speed = min(max(speed, 0.6), 1.08)
                        produced = int(run * 60 / cyc * speed)
                        # A later operation can only machine the pieces waiting for it.
                        prev_op = previous_operation(standards, job, oper)
                        if prev_op is not None and produced > wip[(job, oper)]:
                            waiting = produced - wip[(job, oper)]
                            produced = wip[(job, oper)]
                            idle = min(math.ceil(waiting * cyc / speed / 60), run)
                            if idle > 0:
                                stops.append(Stop("NO_LOAD", idle, f"Waiting for parts from {prev_op}"))

                        reject_p = BASE_REJECT[machine] + 0.01 * wear + (0.003 if shift == "NIGHT" else 0)
                        if machine in BAD_INSERT_BATCH[0] and in_range(d, BAD_INSERT_BATCH[1:]):
                            reject_p = rng.uniform(0.07, 0.10)
                        rejected = sum(1 for _ in range(produced) if rng.random() < reject_p)
                        good = produced - rejected
                        real_good = good

                        target = target_quantity(cyc, hours)
                        notes = rng.choice(SHIFT_NOTES) if rng.random() < 0.03 else ""

                        key = (d, shift, machine)
                        # Planted: a counting mistake (good written too high, but still possible).
                        # (Only at OP-10, which has raw material; the over-count is not passed on as real pieces.)
                        if oper == "OP-10" and rng.random() < 0.0012 and len(planted_counting) < 6 and target > 0:
                            good = min(int(target * rng.uniform(1.22, 1.27)), math.ceil(target * MAX_OUTPUT_FACTOR) - rejected)
                            planted_counting.add(key)
                        # Planted: an entry saved without any numbers.
                        elif rng.random() < 0.0006 and len(planted_empty) < 4:
                            good, rejected, stops = 0, 0, []
                            planted_empty.add(key)
                        # Planted: worst shift of the bad insert batch.
                        if machine == "CNC-3" and d == BAD_INSERT_BATCH[1] + timedelta(days=5) and shift == "DAY":
                            rejected = int((good + rejected) * 0.24)
                            good = produced - rejected

                        entry = Entry(d, shift, machine, job, oper, op, hours, cyc, target, good, rejected, stops, notes)
                        entry.over_counted = max(good - real_good, 0)
                        # Pieces move on: this operation used its input; its good pieces wait for the next one.
                        if prev_op is not None:
                            wip[(job, oper)] -= good + rejected
                        next_ops = sorted(o for (j, o) in standards if j == job and o > oper)
                        if next_ops:
                            wip[(job, next_ops[0])] += good - entry.over_counted
                        errors, entry.flags = check_record(target, good, rejected, entry.downtime, hours)
                        if errors:
                            raise AssertionError(f"generated an impossible entry: {entry} {errors}")
                        entries.append(entry)
                        ms.parts_since_tool_change += good + rejected
                    ms.just_changed = False
            for ms in state.values():
                ms.days_left -= 1
        d += timedelta(days=1)

    # Two recent unusual entries the supervisor has not checked yet.
    recent_days = sorted({e.production_date for e in entries})[-3:]
    if len(recent_days) == 3:
        high = next(
            e for e in entries
            if e.production_date == recent_days[0] and e.shift == "DAY" and e.operation == "OP-10" and e.target > 0 and e.good > 0
        )
        written = min(int(high.target * 1.24), math.ceil(high.target * MAX_OUTPUT_FACTOR) - high.rejected)
        high.over_counted += max(written - high.good, 0)
        high.good = written
        empty = next(e for e in entries if e.production_date == recent_days[1] and e.machine.startswith("VMC"))
        empty.good, empty.rejected, empty.stops = 0, 0, []
        for e in (high, empty):
            _, e.flags = check_record(e.target, e.good, e.rejected, e.downtime, e.allocated_hours)

    # Supervisors check flagged entries; the last 10 days are still waiting.
    cutoff = end - timedelta(days=10)
    for e in entries:
        if e.flags and e.production_date <= cutoff:
            e.reviewed_by = "sup01" if e.shift == "DAY" else "sup02"
            e.review_note = {
                "HIGH_EFFICIENCY": "Recounted the bin with the operator; count corrected on the job card",
                "HIGH_REJECTS": "Insert batch faulty; supplier informed, rejects quarantined",
                "DOWNTIME_OVER_PRODUCTIVE": "Machine was down most of the shift; checked with maintenance",
                "OUTPUT_DESPITE_FULL_DOWNTIME": "Parts were made after the repair; times confirmed",
                "NO_OUTPUT_NO_DOWNTIME": "Operator forgot to fill the numbers; told to request a correction",
            }[e.flags[0]]
    return entries, allocations


def summarize(entries: list[Entry], allocations: list[Allocation]) -> dict:
    produced = sum(e.good + e.rejected for e in entries)
    rejected = sum(e.rejected for e in entries)
    reasons: dict[str, int] = {}
    for e in entries:
        for s in e.stops:
            reasons[s.reason] = reasons.get(s.reason, 0) + s.minutes
    flags: dict[str, int] = {}
    for e in entries:
        for f in e.flags:
            flags[f] = flags.get(f, 0) + 1
    days = sorted({e.production_date for e in entries})
    return {
        "records": len(entries),
        "stoppages": sum(len(e.stops) for e in entries),
        "split_shift_allocations": len(allocations),
        "working_days": len(days),
        "first_day": days[0].isoformat() if days else None,
        "last_day": days[-1].isoformat() if days else None,
        "good_output": sum(e.good for e in entries),
        "target": sum(e.target for e in entries),
        "reject_rate_percent": round(100 * rejected / produced, 2) if produced else None,
        "downtime_minutes_by_reason": dict(sorted(reasons.items(), key=lambda kv: -kv[1])),
        "flagged_entries": flags,
        "flagged_waiting_for_check": sum(1 for e in entries if e.flags and not e.reviewed_by),
    }


# --------------------------------------------------------------------------
# Sample cost rates (assumptions, written only where the owner has not set one)
# --------------------------------------------------------------------------

SAMPLE_HOUR_RATES = {"CNC": 650, "VMC": 900}
# part: (material cost per piece, selling price per piece), in rupees.
# Prices were set from each part's actual cost to make in the generated year (all its operations at the
# machine hour rates, plus material), with margins of about 14-26%, rounded.
SAMPLE_PART_RATES = {
    "THF-01": (120, 230), "MMF-02": (95, 295), "PBW-03": (22, 72), "FRD-04": (140, 215), "PCP-05": (110, 350),
    "GFS-06": (160, 280), "HSR-07": (260, 405), "SSS-08": (75, 225), "ESD-09": (210, 535),
}
# A rate revision at the start of the financial year (April 2026): power tariff up, so machine hour rates
# rise; four parts get a price increase agreed with the customer. Shows the "effective from" history.
SAMPLE_RATE_CHANGES = {
    "month": "2026-04",
    "hour_rates": {"CNC": 690, "VMC": 950},
    "part_rates": {"THF-01": (120, 240), "FRD-04": (140, 225), "SSS-08": (75, 235), "PBW-03": (22, 75)},
}


# --------------------------------------------------------------------------
# Database
# --------------------------------------------------------------------------


def ist_to_utc(d: date, hour: int, minute: int = 0) -> str:
    local = datetime(d.year, d.month, d.day, hour, minute, tzinfo=timezone(timedelta(hours=5, minutes=30)))
    return local.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def load_plant(cur) -> dict:
    cur.execute("SELECT id, machine_code FROM machines")
    machines = {code: i for i, code in cur.fetchall()}
    cur.execute("SELECT id, job_code FROM jobs")
    jobs = {code: i for i, code in cur.fetchall()}
    cur.execute("SELECT id, operation_code FROM operations")
    ops = {code: i for i, code in cur.fetchall()}
    cur.execute("SELECT id, username FROM users")
    users = {name: i for i, name in cur.fetchall()}
    cur.execute("SELECT id, reason_code FROM downtime_reasons")
    reasons = {code: i for i, code in cur.fetchall()}
    cur.execute(
        """SELECT j.job_code, o.operation_code, s.cycle_time_seconds
           FROM job_operation_standards s JOIN jobs j ON j.id = s.job_id JOIN operations o ON o.id = s.operation_id
           WHERE s.is_active = 1"""
    )
    standards = {(j, o): int(c) for j, o, c in cur.fetchall()}
    needed = set(BASE_REJECT) - set(machines)
    needed |= {u for u in TEAM_A + TEAM_B + ["sup01", "sup02"] if u not in users}
    needed |= {r for r in ["NEW_JOB_SETUP", "POWER_OFF", "TOOL_CHANGE", "MACHINE_MAINTENANCE", "BREAKDOWN", "NO_LOAD", "OTHER"] if r not in reasons}
    if needed:
        raise SystemExit(f"Plant setup is missing {sorted(needed)}. Run sql/003_seed_plant_setup.py and the migrations first.")
    return {"machines": machines, "jobs": jobs, "ops": ops, "users": users, "reasons": reasons, "standards": standards}


def apply_sample_rates(cur, start: date, end: date) -> dict:
    """Set sample cost rates from the batch's first month (and the April revision if it falls inside the
    batch), only for a machine type or part that has no rate at all. Returns the rows written, so a batch
    delete can undo them."""
    first, last = start.strftime("%Y-%m"), end.strftime("%Y-%m")
    change = SAMPLE_RATE_CHANGES["month"]
    revise = first < change <= last
    written: dict = {"hour_rates": [], "part_rates": []}
    for machine_type, value in SAMPLE_HOUR_RATES.items():
        cur.execute("SELECT COUNT(*) FROM machine_hour_rates WHERE machine_type = %s", (machine_type,))
        if cur.fetchone()[0]:
            continue
        rows = [(first, value)]
        if revise and machine_type in SAMPLE_RATE_CHANGES["hour_rates"]:
            rows.append((change, SAMPLE_RATE_CHANGES["hour_rates"][machine_type]))
        for month, rate in rows:
            cur.execute(
                "INSERT INTO machine_hour_rates (machine_type, effective_month, hour_rate) VALUES (%s, %s, %s)",
                (machine_type, month, rate),
            )
            written["hour_rates"].append([machine_type, month, rate])
    for code, (material, price) in SAMPLE_PART_RATES.items():
        cur.execute(
            "SELECT COUNT(*) FROM part_rates pr JOIN jobs j ON j.id = pr.job_id WHERE j.job_code = %s", (code,)
        )
        if cur.fetchone()[0]:
            continue
        rows = [(first, material, price)]
        if revise and code in SAMPLE_RATE_CHANGES["part_rates"]:
            rows.append((change, *SAMPLE_RATE_CHANGES["part_rates"][code]))
        for month, mat, pr in rows:
            cur.execute(
                """INSERT INTO part_rates (job_id, effective_month, material_cost_per_piece, selling_price_per_piece)
                   SELECT id, %s, %s, %s FROM jobs WHERE job_code = %s""",
                (month, mat, pr, code),
            )
            if cur.rowcount:
                written["part_rates"].append([code, month, mat, pr])
    return written


def write_batch(conn, entries: list[Entry], allocations: list[Allocation], start: date, end: date, seed: int, summary: dict) -> int:
    cur = conn.cursor()
    plant = load_plant(cur)
    rates = apply_sample_rates(cur, start, end)
    cur.execute(
        "INSERT INTO synthetic_batches (start_date, end_date, random_seed, summary_json, rates_set_json) VALUES (%s, %s, %s, %s, %s)",
        (start, end, seed, json.dumps(summary), json.dumps(rates)),
    )
    batch_id = cur.lastrowid
    rows: list[tuple[int, str, int]] = []

    for a in allocations:
        cur.execute(
            """INSERT INTO shift_allocations (production_date, shift_code, machine_id, job_id, operation_id, allocated_hours, allocated_by, note, created_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (a.production_date, a.shift, plant["machines"][a.machine], plant["jobs"][a.job], plant["ops"][a.operation],
             a.hours, plant["users"][a.supervisor], a.note, ist_to_utc(a.production_date, 7, 45) if a.shift == "DAY" else ist_to_utc(a.production_date, 19, 45)),
        )
        rows.append((batch_id, "shift_allocations", cur.lastrowid))

    for e in entries:
        if e.shift == "DAY":
            submitted = ist_to_utc(e.production_date, 19, 50)
        else:
            submitted = ist_to_utc(e.production_date + timedelta(days=1), 7, 50)
        reviewed_at = None
        if e.reviewed_by:
            reviewed_at = ist_to_utc(e.production_date + timedelta(days=1), 11, 30)
        cur.execute(
            """INSERT INTO production_records (
                 production_date, shift_code, machine_id, job_id, operation_id, operator_id,
                 allocated_hours, cycle_time_seconds, target_quantity, good_actual_qty, rejected_qty,
                 total_downtime_minutes, notes, review_flags, flags_reviewed_by, flags_reviewed_at, flags_review_note,
                 is_demo, submitted_at, updated_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 0, %s, %s)""",
            (e.production_date, e.shift, plant["machines"][e.machine], plant["jobs"][e.job], plant["ops"][e.operation],
             plant["users"][e.operator], e.allocated_hours, e.cycle_seconds, e.target, e.good, e.rejected,
             e.downtime, e.notes, ",".join(e.flags) or None,
             plant["users"][e.reviewed_by] if e.reviewed_by else None, reviewed_at, e.review_note, submitted, submitted),
        )
        record_id = cur.lastrowid
        rows.append((batch_id, "production_records", record_id))
        for s in e.stops:
            in_hours = s.minutes >= 60 and s.minutes % 30 == 0
            cur.execute(
                """INSERT INTO downtime_events (record_id, reason_id, duration_minutes, entered_value, entered_unit, note, created_at)
                   VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                (record_id, plant["reasons"][s.reason], s.minutes, s.minutes / 60 if in_hours else s.minutes,
                 "hours" if in_hours else "minutes", s.note, submitted),
            )

    cur.executemany("INSERT INTO synthetic_batch_rows (batch_id, table_name, row_id) VALUES (%s, %s, %s)", rows)
    cur.close()
    return batch_id


def delete_batch(conn, batch_id: int) -> None:
    cur = conn.cursor()
    cur.execute("SELECT rates_set_json, start_date, end_date FROM synthetic_batches WHERE id = %s", (batch_id,))
    row = cur.fetchone()
    if not row:
        raise SystemExit(f"No synthetic batch {batch_id}.")
    rates = json.loads(row[0])
    start, end = row[1], row[2]
    # Stoppages go with their records (ON DELETE CASCADE).
    cur.execute(
        """DELETE pr FROM production_records pr
           JOIN synthetic_batch_rows b ON b.table_name = 'production_records' AND b.row_id = pr.id
           WHERE b.batch_id = %s""",
        (batch_id,),
    )
    records = cur.rowcount
    cur.execute(
        """DELETE sa FROM shift_allocations sa
           JOIN synthetic_batch_rows b ON b.table_name = 'shift_allocations' AND b.row_id = sa.id
           WHERE b.batch_id = %s""",
        (batch_id,),
    )
    allocs = cur.rowcount
    # Undo the sample rates this batch wrote, unless the owner has changed them since.
    for machine_type, month, value in rates.get("hour_rates", []):
        cur.execute(
            "DELETE FROM machine_hour_rates WHERE machine_type = %s AND effective_month = %s AND hour_rate = %s",
            (machine_type, month, value),
        )
    for code, month, material, price in rates.get("part_rates", []):
        cur.execute(
            """DELETE pr FROM part_rates pr JOIN jobs j ON j.id = pr.job_id
               WHERE j.job_code = %s AND pr.effective_month = %s
                 AND pr.material_cost_per_piece = %s AND pr.selling_price_per_piece = %s""",
            (code, month, material, price),
        )
    # AI reports for these dates were written from data that no longer exists.
    cur.execute(
        """DELETE FROM ai_reports
           WHERE (report_type = 'DAILY' AND period_key BETWEEN %s AND %s)
              OR (report_type = 'MONTHLY' AND period_key BETWEEN %s AND %s)""",
        (start.isoformat(), end.isoformat(), start.isoformat()[:7], end.isoformat()[:7]),
    )
    reports = cur.rowcount
    cur.execute("DELETE FROM synthetic_batches WHERE id = %s", (batch_id,))
    cur.close()
    print(f"Deleted batch {batch_id}: {records} shift entries (with their stoppages), {allocs} split-shift allocations, "
          f"{reports} saved AI reports; sample cost rates removed where unchanged.")


def count_real_records(cur) -> int:
    cur.execute(
        """SELECT COUNT(*) FROM production_records pr
           WHERE NOT EXISTS (SELECT 1 FROM synthetic_batch_rows b WHERE b.table_name = 'production_records' AND b.row_id = pr.id)"""
    )
    return int(cur.fetchone()[0])


def list_batches(cur) -> None:
    cur.execute("SELECT id, start_date, end_date, random_seed, created_at, summary_json FROM synthetic_batches ORDER BY id")
    rows = cur.fetchall()
    if not rows:
        print("No synthetic batches.")
    for bid, s, e, seed, created, summary in rows:
        info = json.loads(summary)
        print(f"Batch {bid}: {s} to {e}, seed {seed}, {info['records']} entries, created {created} UTC")


def main() -> None:
    from plant_db import connect, load_env  # imported here so tests do not need a database

    load_env()
    yesterday = (datetime.now(timezone(timedelta(hours=5, minutes=30))) - timedelta(days=1)).date()
    parser = argparse.ArgumentParser(description="Generate one year of synthetic shift entries.")
    parser.add_argument("--start", type=date.fromisoformat, help="first day (default: 364 days before --end)")
    parser.add_argument("--end", type=date.fromisoformat, default=yesterday, help="last day (default: yesterday)")
    parser.add_argument("--seed", type=int, default=2026, help="random seed; the same seed gives the same data")
    parser.add_argument("--dry-run", action="store_true", help="show the summary without writing anything")
    parser.add_argument("--allow-existing", action="store_true", help="write even if entries that are not synthetic already exist")
    parser.add_argument("--list-batches", action="store_true")
    parser.add_argument("--delete-batch", type=int, metavar="ID")
    args = parser.parse_args()
    start = args.start or args.end - timedelta(days=364)

    conn = connect()
    try:
        cur = conn.cursor()
        if args.list_batches:
            list_batches(cur)
            return
        if args.delete_batch is not None:
            delete_batch(conn, args.delete_batch)
            conn.commit()
            return

        plant = load_plant(cur)
        print(f"Generating {start} to {args.end} (seed {args.seed})...")
        entries, allocations = generate(start, args.end, plant["standards"], args.seed)
        summary = summarize(entries, allocations)
        print(json.dumps(summary, indent=2))
        if args.dry_run:
            print("Dry run: nothing was written.")
            return
        real = count_real_records(cur)
        if real and not args.allow_existing:
            raise SystemExit(
                f"{real} shift entries that are not synthetic already exist. Synthetic data would mix with them. "
                "Use --allow-existing only if you are sure."
            )
        batch_id = write_batch(conn, entries, allocations, start, args.end, args.seed, summary)
        conn.commit()
        print(f"Saved as batch {batch_id}. Remove it any time with: python scripts/generate_synthetic_data.py --delete-batch {batch_id}")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
