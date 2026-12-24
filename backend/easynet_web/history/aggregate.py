from datetime import UTC, date, datetime, timedelta
from itertools import pairwise
from statistics import fmean
from zoneinfo import ZoneInfo

from easynet_web.database import Database
from easynet_web.models import DataQuality


def calculate_daily_energy(
    database: Database,
    device_id: int,
    day: date,
    timezone_name: str = "Europe/Madrid",
) -> None:
    start = datetime.combine(day, datetime.min.time())
    end = start + timedelta(days=1)
    with database.connect() as connection:
        rows = connection.execute(
            """
            SELECT recorded_at, source_sequence,
                   electric_power_kw, heating_power_kw, cooling_power_kw
            FROM history_samples
            WHERE device_id = ? AND recorded_at >= ? AND recorded_at < ?
            ORDER BY source_sequence, occurrence
            """,
            (device_id, start.isoformat(), end.isoformat()),
        ).fetchall()

    if not rows:
        return

    points = [
        (
            datetime.fromisoformat(row["recorded_at"]),
            row["electric_power_kw"],
            row["heating_power_kw"],
            row["cooling_power_kw"],
        )
        for row in rows
    ]
    totals = [0.0, 0.0, 0.0]
    timezone = ZoneInfo(timezone_name)
    day_start = datetime.combine(day, datetime.min.time(), tzinfo=timezone)
    next_day = datetime.combine(day + timedelta(days=1), datetime.min.time(), tzinfo=timezone)
    # Subtracting two datetimes of one zone ignores DST, so compare them in UTC.
    day_seconds = (next_day.astimezone(UTC) - day_start.astimezone(UTC)).total_seconds()
    expected = round(day_seconds / 300)
    clock_shift = day_seconds - 86400
    missing_intervals = 0
    for previous, current in pairwise(points):
        seconds = (current[0] - previous[0]).total_seconds()
        # Samples carry local time: remove the clock change from the interval that spans it.
        if clock_shift and previous[0].hour < 4:
            seconds = min(seconds, seconds + clock_shift, key=lambda value: abs(value - 300))
        if seconds <= 0:
            continue
        if seconds > 7 * 60:
            missing_intervals += max(0, round(seconds / 300) - 1)
            continue
        for index in range(3):
            left, right = previous[index + 1], current[index + 1]
            if left is not None and right is not None:
                totals[index] += fmean((left, right)) * seconds / 3600
    received = len(points)
    if day != date.today():
        start_gap = max(0, round((points[0][0] - start).total_seconds() / 300))
        end_gap = max(0, round((end - points[-1][0]).total_seconds() / 300) - 1)
        missing_intervals += start_gap + end_gap
    if day == date.today():
        quality = DataQuality.estimated
    elif missing_intervals == 0:
        quality = DataQuality.complete
    elif missing_intervals <= 2:
        quality = DataQuality.estimated
    else:
        quality = DataQuality.incomplete
    with database.connect() as connection:
        connection.execute(
            """
            INSERT INTO daily_energy(
                device_id, day, electric_kwh, heating_kwh, cooling_kwh,
                expected_samples, received_samples, quality
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(device_id, day) DO UPDATE SET
                electric_kwh=excluded.electric_kwh,
                heating_kwh=excluded.heating_kwh,
                cooling_kwh=excluded.cooling_kwh,
                expected_samples=excluded.expected_samples,
                received_samples=excluded.received_samples,
                quality=excluded.quality,
                calculated_at=CURRENT_TIMESTAMP
            """,
            (
                device_id,
                day.isoformat(),
                round(totals[0], 3),
                round(totals[1], 3),
                round(totals[2], 3),
                expected,
                received,
                quality.value,
            ),
        )

