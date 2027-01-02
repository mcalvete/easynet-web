import json
import sqlite3
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest
from easynet_web import api
from easynet_web.api import _energy_performance, _reconcile_energy_values
from easynet_web.collector import Collector
from easynet_web.config import Settings
from easynet_web.database import Database
from easynet_web.easynet.client import EasyNetError
from easynet_web.easynet.decoder import BLOCK_DEMANDS, BLOCK_ENERGY_TODAY
from easynet_web.history.aggregate import calculate_daily_energy
from easynet_web.history.importer import import_history_file
from easynet_web.models import (
    Alarm,
    AppConfig,
    CurrentState,
    DailyEnergy,
    DataFreshness,
    EnergyReading,
    PowerReading,
)
from fastapi import HTTPException


def test_history_import_is_idempotent_and_calculates_daily_quality(tmp_path: Path) -> None:
    fixture = Path(__file__).parents[2] / "fixtures/history/sample_day.csv"
    raw = fixture.read_text()
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    device_id = database.upsert_device("SANITIZED")

    assert import_history_file(
        database,
        device_id=device_id,
        day=date(2026, 11, 18),
        source_path="/historic/backup/2026-11-18_sanitized.csv",
        raw=raw,
    ) == 3
    assert import_history_file(
        database,
        device_id=device_id,
        day=date(2026, 11, 18),
        source_path="/historic/backup/2026-11-18_sanitized.csv",
        raw=raw,
    ) == 0

    calculate_daily_energy(database, device_id, date(2026, 11, 18))

    with database.connect() as connection:
        daily = connection.execute(
            "SELECT * FROM daily_energy WHERE device_id = ? AND day = ?",
            (device_id, "2026-11-18"),
        ).fetchone()
        sample_count = connection.execute(
            "SELECT count(*) AS count FROM history_samples WHERE device_id = ?", (device_id,)
        ).fetchone()

    assert daily is not None
    assert daily["received_samples"] == 3
    assert daily["quality"] == "incomplete"
    expected_kwh = ((0.8 + 1.2) / 2 + (1.2 + 0) / 2) / 12
    assert daily["electric_kwh"] == round(expected_kwh, 3)
    assert sample_count is not None
    assert sample_count["count"] == 3


def test_current_state_snapshot_stores_demand_history(tmp_path: Path) -> None:
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    device_id = database.upsert_device("SANITIZED")
    state = CurrentState(
        observed_at=datetime(2026, 12, 14, 12, 30),
        powered=True,
        emergency=False,
        program=0,
        dhw_enabled=True,
        heating_enabled=True,
        production={},
        demands={"dhw": True, "heating": False, "cooling": False, "pool": False},
        group_demands=[1, 2, 0, 0, 0],
        temperatures={},
        pressures={},
        group_setpoints=[],
        power=PowerReading(electric_w=850, heating_w=4200, cooling_w=0, cop=4.9),
        energy=EnergyReading(today_kwh=8.5, month_kwh=170),
        alarm=Alarm(),
        freshness=DataFreshness.live,
    )

    database.save_current_state(device_id, state)

    with database.connect() as connection:
        row = connection.execute(
            "SELECT * FROM demand_history WHERE device_id = ?", (device_id,)
        ).fetchone()

    assert row is not None
    assert row["electric_w"] == 850
    assert row["dhw_demand"] == 1
    assert row["heating_demand"] == 0
    assert json.loads(row["group_demands_json"]) == [1, 2, 0, 0, 0]


def test_daily_energy_offset_tracks_native_counter_reset(tmp_path: Path) -> None:
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    device_id = database.upsert_device("SANITIZED")
    before = CurrentState(
        observed_at=datetime(2026, 12, 31, 17, 24),
        powered=True,
        emergency=False,
        program=0,
        dhw_enabled=True,
        heating_enabled=True,
        production={},
        demands={"dhw": False, "heating": True, "cooling": False, "pool": False},
        group_demands=[1, 0, 0, 0, 0],
        temperatures={},
        pressures={},
        group_setpoints=[],
        power=PowerReading(electric_w=1000, heating_w=6000, cooling_w=0, cop=6),
        energy=EnergyReading(today_kwh=9.7, month_kwh=366.1),
        alarm=Alarm(),
        freshness=DataFreshness.live,
    )
    after = before.model_copy(
        update={
            "observed_at": datetime(2026, 12, 31, 18, 14),
            "power": PowerReading(electric_w=1000, heating_w=6000, cooling_w=0, cop=6),
            "energy": EnergyReading(today_kwh=1.1, month_kwh=366.1),
        }
    )

    database.save_current_state(device_id, before)
    database.save_current_state(device_id, after)

    assert database.get_daily_energy_offset(device_id, "2026-12-31") == 8.6


