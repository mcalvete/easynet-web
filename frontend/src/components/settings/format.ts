import type { EquipmentSettings } from '../../api';
import { Language, translate } from '../../i18n';

export type Value = boolean | number;

export const weekdayKeys = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

export function parseNumericInput(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) {
    return null;
  }
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export function field(settings: EquipmentSettings, key: string): Value {
  const path = key.split('.');
  let value: unknown = settings;
  path.forEach((part) => {
    if (Array.isArray(value)) {
      const arrayIndex =
        key.includes('.group_offsets.') ? Number(part) - 1 : Number(part);
      value = value[arrayIndex];
    } else {
      value = (value as Record<string, unknown>)[part];
    }
  });
  return value as Value;
}

export function formatChange(key: string, value: Value, language: Language): string {
  if (key === 'system.mode') {
    return [translate(language, 'off'), translate(language, 'on'), translate(language, 'emergency')][
      Number(value)
    ] ?? String(value);
  }
  if (key === 'system.program') {
    return [
      translate(language, 'winter'),
      translate(language, 'summer'),
      translate(language, 'auto'),
      translate(language, 'combined'),
      translate(language, 'remote'),
    ][Number(value)] ?? String(value);
  }
  if (key.includes('.group_offsets.')) {
    const number = Number(value);
    return `${translate(language, 'level')} ${number > 0 ? '+' : ''}${number}`;
  }
  if (typeof value === 'boolean') {
    return value ? translate(language, 'enabled') : translate(language, 'disabled');
  }
  if (key.endsWith('_c') || key.includes('setpoint')) {
    return `${value.toFixed(1)} °C`;
  }
  return String(value);
}

export function changeLabel(key: string, language: Language): string {
  const t = (name: string) => translate(language, name);
  const labels: Record<string, string> = {
    'system.mode': t('powered'),
    'system.program': t('programMode'),
    'heating.enabled': `${t('heating')} · ${t('enabled')}`,
    'heating.cutoff_c': `${t('heating')} · ${t('heatingCutoff')}`,
    'heating.delta_c': `${t('heating')} · ${t('startDelta')}`,
    'dhw.enabled': `${t('dhw')} · ${t('enabled')}`,
    'dhw.setpoint_c': `${t('dhw')} · ${t('setpoint')}`,
    'dhw.delta_c': `${t('dhw')} · ${t('startDelta')}`,
    'dhw.htr_setpoint_c': `${t('dhw')} · ${t('htrSetpoint')}`,
    'dhw.legionella.enabled': `${t('legionellaProtection')} · ${t('enabled')}`,
    'dhw.legionella.hour': `${t('legionellaProtection')} · ${t('hour')}`,
    'dhw.legionella.minute': `${t('legionellaProtection')} · ${t('minute')}`,
    'cooling.enabled': `${t('cooling')} · ${t('enabled')}`,
    'cooling.active_cutoff_c': `${t('cooling')} · ${t('activeCoolingCutoff')}`,
    'cooling.passive_cutoff_c': `${t('cooling')} · ${t('passiveCoolingCutoff')}`,
    'cooling.delta_c': `${t('cooling')} · ${t('startDelta')}`,
    'pool.enabled': `${t('pool')} · ${t('enabled')}`,
    'pool.setpoint_c': `${t('pool')} · ${t('setpoint')}`,
    'pool.delta_c': `${t('pool')} · ${t('startDelta')}`,
    'pool.duration_minutes': `${t('pool')} · ${t('durationMinutes')}`,
    'pool.winter_enabled': `${t('pool')} · ${t('winterSystem')}`,
    'pool.summer_enabled': `${t('pool')} · ${t('summerSystem')}`,
    'scheduling.pump_calendar': t('pumpCalendar'),
    'scheduling.vacation_calendar': t('vacationCalendar'),
    'scheduling.dhw_calendar': t('dhwCalendar'),
    'scheduling.heating_calendar': t('heatingCalendar'),
    'scheduling.cooling_calendar': t('coolingCalendar'),
    'scheduling.recirculation_calendar': t('recirculationCalendar'),
    'scheduling.night_mode_enabled': `${t('nightMode')} · ${t('enabled')}`,
    'scheduling.night_start_hour': `${t('nightMode')} · ${t('startHour')}`,
    'scheduling.night_start_minute': `${t('nightMode')} · ${t('startMinute')}`,
    'scheduling.night_end_hour': `${t('nightMode')} · ${t('endHour')}`,
    'scheduling.night_end_minute': `${t('nightMode')} · ${t('endMinute')}`,
    'scheduling.night_compressor_offset_c': `${t('nightMode')} · ${t('compressorOffset')}`,
    'scheduling.night_fan_enabled': `${t('nightMode')} · ${t('fanEnabled')}`,
    'scheduling.night_fan_offset': `${t('nightMode')} · ${t('fanOffset')}`,
    'scheduling.dst_enabled': `${t('daylightSaving')} · ${t('enabled')}`,
    'scheduling.dst_offset_minutes': t('offsetMinutes'),
    'scheduling.dst_start_week': t('startWeek'),
    'scheduling.dst_start_weekday': t('startWeekday'),
    'scheduling.dst_start_month': t('startMonth'),
    'scheduling.dst_start_hour': t('startHour'),
    'scheduling.dst_end_week': t('endWeek'),
    'scheduling.dst_end_weekday': t('endWeekday'),
    'scheduling.dst_end_month': t('endMonth'),
    'scheduling.dst_end_hour': t('endHour'),
    'scheduling.tariff_winter_enabled': t('winterSchedule'),
    'scheduling.tariff_summer_enabled': t('summerSchedule'),
    'scheduling.tariff_winter_day': t('winterStartDay'),
    'scheduling.tariff_winter_month': t('winterStartMonth'),
    'scheduling.tariff_summer_day': t('summerStartDay'),
    'scheduling.tariff_summer_month': t('summerStartMonth'),
    'scheduling.tariff_winter_dhw_peak': t('winterDhwPeak'),
    'scheduling.tariff_winter_dhw_offpeak': t('winterDhwOffpeak'),
    'scheduling.tariff_winter_heating_peak': t('winterHeatingPeak'),
    'scheduling.tariff_winter_heating_offpeak': t('winterHeatingOffpeak'),
    'scheduling.tariff_summer_dhw_peak': t('summerDhwPeak'),
    'scheduling.tariff_summer_dhw_offpeak': t('summerDhwOffpeak'),
    'scheduling.tariff_summer_heating_peak': t('summerHeatingPeak'),
    'scheduling.tariff_summer_heating_offpeak': t('summerHeatingOffpeak'),
  };
  if (key in labels) return labels[key];
  const group = key.match(/^(heating|cooling)\.group_offsets\.(\d+)$/);
  if (group) return `${t(group[1])} · ${t('group')} ${group[2]}`;
  const day = key.match(/^dhw\.legionella\.days\.(\d+)$/);
  if (day) return `${t('legionellaProtection')} · ${t(weekdayKeys[Number(day[1])])}`;
  return key;
}
