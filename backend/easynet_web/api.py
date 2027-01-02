import asyncio
import json
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date, datetime
from ipaddress import AddressValueError, IPv4Address
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException

from easynet_web.collector import Collector
from easynet_web.config import get_settings
from easynet_web.database import Database
from easynet_web.easynet.client import EasyNetError
from easynet_web.easynet.settings import (
    EquipmentSettingsService,
    SettingsApplyError,
    SettingsError,
    SettingsValidationError,
)
from easynet_web.models import (
    AlarmResetRequest,
    AppConfig,
    CollectorHealth,
    CurrentState,
    DailyEnergy,
    DataFreshness,
    DataQuality,
    DemandHistoryPoint,
    EquipmentAlarmsResponse,
    EquipmentSettingsApplyRequest,
    EquipmentSettingsApplyResponse,
    EquipmentSettingsResponse,
    MonthlyEnergy,
    YearlyEnergy,
    YearlyEnergyMonth,
)


def _energy_performance(
    thermal_kwh: float, electric_kwh: float, auxiliary_kwh: float = 0
) -> tuple[float, float]:
    spf = round(thermal_kwh / electric_kwh, 1) if electric_kwh > 0 else 0.0
    total_input = electric_kwh + auxiliary_kwh
    spfg = (
        round((thermal_kwh + auxiliary_kwh) / total_input, 1) if total_input > 0 else 0.0
    )
    return spf, spfg


def _csv_temperature(values: list[int], index: int) -> float | None:
    value = values[index] / 10
    return None if value <= -999 else value


def _configured_hostname() -> str:
    return urlparse(settings.easynet_host).hostname or ""


def _easynet_url(host: str) -> str:
    """URL for a stored host; EASYNET_HOST keeps its own scheme and port."""
    if host in ("", _configured_hostname()):
        return settings.easynet_host
    return f"https://{host}"


def _is_private_ipv4(host: str) -> bool:
    try:
        return IPv4Address(host).is_private
    except AddressValueError:
        return False


settings = get_settings()
# Only this package follows LOG_LEVEL; at INFO httpx would log every EasyNet request.
logging.basicConfig(format="%(levelname)s %(name)s: %(message)s")
logging.getLogger("easynet_web").setLevel(
    logging.getLevelNamesMapping().get(settings.log_level.upper(), logging.INFO)
)
database = Database(settings.database_absolute_path)
collector = Collector(settings, database)
equipment_settings = EquipmentSettingsService(collector.client, database)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    database.initialize()
    database.ensure_app_config(settings.easynet_host)
    stored_config = database.get_app_config()
    if stored_config:
        await collector.client.set_host(_easynet_url(stored_config["easynet_ip"]))
    task = asyncio.create_task(collector.start())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        await collector.stop()


app = FastAPI(title="Easynet Web", version="0.1.0", lifespan=lifespan)


@app.get("/api/health", response_model=CollectorHealth)
def health() -> CollectorHealth:
    return collector.health


@app.get("/api/config", response_model=AppConfig)
def config() -> AppConfig:
    value = database.get_app_config()
    if value is None:
        raise HTTPException(status_code=503, detail="Configuration is unavailable")
    value["easynet_ip"] = value["easynet_ip"] or _configured_hostname()
    return AppConfig.model_validate(value)


@app.put("/api/config", response_model=AppConfig)
async def update_config(value: AppConfig) -> AppConfig:
    follows_environment = value.easynet_ip == _configured_hostname()
    if not follows_environment and not _is_private_ipv4(value.easynet_ip):
        raise HTTPException(
            status_code=422,
            detail="Easynet host must be a private IPv4 address or the EASYNET_HOST name",
        )
    database.save_app_config(
        language=value.language,
        temperature_unit=value.temperature_unit,
        easynet_ip="" if follows_environment else value.easynet_ip,
    )
    await collector.client.set_host(_easynet_url(value.easynet_ip))
    return value


@app.get("/api/equipment/settings", response_model=EquipmentSettingsResponse)
async def get_equipment_settings() -> EquipmentSettingsResponse:
    try:
        return EquipmentSettingsResponse.model_validate(await equipment_settings.read_settings())
    except (EasyNetError, SettingsError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"EasyNet settings read failed: {exc}") from exc