def test_daily_values_reconcile_to_native_month_total() -> None:
    days = [
        DailyEnergy(
            day="2027-01-01",
            electric_kwh=15.254,
            heating_kwh=100.742,
            cooling_kwh=0,
            expected_samples=288,
            received_samples=288,
            quality="estimated",
        ),
        DailyEnergy(
            day="2027-01-02",
            electric_kwh=9.6,
            heating_kwh=61.088,
            cooling_kwh=0,
            expected_samples=288,
            received_samples=191,
            quality="estimated",
        ),
    ]

    _reconcile_energy_values(
        days,
        electric_target=15.5,
        heating_target=101.7,
        cooling_target=0,
    )

    assert round(sum(day.electric_kwh for day in days), 3) == 15.5
    assert round(sum(day.heating_kwh for day in days), 3) == 101.7


def test_native_daily_snapshot_finalizes_previous_day(tmp_path: Path) -> None:
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    device_id = database.upsert_device("SANITIZED")
    database.save_native_daily_snapshot(
        device_id,
        datetime(2027, 1, 2, 23, 59, 50),
        EnergyReading(
            today_kwh=14.8,
            month_kwh=0,
            today_dhw_kwh=2.1,
            today_heating_kwh=75.4,
            today_pool_kwh=0,
            today_cooling_kwh=0,
        ),
    )
    database.save_native_daily_snapshot(
        device_id,
        datetime(2027, 1, 3, 0, 0, 10),
        EnergyReading(
            today_kwh=0,
            month_kwh=0,
            today_dhw_kwh=0,
            today_heating_kwh=0,
            today_pool_kwh=0,
            today_cooling_kwh=0,
        ),
    )

    with database.connect() as connection:
        exact = connection.execute(
            "SELECT * FROM native_daily_energy WHERE day = ?",
            ("2027-01-02",),
        ).fetchone()

    assert exact is not None
    assert exact["finalized"] == 1
    assert exact["electric_kwh"] == 14.8


@pytest.mark.asyncio
async def test_collector_keeps_demands_when_energy_read_fails(tmp_path: Path) -> None:
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    collector = Collector(Settings(database_path=tmp_path / "easynet.db"), database)
    collector.serial = "SANITIZED"
    collector.device_id = database.upsert_device(collector.serial)
    demands = ["0000"] * 32
    demands[0:12] = [
        "000A",
        "0028",
        "001E",
        "000A",
        "0000",
        "0000",
        "0001",
        "0001",
        "0000",
        "0000",
        "0000",
        "0001",
    ]

    class Client:
        async def read_block(self, operation: int) -> list[str]:
            if operation == BLOCK_DEMANDS:
                return demands
            if operation == BLOCK_ENERGY_TODAY:
                raise EasyNetError("energy unavailable")
            return ["0000"] * 40

        async def read_registers(self, _address: int, _count: int) -> dict[int, str]:
            return {6100: "0001", 6101: "0000"}

        async def read_coils(self, address: int, _count: int) -> dict[int, str]:
            return {address: "0001"}

    collector.client = Client()  # type: ignore[assignment]

    await collector._state_once()

    with database.connect() as connection:
        demand_count = connection.execute("SELECT COUNT(*) AS count FROM demand_history").fetchone()
        state_count = connection.execute("SELECT COUNT(*) AS count FROM current_state").fetchone()

    assert demand_count is not None
    assert state_count is not None
    assert demand_count["count"] == 1
    assert state_count["count"] == 0
    assert collector.health.status == "degraded"


def test_daily_energy_can_be_grouped_by_month(tmp_path: Path) -> None:
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    device_id = database.upsert_device("SANITIZED")
    with database.connect() as connection:
        connection.executemany(
            """
            INSERT INTO daily_energy(
                device_id, day, electric_kwh, heating_kwh, cooling_kwh,
                expected_samples, received_samples, quality
            ) VALUES (?, ?, ?, ?, ?, 288, ?, ?)
            """,
            [
                (device_id, "2026-01-01", 1, 2, 0, 288, "complete"),
                (device_id, "2026-01-02", 2, 4, 1, 280, "incomplete"),
                (device_id, "2026-02-01", 3, 6, 0, 288, "complete"),
            ],
        )
        values = connection.execute(
            """
            SELECT cast(substr(day, 6, 2) AS INTEGER) AS month,
                   sum(electric_kwh) AS electric,
                   sum(heating_kwh) AS heating,
                   sum(cooling_kwh) AS cooling
            FROM daily_energy
            WHERE device_id = ? AND substr(day, 1, 4) = ?
            GROUP BY substr(day, 6, 2)
            ORDER BY month
            """,
            (device_id, "2026"),
        ).fetchall()

    assert [(row["month"], row["electric"], row["heating"], row["cooling"]) for row in values] == [
        (1, 3, 6, 1),
        (2, 3, 6, 0),
    ]


