import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from easynet_web.models import CurrentState, DemandHistoryPoint, EnergyReading

SCHEMA = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY,
    serial TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT 'ecoGEO',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS current_state (
    device_id INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    observed_at TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS demand_history (
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    observed_at TEXT NOT NULL,
    electric_w REAL NOT NULL,
    dhw_demand INTEGER NOT NULL CHECK (dhw_demand IN (0, 1)),
    heating_demand INTEGER NOT NULL CHECK (heating_demand IN (0, 1)),
    cooling_demand INTEGER NOT NULL CHECK (cooling_demand IN (0, 1)),
    pool_demand INTEGER NOT NULL CHECK (pool_demand IN (0, 1)),
    group_demands_json TEXT NOT NULL,
    PRIMARY KEY(device_id, observed_at)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS source_files (
    id INTEGER PRIMARY KEY,
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    day TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    row_count INTEGER NOT NULL,
    imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(device_id, path, day)
);

CREATE TABLE IF NOT EXISTS history_samples (
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    recorded_at TEXT NOT NULL,
    occurrence INTEGER NOT NULL DEFAULT 0,
    source_sequence INTEGER NOT NULL,
    electric_power_kw REAL,
    heating_power_kw REAL,
    cooling_power_kw REAL,
    raw_json TEXT NOT NULL,
    source_file TEXT NOT NULL,
    imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(device_id, recorded_at, occurrence)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS daily_energy (
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    electric_kwh REAL NOT NULL,
    heating_kwh REAL NOT NULL,
    cooling_kwh REAL NOT NULL,
    expected_samples INTEGER NOT NULL DEFAULT 288,
    received_samples INTEGER NOT NULL,
    quality TEXT NOT NULL,
    calculated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(device_id, day)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS daily_energy_offsets (
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    electric_kwh REAL NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(device_id, day)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS native_daily_energy (
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    electric_kwh REAL NOT NULL,
    dhw_kwh REAL NOT NULL,
    heating_kwh REAL NOT NULL,
    pool_kwh REAL NOT NULL,
    cooling_kwh REAL NOT NULL,
    finalized INTEGER NOT NULL DEFAULT 0 CHECK (finalized IN (0, 1)),
    PRIMARY KEY(device_id, day)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS native_monthly_energy (
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    year INTEGER NOT NULL,
    month INTEGER NOT NULL,
    dhw_kwh REAL NOT NULL,
    heating_kwh REAL NOT NULL,
    pool_kwh REAL NOT NULL,
    cooling_kwh REAL NOT NULL,
    passive_cooling_kwh REAL NOT NULL,
    electric_kwh REAL NOT NULL,
    dhw_auxiliary_kwh REAL NOT NULL,
    heating_auxiliary_kwh REAL NOT NULL,
    pool_auxiliary_kwh REAL NOT NULL,
    spf REAL NOT NULL,
    spfg REAL NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(device_id, year, month)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS app_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    language TEXT NOT NULL DEFAULT 'es',
    temperature_unit TEXT NOT NULL DEFAULT 'c',
    easynet_ip TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS equipment_changes (
    id INTEGER PRIMARY KEY,
    timestamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    change_count INTEGER NOT NULL,
    success INTEGER NOT NULL CHECK (success IN (0, 1)),
    error TEXT,
    snapshot_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS history_samples_recorded_at_idx
    ON history_samples(recorded_at);
CREATE INDEX IF NOT EXISTS demand_history_observed_at_idx
    ON demand_history(observed_at);
CREATE INDEX IF NOT EXISTS daily_energy_day_idx
    ON daily_energy(day);
"""


class Database:
    def __init__(self, path: Path) -> None:
        self.path = path

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        """A connection that commits on success, rolls back on error and is closed."""
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path, timeout=30)
        try:
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            connection.execute("PRAGMA busy_timeout = 30000")
            with connection:
                yield connection
        finally:
            connection.close()

    def initialize(self) -> None:
        with self.connect() as connection:
            connection.executescript(SCHEMA)

    def upsert_device(self, serial: str) -> int:
        with self.connect() as connection:
            connection.execute("INSERT OR IGNORE INTO devices(serial) VALUES (?)", (serial,))
            row = connection.execute(
                "SELECT id FROM devices WHERE serial = ?", (serial,)
            ).fetchone()
            if row is None:
                raise RuntimeError("Failed to create device")
            return int(row["id"])

    def save_current_state(self, device_id: int, state: CurrentState) -> None:
        with self.connect() as connection:
            previous = connection.execute(
                """
                SELECT observed_at, payload_json
                FROM current_state
                WHERE device_id = ?
                """,
                (device_id,),
            ).fetchone()
            if previous is not None:
                previous_state = CurrentState.model_validate(
                    json.loads(previous["payload_json"])
                )
                current_day = state.observed_at.date()
                previous_day = previous_state.observed_at.date()
                if current_day == previous_day:
                    offset_row = connection.execute(
                        """
                        SELECT electric_kwh
                        FROM daily_energy_offsets
                        WHERE device_id = ? AND day = ?
                        """,
                        (device_id, current_day.isoformat()),
                    ).fetchone()
                    existing_offset = (
                        float(offset_row["electric_kwh"]) if offset_row is not None else 0.0
                    )
                    previous_effective = (
                        previous_state.energy.today_kwh + existing_offset
                    )
                    if (
                        state.energy.today_kwh + 0.2
                        < previous_state.energy.today_kwh
                    ):
                        adjusted_offset = max(
                            0.0, previous_effective - state.energy.today_kwh
                        )
                        connection.execute(
                            """
                            INSERT INTO daily_energy_offsets(
                                device_id, day, electric_kwh
                            ) VALUES (?, ?, ?)
                            ON CONFLICT(device_id, day) DO UPDATE SET
                                electric_kwh=excluded.electric_kwh,
                                updated_at=CURRENT_TIMESTAMP
                            """,
                            (
                                device_id,
                                current_day.isoformat(),
                                round(adjusted_offset, 3),
                            ),
                        )
            connection.execute(
                """
                INSERT INTO current_state(device_id, observed_at, payload_json)
                VALUES (?, ?, ?)
                ON CONFLICT(device_id) DO UPDATE SET
                    observed_at=excluded.observed_at,
                    payload_json=excluded.payload_json,
                    updated_at=CURRENT_TIMESTAMP
                """,
                (device_id, state.observed_at.isoformat(), state.model_dump_json()),
            )
            offset_row = connection.execute(
                """
                SELECT electric_kwh
                FROM daily_energy_offsets
                WHERE device_id = ? AND day = ?
                """,
                (device_id, state.observed_at.date().isoformat()),
            ).fetchone()
            current_offset = (
                float(offset_row["electric_kwh"]) if offset_row is not None else 0.0
            )
            connection.execute(
                """
                INSERT INTO native_daily_energy(
                    device_id, day, observed_at, electric_kwh,
                    dhw_kwh, heating_kwh, pool_kwh, cooling_kwh
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(device_id, day) DO UPDATE SET
                    observed_at=excluded.observed_at,
                    electric_kwh=excluded.electric_kwh,
                    dhw_kwh=excluded.dhw_kwh,
                    heating_kwh=excluded.heating_kwh,
                    pool_kwh=excluded.pool_kwh,
                    cooling_kwh=excluded.cooling_kwh
                """,
                (
                    device_id,
                    state.observed_at.date().isoformat(),
                    state.observed_at.isoformat(),
                    round(state.energy.today_kwh + current_offset, 3),
                    state.energy.today_dhw_kwh,
                    state.energy.today_heating_kwh,
                    state.energy.today_pool_kwh,
                    state.energy.today_cooling_kwh,
                ),
            )
            connection.execute(
                """
                UPDATE native_daily_energy
                SET finalized=1
                WHERE device_id = ? AND day < ?
                """,
                (device_id, state.observed_at.date().isoformat()),
            )
            self._save_demand_snapshot(
                connection,
                device_id,
                DemandHistoryPoint(
                    observed_at=state.observed_at,
                    electric_w=state.power.electric_w,
                    demands=state.demands,
                    group_demands=state.group_demands,
                ),
            )

    def save_native_daily_snapshot(
        self,
        device_id: int,
        observed_at: datetime,
        energy: EnergyReading,
    ) -> None:
        with self.connect() as connection:
            day = observed_at.date().isoformat()
            offset_row = connection.execute(
                """
                SELECT electric_kwh
                FROM daily_energy_offsets
                WHERE device_id = ? AND day = ?
                """,
                (device_id, day),
            ).fetchone()
            offset = float(offset_row["electric_kwh"]) if offset_row is not None else 0.0
            connection.execute(
                """
                INSERT INTO native_daily_energy(
                    device_id, day, observed_at, electric_kwh,
                    dhw_kwh, heating_kwh, pool_kwh, cooling_kwh
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(device_id, day) DO UPDATE SET
                    observed_at=excluded.observed_at,
                    electric_kwh=excluded.electric_kwh,
                    dhw_kwh=excluded.dhw_kwh,
                    heating_kwh=excluded.heating_kwh,
                    pool_kwh=excluded.pool_kwh,
                    cooling_kwh=excluded.cooling_kwh
                """,
                (
                    device_id,
                    day,
                    observed_at.isoformat(),
                    round(energy.today_kwh + offset, 3),
                    energy.today_dhw_kwh,
                    energy.today_heating_kwh,
                    energy.today_pool_kwh,
                    energy.today_cooling_kwh,
                ),
            )
            connection.execute(
                """
                UPDATE native_daily_energy
                SET finalized=1
                WHERE device_id = ? AND day < ?
                """,
                (device_id, day),
            )

    def save_demand_snapshot(
        self,
        device_id: int,
        snapshot: DemandHistoryPoint,
    ) -> None:
        with self.connect() as connection:
            self._save_demand_snapshot(connection, device_id, snapshot)

    @staticmethod
    def _save_demand_snapshot(
        connection: sqlite3.Connection,
        device_id: int,
        snapshot: DemandHistoryPoint,
    ) -> None:
        connection.execute(
            """
                INSERT INTO demand_history(
                    device_id, observed_at, electric_w,
                    dhw_demand, heating_demand, cooling_demand, pool_demand,
                    group_demands_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(device_id, observed_at) DO UPDATE SET
                    electric_w=excluded.electric_w,
                    dhw_demand=excluded.dhw_demand,
                    heating_demand=excluded.heating_demand,
                    cooling_demand=excluded.cooling_demand,
                    pool_demand=excluded.pool_demand,
                    group_demands_json=excluded.group_demands_json
                """,
            (
                device_id,
                snapshot.observed_at.isoformat(),
                snapshot.electric_w,
                int(snapshot.demands["dhw"]),
                int(snapshot.demands["heating"]),
                int(snapshot.demands["cooling"]),
                int(snapshot.demands["pool"]),
                json.dumps(snapshot.group_demands, separators=(",", ":")),
            ),
        )

    def ensure_app_config(self, easynet_host: str) -> None:
        """Create the configuration row. An empty easynet_ip follows EASYNET_HOST."""
        from urllib.parse import urlparse

        hostname = urlparse(easynet_host).hostname
        if hostname is None:
            raise ValueError("Easynet host does not contain an IP")
        with self.connect() as connection:
            connection.execute(
                "INSERT OR IGNORE INTO app_config(id, easynet_ip) VALUES (1, '')"
            )
            # Earlier versions copied the EASYNET_HOST name here, which dropped its
            # scheme and port and ignored later changes to the variable.
            connection.execute(
                "UPDATE app_config SET easynet_ip = '' WHERE id = 1 AND lower(easynet_ip) = ?",
                (hostname,),
            )

    def get_app_config(self) -> dict[str, str] | None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT language, temperature_unit, easynet_ip FROM app_config WHERE id = 1"
            ).fetchone()
        return dict(row) if row else None

    def record_equipment_change(
        self,
        *,
        change_count: int,
        success: bool,
        error: str | None,
        snapshot: dict[str, object],
    ) -> None:
        with self.connect() as connection:
            connection.execute(
                """
                INSERT INTO equipment_changes(
                    change_count, success, error, snapshot_json
                ) VALUES (?, ?, ?, ?)
                """,
                (
                    change_count,
                    int(success),
                    error,
                    json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")),
                ),
            )

    def save_app_config(
        self, *, language: str, temperature_unit: str, easynet_ip: str
    ) -> None:
        with self.connect() as connection:
            connection.execute(
                """
                UPDATE app_config
                SET language = ?, temperature_unit = ?, easynet_ip = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = 1
                """,
                (language, temperature_unit, easynet_ip),
            )

    def get_current_state(self, device_id: int) -> CurrentState | None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT payload_json FROM current_state WHERE device_id = ?", (device_id,)
            ).fetchone()
        return CurrentState.model_validate(json.loads(row["payload_json"])) if row else None

    def get_daily_energy_offset(self, device_id: int, day: str) -> float:
        with self.connect() as connection:
            row = connection.execute(
                """
                SELECT electric_kwh
                FROM daily_energy_offsets
                WHERE device_id = ? AND day = ?
                """,
                (device_id, day),
            ).fetchone()
        return float(row["electric_kwh"]) if row else 0.0

    def get_first_device_id(self) -> int | None:
        with self.connect() as connection:
            row = connection.execute("SELECT id FROM devices ORDER BY id LIMIT 1").fetchone()
        return int(row["id"]) if row else None

    def has_final_history_day(self, device_id: int, day: str) -> bool:
        """Whether the closed day's backup file was imported and then aggregated.

        Imports of the current day's file are partial and do not count.
        """
        with self.connect() as connection:
            row = connection.execute(
                """
                SELECT 1 FROM source_files AS source
                JOIN daily_energy AS energy
                    ON energy.device_id = source.device_id AND energy.day = source.day
                WHERE source.device_id = ? AND source.day = ?
                    AND source.path LIKE '/historic/backup/%'
                    AND energy.calculated_at >= source.imported_at
                LIMIT 1
                """,
                (device_id, day),
            ).fetchone()
        return row is not None

    def save_native_monthly_energy(
        self, device_id: int, rows: list[dict[str, float | int]]
    ) -> None:
        with self.connect() as connection:
            connection.executemany(
                """
                INSERT INTO native_monthly_energy(
                    device_id, year, month, dhw_kwh, heating_kwh, pool_kwh,
                    cooling_kwh, passive_cooling_kwh, electric_kwh,
                    dhw_auxiliary_kwh, heating_auxiliary_kwh,
                    pool_auxiliary_kwh, spf, spfg
                ) VALUES (
                    :device_id, :year, :month, :dhw_kwh, :heating_kwh, :pool_kwh,
                    :cooling_kwh, :passive_cooling_kwh, :electric_kwh,
                    :dhw_auxiliary_kwh, :heating_auxiliary_kwh,
                    :pool_auxiliary_kwh, :spf, :spfg
                )
                ON CONFLICT(device_id, year, month) DO UPDATE SET
                    dhw_kwh=excluded.dhw_kwh,
                    heating_kwh=excluded.heating_kwh,
                    pool_kwh=excluded.pool_kwh,
                    cooling_kwh=excluded.cooling_kwh,
                    passive_cooling_kwh=excluded.passive_cooling_kwh,
                    electric_kwh=excluded.electric_kwh,
                    dhw_auxiliary_kwh=excluded.dhw_auxiliary_kwh,
                    heating_auxiliary_kwh=excluded.heating_auxiliary_kwh,
                    pool_auxiliary_kwh=excluded.pool_auxiliary_kwh,
                    spf=excluded.spf,
                    spfg=excluded.spfg,
                    updated_at=CURRENT_TIMESTAMP
                """,
                ({"device_id": device_id, **row} for row in rows),
            )