@app.post(
    "/api/equipment/settings/apply",
    response_model=EquipmentSettingsApplyResponse,
)
async def apply_equipment_settings(
    request: EquipmentSettingsApplyRequest,
) -> EquipmentSettingsApplyResponse:
    try:
        result = await equipment_settings.apply(
            request.changes,
            confirm=request.confirm,
        )
        return EquipmentSettingsApplyResponse.model_validate(result)
    except SettingsValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": "invalid_equipment_change", "message": str(exc)},
        ) from exc
    except SettingsApplyError as exc:
        raise HTTPException(status_code=502, detail=exc.detail()) from exc
    except (EasyNetError, SettingsError) as exc:
        detail = f"EasyNet settings apply failed: {exc}"
        raise HTTPException(status_code=502, detail=detail) from exc


@app.get("/api/equipment/alarms", response_model=EquipmentAlarmsResponse)
async def get_equipment_alarms() -> EquipmentAlarmsResponse:
    try:
        return EquipmentAlarmsResponse.model_validate(await equipment_settings.read_alarms())
    except (EasyNetError, SettingsError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"EasyNet alarm read failed: {exc}") from exc


@app.post("/api/equipment/alarms/reset", response_model=EquipmentAlarmsResponse)
async def reset_equipment_alarms(request: AlarmResetRequest) -> EquipmentAlarmsResponse:
    try:
        return EquipmentAlarmsResponse.model_validate(
            await equipment_settings.reset_alarms(confirm=request.confirm)
        )
    except SettingsValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": "invalid_alarm_reset", "message": str(exc)},
        ) from exc
    except SettingsApplyError as exc:
        raise HTTPException(status_code=502, detail=exc.detail()) from exc


@app.post("/api/equipment/clock/sync")
async def sync_equipment_clock(request: AlarmResetRequest) -> dict[str, bool]:
    try:
        await equipment_settings.sync_clock(confirm=request.confirm)
        return {"synchronized": True}
    except SettingsValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": "invalid_equipment_change", "message": str(exc)},
        ) from exc
    except SettingsApplyError as exc:
        raise HTTPException(status_code=502, detail=exc.detail()) from exc


@app.get("/api/state", response_model=CurrentState)
def state() -> CurrentState:
    device_id = database.get_first_device_id()
    value = database.get_current_state(device_id) if device_id is not None else None
    if value is None:
        raise HTTPException(status_code=503, detail="No current Easynet reading is available")
    if device_id is not None:
        offset = database.get_daily_energy_offset(device_id, date.today().isoformat())
        effective_today = round(value.energy.today_kwh + offset, 3)
        if offset > 0:
            value = value.model_copy(
                update={
                    "energy": value.energy.model_copy(
                        update={
                            "today_kwh": effective_today
                        }
                    )
                }
            )
        value = value.model_copy(
            update={
                "energy": value.energy.model_copy(
                    update={
                        "month_kwh": round(
                            value.energy.month_kwh + effective_today, 3
                        )
                    }
                )
            }
        )
    if (datetime.now() - value.observed_at).total_seconds() > settings.collect_interval_seconds * 3:
        value = value.model_copy(update={"freshness": DataFreshness.stale})
    return value


@app.get("/api/history/daily", response_model=list[dict[str, object]])
def history_daily(
    day: date,
) -> list[dict[str, object]]:
    device_id = database.get_first_device_id()
    if device_id is None:
        return []
    start = datetime.combine(day, datetime.min.time()).isoformat()
    end = datetime.combine(day, datetime.max.time()).isoformat()
    with database.connect() as connection:
        rows = connection.execute(
            """
            SELECT recorded_at, electric_power_kw, heating_power_kw, cooling_power_kw, raw_json
            FROM history_samples
            WHERE device_id = ? AND recorded_at >= ? AND recorded_at <= ?
            ORDER BY source_sequence, occurrence
            """,
            (device_id, start, end),
        ).fetchall()
    result = []
    for row in rows:
        values = json.loads(row["raw_json"])

        item = dict(row)
        item.pop("raw_json")
        item["dhw_temperature"] = _csv_temperature(values, 10)
        item["outdoor_temperature"] = _csv_temperature(values, 11)
        item["heating_buffer_temperature"] = _csv_temperature(values, 13)
        item["cooling_buffer_temperature"] = _csv_temperature(values, 14)
        item["heating_supply_temperature"] = _csv_temperature(values, 15)
        item["heating_return_temperature"] = _csv_temperature(values, 16)
        item["brine_supply_temperature"] = _csv_temperature(values, 17)
        item["brine_return_temperature"] = _csv_temperature(values, 18)
        item["group_temperatures"] = [
            _csv_temperature(values, index) for index in range(19, 24)
        ]
        result.append(item)
    return result


