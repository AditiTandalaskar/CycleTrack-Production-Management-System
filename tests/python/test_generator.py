"""
Tests for scripts/generate_synthetic_data.py (no database needed).
Run from the project folder:  python -m unittest discover -s tests/python -v
"""
import math
import sys
import unittest
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

import generate_synthetic_data as g  # noqa: E402

# Standard cycle times from sql/003_seed_plant_setup.py
STANDARDS = {
    ("THF-01", "OP-10"): 180, ("THF-01", "OP-20"): 75,
    ("MMF-02", "OP-10"): 150, ("MMF-02", "OP-20"): 75, ("MMF-02", "OP-30"): 195,
    ("PBW-03", "OP-10"): 75, ("PBW-03", "OP-20"): 45,
    ("FRD-04", "OP-10"): 95, ("FRD-04", "OP-20"): 50,
    ("PCP-05", "OP-10"): 105, ("PCP-05", "OP-20"): 75, ("PCP-05", "OP-30"): 345,
    ("GFS-06", "OP-10"): 155, ("GFS-06", "OP-20"): 100,
    ("HSR-07", "OP-10"): 150, ("HSR-07", "OP-20"): 150,
    ("SSS-08", "OP-10"): 135, ("SSS-08", "OP-20"): 135, ("SSS-08", "OP-30"): 60,
    ("ESD-09", "OP-10"): 145, ("ESD-09", "OP-20"): 140, ("ESD-09", "OP-30"): 390,
}
START, END = date(2025, 12, 1), date(2026, 11, 30)
ENTRIES, ALLOCATIONS = g.generate(START, END, STANDARDS, seed=2026)


def efficiency(entries):
    target = sum(e.target for e in entries)
    return sum(e.good for e in entries) / target if target else 0


class DataCheckRules(unittest.TestCase):
    """Same limits as tests/dataChecks.test.ts, so Python and the app agree."""

    def test_refused(self):
        self.assertEqual(g.check_record(384, 496, 4, 40, 8)[0], [])
        self.assertEqual(len(g.check_record(384, 497, 4, 40, 8)[0]), 1)  # 501 > ceil(384 x 1.3) = 500
        self.assertEqual(len(g.check_record(384, 0, 0, 721, 8)[0]), 1)

    def test_flags(self):
        self.assertEqual(g.check_record(384, 461, 0, 40, 8)[1], ["HIGH_EFFICIENCY"])
        self.assertEqual(g.check_record(384, 460, 0, 40, 8)[1], [])
        self.assertEqual(g.check_record(384, 80, 21, 40, 8)[1], ["HIGH_REJECTS"])
        self.assertEqual(g.check_record(384, 80, 20, 40, 8)[1], [])
        self.assertEqual(g.check_record(384, 0, 0, 481, 8)[1], ["DOWNTIME_OVER_PRODUCTIVE"])
        self.assertEqual(g.check_record(384, 350, 4, 480, 8)[1], ["OUTPUT_DESPITE_FULL_DOWNTIME"])
        self.assertEqual(g.check_record(384, 0, 0, 0, 8)[1], ["NO_OUTPUT_NO_DOWNTIME"])