def test_native_monthly_energy_replaces_aggregates(tmp_path: Path) -> None:
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    device_id = database.upsert_device("SANITIZED")
    database.save_native_monthly_energy(
        device_id,
        [
            {
                "year": 2026,
                "month": 10,
                "dhw_kwh": 10.0,
                "heating_kwh": 20.0,
                "pool_kwh": 0.0,
                "cooling_kwh": 0.0,
                "passive_cooling_kwh": 0.0,
                "electric_kwh": 8.0,
                "dhw_auxiliary_kwh": 1.0,
                "heating_auxiliary_kwh": 2.0,
                "pool_auxiliary_kwh": 0.0,
                "spf": 3.8,
                "spfg": 4.0,
            }
        ],
    )
    with database.connect() as connection:
        row = connection.execute(
            """
            SELECT * FROM native_monthly_energy
            WHERE device_id = ? AND year = 2026 AND month = 10
            """,
            (device_id,),
        ).fetchone()
    assert row is not None
    assert row["dhw_kwh"] == 10.0
    assert row["electric_kwh"] == 8.0


def test_sample_month_uses_energy_weighted_spf() -> None:
    spf, spfg = _energy_performance(620.0, 120.0, 10.0)

    assert spf == 5.2
    assert spfg == 4.8


def test_timestamp_jitter_does_not_make_day_incomplete(tmp_path: Path) -> None:
    header = ";".join(f"G{index}" for index in range(32)) + ";\n"
    rows = []
    start = date(2020, 1, 1)
    for sequence in range(288):
        timestamp = datetime.combine(start, datetime.min.time()) + timedelta(minutes=5 * sequence)
        if sequence % 2:
            timestamp += timedelta(seconds=20)
        row = ["SERIAL", timestamp.strftime("%Y/%m/%d %H:%M:%S")] + ["0"] * 30
        rows.append(";".join(row) + ";")
    raw = header + "\n".join(rows) + "\n"
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    device_id = database.upsert_device("SANITIZED")
    import_history_file(
        database,
        device_id=device_id,
        day=date(2020, 1, 1),
        source_path="/historic/jitter.csv",
        raw=raw,
    )
    calculate_daily_energy(database, device_id, date(2020, 1, 1))
    with database.connect() as connection:
        row = connection.execute(
            "SELECT quality FROM daily_energy WHERE device_id = ? AND day = ?",
            (device_id, "2020-01-01"),
        ).fetchone()
    assert row is not None
    assert row["quality"] == "complete"