@app.get("/api/history/range", response_model=dict[str, object])
def history_range() -> dict[str, object]:
    device_id = database.get_first_device_id()
    if device_id is None:
        return {
            "daily_min": None,
            "daily_max": None,
            "demand_min": None,
            "demand_max": None,
            "months": [],
            "years": [],
        }
    with database.connect() as connection:
        daily = connection.execute(
            """
            SELECT min(recorded_at) AS minimum, max(recorded_at) AS maximum
            FROM history_samples
            WHERE device_id = ?
            """,
            (device_id,),
        ).fetchone()
        demand = connection.execute(
            """
            SELECT min(observed_at) AS minimum, max(observed_at) AS maximum
            FROM demand_history
            WHERE device_id = ?
            """,
            (device_id,),
        ).fetchone()
        months = connection.execute(
            """
            SELECT DISTINCT substr(day, 1, 7) AS month
            FROM daily_energy
            WHERE device_id = ?
            ORDER BY month
            """,
            (device_id,),
        ).fetchall()
        native_years = connection.execute(
            """
            SELECT DISTINCT year
            FROM native_monthly_energy
            WHERE device_id = ?
              AND (
                  dhw_kwh + heating_kwh + pool_kwh + cooling_kwh +
                  passive_cooling_kwh + electric_kwh
              ) > 0
            ORDER BY year
            """,
            (device_id,),
        ).fetchall()
    month_values = [row["month"] for row in months]
    years = {int(month[:4]) for month in month_values}
    years.update(int(row["year"]) for row in native_years)
    return {
        "daily_min": daily["minimum"][:10] if daily["minimum"] else None,
        "daily_max": daily["maximum"][:10] if daily["maximum"] else None,
        "demand_min": demand["minimum"][:10] if demand["minimum"] else None,
        "demand_max": demand["maximum"][:10] if demand["maximum"] else None,
        "months": month_values,
        "years": sorted(years),
    }


@app.get("/api/history/demands", response_model=list[DemandHistoryPoint])
def history_demands(day: date) -> list[DemandHistoryPoint]:
    device_id = database.get_first_device_id()
    if device_id is None:
        return []
    start = datetime.combine(day, datetime.min.time()).isoformat()
    end = datetime.combine(day, datetime.max.time()).isoformat()
    with database.connect() as connection:
        rows = connection.execute(
            """
            SELECT observed_at, electric_w,
                   dhw_demand, heating_demand, cooling_demand, pool_demand,
                   group_demands_json
            FROM demand_history
            WHERE device_id = ? AND observed_at >= ? AND observed_at <= ?
            ORDER BY observed_at
            """,
            (device_id, start, end),
        ).fetchall()
    return [
        DemandHistoryPoint(
            observed_at=row["observed_at"],
            electric_w=row["electric_w"],
            demands={
                "dhw": bool(row["dhw_demand"]),
                "heating": bool(row["heating_demand"]),
                "cooling": bool(row["cooling_demand"]),
                "pool": bool(row["pool_demand"]),
            },
            group_demands=json.loads(row["group_demands_json"]),
        )
        for row in rows
    ]