class GeneratedYear(unittest.TestCase):
    def test_same_seed_same_data(self):
        again, _ = g.generate(START, END, STANDARDS, seed=2026)
        self.assertEqual([(e.production_date, e.machine, e.good, e.rejected) for e in again],
                         [(e.production_date, e.machine, e.good, e.rejected) for e in ENTRIES])

    def test_size(self):
        self.assertGreaterEqual(len(ENTRIES), 6000)
        self.assertGreater(len(ALLOCATIONS), 100)

    def test_every_entry_passes_the_app_checks_and_has_the_right_flags(self):
        for e in ENTRIES:
            errors, flags = g.check_record(e.target, e.good, e.rejected, e.downtime, e.allocated_hours)
            self.assertEqual(errors, [], e)
            self.assertEqual(flags, e.flags, e)

    def test_targets_use_the_standard_formula(self):
        for e in ENTRIES:
            self.assertEqual(e.cycle_seconds, STANDARDS[(e.job, e.operation)])
            self.assertEqual(e.target, math.floor(e.allocated_hours * 3600 / e.cycle_seconds))

    def test_calendar(self):
        for e in ENTRIES:
            self.assertNotIn(e.production_date, g.HOLIDAYS, e)
            if e.production_date.weekday() == 6:
                self.assertIn(e.production_date, g.OVERTIME_SUNDAYS)
                self.assertEqual(e.shift, "DAY")

    def test_routing(self):
        for e in ENTRIES:
            self.assertEqual(e.machine.startswith("VMC"), e.operation == "OP-30", e)

    def test_one_operator_per_station_and_shift(self):
        seen = defaultdict(set)
        for e in ENTRIES:
            seen[(e.production_date, e.shift, e.machine)].add(e.operator)
        self.assertTrue(all(len(ops) == 1 for ops in seen.values()))

    def test_split_shifts_add_up_to_8_hours(self):
        hours = defaultdict(float)
        for a in ALLOCATIONS:
            hours[(a.production_date, a.shift, a.machine)] += a.hours
        self.assertTrue(all(h == 8 for h in hours.values()))

    def test_reject_rate_is_1_to_3_percent(self):
        produced = sum(e.good + e.rejected for e in ENTRIES)
        rate = sum(e.rejected for e in ENTRIES) / produced
        self.assertGreaterEqual(rate, 0.01)
        self.assertLessEqual(rate, 0.03)

    def test_night_shift_is_slower(self):
        day = [e for e in ENTRIES if e.shift == "DAY"]
        night = [e for e in ENTRIES if e.shift == "NIGHT"]
        self.assertLess(efficiency(night), efficiency(day))

    def test_new_joiner_improves(self):
        joined = g.JOINERS["op13"][0]
        first = [e for e in ENTRIES if e.operator == "op13" and e.production_date < joined + timedelta(days=21)]
        later = [e for e in ENTRIES if e.operator == "op13" and e.production_date >= joined + timedelta(days=120)]
        self.assertTrue(first and later)
        self.assertLess(efficiency(first), efficiency(later) - 0.05)
        self.assertFalse([e for e in ENTRIES if e.operator == "op13" and e.production_date < joined])

    def test_planted_spindle_trouble_on_cnc5(self):
        machine, start, end = g.SPINDLE_TROUBLE
        counts = defaultdict(int)
        for e in ENTRIES:
            if start <= e.production_date <= end:
                counts[e.machine] += sum(1 for s in e.stops if s.reason == "BREAKDOWN")
        others = max(v for m, v in counts.items() if m != machine)
        self.assertGreater(counts[machine], 2 * others)

    def test_planted_bad_insert_batch(self):
        machines, start, end = g.BAD_INSERT_BATCH

        def rate(rows):
            produced = sum(e.good + e.rejected for e in rows)
            return sum(e.rejected for e in rows) / produced

        inside = [e for e in ENTRIES if e.machine in machines and start <= e.production_date <= end]
        outside = [e for e in ENTRIES if e.machine in machines and not start <= e.production_date <= end]
        self.assertGreater(rate(inside), 2 * rate(outside))

    def test_some_flagged_entries_wait_for_the_supervisor(self):
        waiting = [e for e in ENTRIES if e.flags and not e.reviewed_by]
        self.assertGreaterEqual(len(waiting), 2)
        self.assertTrue(all(e.production_date > END - timedelta(days=10) for e in waiting))

    def test_pre_diwali_has_no_idle_machines_for_lack_of_orders(self):
        # (waiting for parts from the previous operation is a flow stop, not a lack of orders)
        start, end = g.PRE_DIWALI
        idle = [
            e for e in ENTRIES
            if start <= e.production_date <= end
            and any(s.reason == "NO_LOAD" and not s.note.startswith("Waiting for parts") for s in e.stops)
        ]
        self.assertEqual(idle, [])

    def test_a_later_operation_never_machines_more_than_the_earlier_one_made(self):
        # Walk through the year in shift order; at every point, pieces put into OP-20 (good + rejected)
        # can not exceed good pieces that came out of OP-10 so far (same for OP-30 from OP-20).
        order = {"OP-10": 0, "OP-20": 1, "OP-30": 2}
        made = defaultdict(int)  # (job, operation) -> good pieces out so far
        used = defaultdict(int)  # (job, operation) -> pieces put into this operation so far
        for e in sorted(ENTRIES, key=lambda e: (e.production_date, e.shift != "DAY", order[e.operation])):
            if e.operation != "OP-10":
                prev = {"OP-20": "OP-10", "OP-30": "OP-20"}[e.operation]
                used[(e.job, e.operation)] += e.good + e.rejected
                self.assertLessEqual(used[(e.job, e.operation)], made[(e.job, prev)], e)
            # pieces over-counted by mistake (planted) were never really made
            made[(e.job, e.operation)] += e.good - e.over_counted

    def test_line_balancing_keeps_cnc_machines_busy(self):
        # OP-20 machines switch to OP-10 instead of waiting: under 3% of CNC time waits for parts
        cnc = [e for e in ENTRIES if e.machine.startswith("CNC")]
        waiting = sum(s.minutes for e in cnc for s in e.stops if s.note.startswith("Waiting for parts"))
        self.assertLess(waiting / sum(e.allocated_hours * 60 for e in cnc), 0.03)
        self.assertTrue(any(a.note == "Balancing OP-10 / OP-20" for a in ALLOCATIONS))


if __name__ == "__main__":
    unittest.main()