@pytest.mark.asyncio
async def test_configured_host_name_keeps_the_environment_url(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = Settings(
        easynet_host="http://easynet.local:8081", database_path=tmp_path / "easynet.db"
    )
    database = Database(settings.database_path)
    collector = Collector(settings, database)
    monkeypatch.setattr(api, "settings", settings)
    monkeypatch.setattr(api, "database", database)
    monkeypatch.setattr(api, "collector", collector)
    database.initialize()
    database.ensure_app_config(settings.easynet_host)
    # Row seeded by earlier versions.
    database.save_app_config(language="es", temperature_unit="c", easynet_ip="easynet.local")
    database.ensure_app_config(settings.easynet_host)

    assert database.get_app_config()["easynet_ip"] == ""
    assert api.config().easynet_ip == "easynet.local"

    await api.update_config(AppConfig(language="en", easynet_ip="192.168.1.20"))
    assert api.config().easynet_ip == "192.168.1.20"
    assert collector.client.host == "https://192.168.1.20"

    await api.update_config(AppConfig(language="en", easynet_ip="EasyNet.local"))
    assert database.get_app_config()["easynet_ip"] == ""
    assert collector.client.host == "http://easynet.local:8081"

    for host in ("8.8.8.8", "other.local", "192.168.1.999"):
        with pytest.raises(HTTPException):
            await api.update_config(AppConfig(easynet_ip=host))
    await collector.stop()


@pytest.mark.asyncio
async def test_collector_survives_unexpected_errors(tmp_path: Path) -> None:
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    collector = Collector(Settings(database_path=tmp_path / "easynet.db"), database)
    collector.serial = "SANITIZED"
    collector.device_id = database.upsert_device(collector.serial)

    class Client:
        async def read_block(self, _operation: int) -> list[str]:
            raise sqlite3.OperationalError("database is locked")

        async def fetch_history(self, _path: str) -> str:
            raise sqlite3.OperationalError("database is locked")

    collector.client = Client()  # type: ignore[assignment]

    await collector._state_once()
    await collector._history_once()

    assert collector.health.status == "degraded"
    assert collector.health.last_error == "database is locked"


def _history_csv(day: date, samples: int) -> str:
    rows = [";".join(f"G{index}" for index in range(32))]
    for sequence in range(samples):
        timestamp = datetime.combine(day, datetime.min.time()) + timedelta(minutes=5 * sequence)
        rows.append(";".join(["SERIAL", f"{timestamp:%Y/%m/%d %H:%M:%S}"] + ["10"] * 30))
    return "\n".join(rows)


@pytest.mark.asyncio
async def test_backfill_completes_a_partially_imported_day(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("easynet_web.collector.asyncio.sleep", AsyncMock())
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    collector = Collector(Settings(database_path=tmp_path / "easynet.db"), database)
    collector.serial = "SANITIZED"
    collector.device_id = database.upsert_device(collector.serial)
    day = date.today() - timedelta(days=3)
    import_history_file(
        database,
        device_id=collector.device_id,
        day=day,
        source_path=f"/historic/{day}_SANITIZED_1_historico.csv",
        raw=_history_csv(day, 100),
    )
    calculate_daily_energy(database, collector.device_id, day)
    requested: list[str] = []

    class Client:
        async def fetch_history(self, path: str) -> str:
            requested.append(path)
            if str(day) in path:
                return _history_csv(day, 288)
            raise EasyNetError("Easynet history file not found")

    collector.client = Client()  # type: ignore[assignment]

    assert await collector._backfill_history()
    with database.connect() as connection:
        row = connection.execute("SELECT * FROM daily_energy").fetchone()
    assert (row["received_samples"], row["quality"]) == (288, "complete")

    requested.clear()
    assert await collector._backfill_history()
    assert not any(str(day) in path for path in requested)


@pytest.mark.asyncio
async def test_backfill_stops_when_easynet_is_unreachable(tmp_path: Path) -> None:
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    collector = Collector(Settings(database_path=tmp_path / "easynet.db"), database)
    collector.serial = "SANITIZED"
    collector.device_id = database.upsert_device(collector.serial)
    requested: list[str] = []

    class Client:
        async def fetch_history(self, path: str) -> str:
            requested.append(path)
            raise EasyNetError("Easynet history connection failed") from httpx.ConnectError("x")

    collector.client = Client()  # type: ignore[assignment]

    assert not await collector._backfill_history()
    assert len(requested) == 1


@pytest.mark.parametrize(
    ("day", "times", "expected"),
    [
        # 02:00-03:00 does not exist.
        (date(2026, 3, 29), [*range(0, 120, 5), *range(180, 1440, 5)], 276),
        # Repeated hour, stamped as EasyNet does: 03:00 is written before going back.
        (date(2026, 10, 25), [*range(0, 185, 5), *range(125, 1440, 5)], 300),
    ],
)
def test_daylight_saving_days_are_complete(
    tmp_path: Path, day: date, times: list[int], expected: int
) -> None:
    rows = [";".join(f"G{index}" for index in range(32))]
    for minute in times:
        clock = f"{day:%Y/%m/%d} {minute // 60:02d}:{minute % 60:02d}:00"
        rows.append(";".join(["SERIAL", clock] + ["10"] * 30))
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    device_id = database.upsert_device("SANITIZED")
    import_history_file(
        database, device_id=device_id, day=day, source_path="/historic/x.csv", raw="\n".join(rows)
    )

    calculate_daily_energy(database, device_id, day, "Europe/Madrid")

    with database.connect() as connection:
        row = connection.execute("SELECT * FROM daily_energy").fetchone()
    assert (row["expected_samples"], row["received_samples"], row["quality"]) == (
        expected,
        expected,
        "complete",
    )
    # One kW during every five-minute interval of the day.
    assert row["electric_kwh"] == round((expected - 1) / 12, 3)


def test_app_config_is_persisted(tmp_path: Path) -> None:
    database = Database(tmp_path / "easynet.db")
    database.initialize()
    database.ensure_app_config("https://192.0.2.10")
    database.save_app_config(
        language="en", temperature_unit="f", easynet_ip="192.0.2.11"
    )
    database.ensure_app_config("https://192.0.2.10")
    value = AppConfig.model_validate(database.get_app_config())

    assert value.language == "en"
    assert value.temperature_unit == "f"
    assert value.easynet_ip == "192.0.2.11"