@app.get("/api/history/month", response_model=MonthlyEnergy)
def history_month(year: int, month: int) -> MonthlyEnergy:
    if not 1 <= month <= 12:
        raise HTTPException(status_code=422, detail="month must be between 1 and 12")
    device_id = database.get_first_device_id()
    days: list[DailyEnergy] = []
    native_row = None
    exact_rows = []
    if device_id is not None:
        with database.connect() as connection:
            rows = connection.execute(
                """
                SELECT * FROM daily_energy
                WHERE device_id = ? AND substr(day, 1, 7) = ?
                ORDER BY day
                """,
                (device_id, f"{year:04d}-{month:02d}"),
            ).fetchall()
            native_row = connection.execute(
                """
                SELECT *
                FROM native_monthly_energy
                WHERE device_id = ? AND year = ? AND month = ?
                """,
                (device_id, year, month),
            ).fetchone()
            exact_rows = connection.execute(
                """
                SELECT day, electric_kwh, dhw_kwh, heating_kwh,
                       pool_kwh, cooling_kwh
                FROM native_daily_energy
                WHERE device_id = ? AND substr(day, 1, 7) = ?
                  AND finalized = 1
                """,
                (device_id, f"{year:04d}-{month:02d}"),
            ).fetchall()
        days = [
            DailyEnergy(
                day=row["day"],
                electric_kwh=row["electric_kwh"],
                heating_kwh=row["heating_kwh"],
                cooling_kwh=row["cooling_kwh"],
                expected_samples=row["expected_samples"],
                received_samples=row["received_samples"],
                quality=row["quality"],
            )
            for row in rows
        ]
        if native_row is not None:
            today = date.today()
            current_day = (
                today.day if today.year == year and today.month == month else None
            )
            completed_days = [
                day
                for day in days
                if current_day is None or day.day.day < current_day
            ]
            exact_by_day = {row["day"]: row for row in exact_rows}
            for day in completed_days:
                exact = exact_by_day.get(day.day.isoformat())
                if exact is not None:
                    day.electric_kwh = float(exact["electric_kwh"])
                    day.heating_kwh = round(
                        float(exact["dhw_kwh"])
                        + float(exact["heating_kwh"])
                        + float(exact["pool_kwh"]),
                        3,
                    )
                    day.cooling_kwh = float(exact["cooling_kwh"])
                    day.quality = DataQuality.exact
            reconciled_days = [
                day
                for day in completed_days
                if day.day.isoformat() not in exact_by_day
            ]
            _reconcile_energy_values(
                reconciled_days,
                electric_target=round(
                    float(native_row["electric_kwh"])
                    - sum(
                        float(exact_by_day[day.day.isoformat()]["electric_kwh"])
                        for day in completed_days
                        if day.day.isoformat() in exact_by_day
                    ),
                    3,
                ),
                heating_target=round(
                    native_row["dhw_kwh"]
                    + native_row["heating_kwh"]
                    + native_row["pool_kwh"]
                    - sum(
                        float(exact_by_day[day.day.isoformat()]["dhw_kwh"])
                        + float(exact_by_day[day.day.isoformat()]["heating_kwh"])
                        + float(exact_by_day[day.day.isoformat()]["pool_kwh"])
                        for day in completed_days
                        if day.day.isoformat() in exact_by_day
                    ),
                    3,
                ),
                cooling_target=round(
                    native_row["cooling_kwh"]
                    + native_row["passive_cooling_kwh"]
                    - sum(
                        float(exact_by_day[day.day.isoformat()]["cooling_kwh"])
                        for day in completed_days
                        if day.day.isoformat() in exact_by_day
                    ),
                    3,
                ),
            )
            if current_day is not None:
                state = database.get_current_state(device_id)
                if state is not None:
                    offset = database.get_daily_energy_offset(
                        device_id, today.isoformat()
                    )
                    for day in days:
                        if day.day == today:
                            current_electric = round(
                                state.energy.today_kwh + offset, 3
                            )
                            day.electric_kwh = current_electric
                            day.heating_kwh = round(
                                state.energy.today_dhw_kwh
                                + state.energy.today_heating_kwh
                                + state.energy.today_pool_kwh,
                                3,
                            )
                            day.cooling_kwh = state.energy.today_cooling_kwh
    return MonthlyEnergy(year=year, month=month, days=days)


def _reconcile_energy_values(
    days: list[DailyEnergy],
    *,
    electric_target: float,
    heating_target: float,
    cooling_target: float,
) -> None:
    for attribute, target in (
        ("electric_kwh", electric_target),
        ("heating_kwh", heating_target),
        ("cooling_kwh", cooling_target),
    ):
        estimated = sum(getattr(day, attribute) for day in days)
        if estimated <= 0 or target <= 0:
            continue
        scale = target / estimated
        reconciled = 0.0
        for index, day in enumerate(days):
            value = (
                round(target - reconciled, 3)
                if index == len(days) - 1
                else round(getattr(day, attribute) * scale, 3)
            )
            setattr(day, attribute, value)
            reconciled = round(reconciled + value, 3)


