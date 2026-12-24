from datetime import date, datetime, timezone
import importlib.util
from pathlib import Path
import unittest
from zoneinfo import ZoneInfo

SOURCE = Path(__file__).resolve().parents[1] / "custom_components/tohyee/convert.py"
spec = importlib.util.spec_from_file_location("tohyee_convert", SOURCE)
convert = importlib.util.module_from_spec(spec)
spec.loader.exec_module(convert)
NZ = ZoneInfo("Pacific/Auckland")


def tohyee(**changes):
    return {"id": "7", "version": 3, "date": "2027-01-05", "endDate": "2027-01-05", "startTime": None, "endTime": None, "repeat": None, "repeatUntil": None, **changes}


class ConvertTests(unittest.TestCase):
    def test_whole_days_end_the_day_after(self):
        self.assertEqual(convert.to_times(tohyee(endDate="2027-01-08"), NZ), (date(2027, 1, 5), date(2027, 1, 9)))
        fields = convert.from_home_assistant({"summary": "Camping", "dtstart": date(2027, 1, 5), "dtend": date(2027, 1, 9)}, NZ)
        self.assertEqual([fields[k] for k in ("date", "endDate", "startTime", "endTime")], ["2027-01-05", "2027-01-08", "", ""])

    def test_times_are_new_zealands_whatever_they_arrive_as(self):
        start = datetime(2027, 1, 4, 20, 30, tzinfo=timezone.utc)
        fields = convert.from_home_assistant({"summary": "Swim", "dtstart": start, "dtend": start.replace(hour=21), "location": "Moana Pool"}, NZ)
        self.assertEqual([fields[k] for k in ("date", "startTime", "endTime", "notes")], ["2027-01-05", "09:30", "10:30", "Where: Moana Pool"])

    def test_ending_at_midnight_stays_on_its_day(self):
        fields = convert.from_home_assistant({"summary": "Party", "dtstart": datetime(2026, 12, 31, 20, tzinfo=NZ), "dtend": datetime(2027, 1, 1, tzinfo=NZ)}, NZ)
        self.assertEqual([fields["endDate"], fields["endTime"]], ["2026-12-31", "23:59"])

    def test_a_start_with_no_end_gets_an_hour(self):
        start, end = convert.to_times(tohyee(startTime="23:30"), NZ)
        self.assertEqual((end - start).total_seconds(), 3600)

    def test_repeats_go_both_ways(self):
        for repeat in convert.RULES:
            rule = convert.to_rrule(tohyee(repeat=repeat, repeatUntil="2027-06-01"))
            self.assertEqual(convert.from_rrule(rule, date(2027, 1, 5)), {"repeat": repeat, "repeatUntil": "2027-06-01"})
        self.assertEqual(convert.from_rrule("FREQ=WEEKLY;BYDAY=TU", date(2027, 1, 5))["repeat"], "weekly")

    def test_repeats_tohyee_lacks_are_refused_not_changed(self):
        for rule in ("FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO,TU", "FREQ=WEEKLY;INTERVAL=3", "FREQ=WEEKLY;COUNT=5", "FREQ=MONTHLY;BYDAY=1TU"):
            with self.subTest(rule=rule), self.assertRaises(convert.NotSupported):
                convert.from_rrule(rule, date(2027, 1, 5))

    def test_the_key_only_goes_over_https_or_to_this_computer(self):
        self.assertEqual(convert.clean_address("https://t.example.ts.net/operations"), "https://t.example.ts.net")
        self.assertEqual(convert.clean_address("http://host.docker.internal:3000"), "http://host.docker.internal:3000")
        for bad in ("http://192.168.1.9:3000", "ftp://x", "tohyee", "https://me:pass@t.example"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                convert.clean_address(bad)

    def test_the_version_seen_travels_with_the_event(self):
        self.assertEqual(convert.split_uid(convert.event_uid(tohyee())), ("7", 3))
        with self.assertRaises(convert.NotSupported):
            convert.split_uid("something-else")