@app.get("/api/history/year", response_model=YearlyEnergy)
def history_year(year: int) -> YearlyEnergy:
    if not 2000 <= year <= 2200:
        raise HTTPException(status_code=422, detail="year must be between 2000 and 2200")
    device_id = database.get_first_device_id()
    monthly_values = {
        month: {
            "electric_kwh": 0.0,
            "heating_kwh": 0.0,
            "cooling_kwh": 0.0,
            "complete_days": 0,
            "incomplete_days": 0,
        }
        for month in range(1, 13)
    }
    if device_id is not None:
        with database.connect() as connection:
            rows = connection.execute(
                """
                SELECT cast(substr(day, 6, 2) AS INTEGER) AS month,
                       coalesce(sum(electric_kwh), 0) AS electric_kwh,
                       coalesce(sum(heating_kwh), 0) AS heating_kwh,
                       coalesce(sum(cooling_kwh), 0) AS cooling_kwh,
                       sum(CASE WHEN quality = 'complete' THEN 1 ELSE 0 END) AS complete_days,
                       sum(CASE WHEN quality <> 'complete' THEN 1 ELSE 0 END) AS incomplete_days
                FROM daily_energy
                WHERE device_id = ? AND substr(day, 1, 4) = ?
                GROUP BY substr(day, 6, 2)
                ORDER BY month
                """,
                (device_id, f"{year:04d}"),
            ).fetchall()
            native_rows = connection.execute(
                """
                SELECT * FROM native_monthly_energy
                WHERE device_id = ? AND year = ?
                ORDER BY month
                """,
                (device_id, year),
            ).fetchall()
        for row in rows:
            monthly_values[int(row["month"])] = {
                "electric_kwh": round(row["electric_kwh"], 3),
                "heating_kwh": round(row["heating_kwh"], 3),
                "cooling_kwh": round(row["cooling_kwh"], 3),
                "complete_days": int(row["complete_days"]),
                "incomplete_days": int(row["incomplete_days"]),
            }
        for row in native_rows:
            native_total = (
                row["dhw_kwh"]
                + row["heating_kwh"]
                + row["pool_kwh"]
                + row["cooling_kwh"]
                + row["passive_cooling_kwh"]
                + row["electric_kwh"]
                + row["dhw_auxiliary_kwh"]
                + row["heating_auxiliary_kwh"]
                + row["pool_auxiliary_kwh"]
            )
            if native_total == 0 and monthly_values[int(row["month"])]["electric_kwh"] > 0:
                continue
            aggregate = monthly_values[int(row["month"])]
            aggregate.update(
                {
                    "electric_kwh": row["electric_kwh"],
                    "heating_kwh": row["heating_kwh"],
                    "cooling_kwh": row["cooling_kwh"],
                    "dhw_kwh": row["dhw_kwh"],
                    "pool_kwh": row["pool_kwh"],
                    "passive_cooling_kwh": row["passive_cooling_kwh"],
                    "electric_auxiliary_kwh": (
                        row["dhw_auxiliary_kwh"]
                        + row["heating_auxiliary_kwh"]
                        + row["pool_auxiliary_kwh"]
                    ),
                    "spf": row["spf"],
                    "spfg": row["spfg"],
                    "source": "easynet",
                }
            )
            if (
                year == date.today().year
                and int(row["month"]) == date.today().month
                and device_id is not None
            ):
                current_state = database.get_current_state(device_id)
                if current_state is not None:
                    offset = database.get_daily_energy_offset(
                        device_id, date.today().isoformat()
                    )
                    aggregate["electric_kwh"] = round(
                        aggregate["electric_kwh"]
                        + current_state.energy.today_kwh
                        + offset,
                        3,
                    )
                    aggregate["dhw_kwh"] = round(
                        aggregate["dhw_kwh"] + current_state.energy.today_dhw_kwh,
                        3,
                    )
                    aggregate["heating_kwh"] = round(
                        aggregate["heating_kwh"]
                        + current_state.energy.today_heating_kwh,
                        3,
                    )
                    aggregate["pool_kwh"] = round(
                        aggregate["pool_kwh"] + current_state.energy.today_pool_kwh,
                        3,
                    )
                    aggregate["cooling_kwh"] = round(
                        aggregate["cooling_kwh"]
                        + current_state.energy.today_cooling_kwh,
                        3,
                    )
                    aggregate.pop("spf", None)
                    aggregate.pop("spfg", None)
    for value in monthly_values.values():
        value.setdefault("dhw_kwh", 0.0)
        value.setdefault("pool_kwh", 0.0)
        value.setdefault("passive_cooling_kwh", 0.0)
        value.setdefault("electric_auxiliary_kwh", 0.0)
        thermal_kwh = (
            value.get("dhw_kwh", 0.0)
            + value["heating_kwh"]
            + value.get("pool_kwh", 0.0)
            + value["cooling_kwh"]
            + value.get("passive_cooling_kwh", 0.0)
        )
        electric_kwh = value["electric_kwh"]
        auxiliary_kwh = value.get("electric_auxiliary_kwh", 0.0)
        spf, spfg = _energy_performance(thermal_kwh, electric_kwh, auxiliary_kwh)
        value.setdefault("spf", spf)
        value.setdefault("spfg", spfg)
        value.setdefault("source", "samples")
    return YearlyEnergy(
        year=year,
        months=[
            YearlyEnergyMonth(month=month, **monthly_values[month])
            for month in range(1, 13)
        ],
    )

