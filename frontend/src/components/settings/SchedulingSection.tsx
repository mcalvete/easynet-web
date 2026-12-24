import { useEffect, useState } from 'react';
import type { EquipmentSettings } from '../../api';
import { Language, languageLocales } from '../../i18n';
import { SyncIcon } from '../icons';
import { BooleanControl, NumberControl, useSettingsForm } from './form';

const tariffTemperatures = [
  ['scheduling.tariff_winter_dhw_peak', 'winterDhwPeak'],
  ['scheduling.tariff_winter_dhw_offpeak', 'winterDhwOffpeak'],
  ['scheduling.tariff_winter_heating_peak', 'winterHeatingPeak'],
  ['scheduling.tariff_winter_heating_offpeak', 'winterHeatingOffpeak'],
  ['scheduling.tariff_summer_dhw_peak', 'summerDhwPeak'],
  ['scheduling.tariff_summer_dhw_offpeak', 'summerDhwOffpeak'],
  ['scheduling.tariff_summer_heating_peak', 'summerHeatingPeak'],
  ['scheduling.tariff_summer_heating_offpeak', 'summerHeatingOffpeak'],
];

export function SchedulingSection({
  settings,
  language,
  saving,
  onSyncClock,
}: {
  settings: EquipmentSettings;
  language: Language;
  saving: boolean;
  onSyncClock: () => void;
}) {
  const { t, editing } = useSettingsForm();
  const [localClock, setLocalClock] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setLocalClock(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const formatClock = (date: Date) =>
    date.toLocaleString(languageLocales[language], { dateStyle: 'short', timeStyle: 'short' });

  return (
    <section className="settings-card">
      <div className="clock-card">
        <div className="clock-column">
          <span>{t('pumpClock')}</span>
          <strong>{formatClock(new Date(String(settings.scheduling.pump_clock)))}</strong>
        </div>
        <div className="clock-column">
          <span>{t('localClock')}</span>
          <strong>{formatClock(localClock)}</strong>
        </div>
        <button
          className="settings-icon-action clock-sync"
          onClick={onSyncClock}
          disabled={!editing || saving}
          aria-label={t('syncClock')}
          title={t('syncClock')}
        >
          <SyncIcon />
        </button>
      </div>
      <div className="settings-grid">
        <BooleanControl name="scheduling.pump_calendar" label={t('pumpCalendar')} />
        <BooleanControl name="scheduling.vacation_calendar" label={t('vacationCalendar')} />
        <BooleanControl name="scheduling.dhw_calendar" label={t('dhwCalendar')} />
        <BooleanControl name="scheduling.heating_calendar" label={t('heatingCalendar')} />
        <BooleanControl name="scheduling.cooling_calendar" label={t('coolingCalendar')} />
        <BooleanControl name="scheduling.recirculation_calendar" label={t('recirculationCalendar')} />
      </div>
      <div className="settings-divider" />
      <h4>{t('nightMode')}</h4>
      <div className="settings-grid">
        <BooleanControl name="scheduling.night_mode_enabled" label={t('enabled')} />
        <NumberControl name="scheduling.night_start_hour" label={t('startHour')} minimum={0} maximum={23} step={1} />
        <NumberControl name="scheduling.night_start_minute" label={t('startMinute')} minimum={0} maximum={59} step={1} />
        <NumberControl name="scheduling.night_end_hour" label={t('endHour')} minimum={0} maximum={23} step={1} />
        <NumberControl name="scheduling.night_end_minute" label={t('endMinute')} minimum={0} maximum={59} step={1} />
        <NumberControl name="scheduling.night_compressor_offset_c" label={t('compressorOffset')} minimum={-999.9} maximum={999.9} unit="°C" />
        <BooleanControl name="scheduling.night_fan_enabled" label={t('fanEnabled')} />
        <NumberControl name="scheduling.night_fan_offset" label={t('fanOffset')} minimum={-999.9} maximum={999.9} />
      </div>
      <div className="settings-divider" />
      <h4>{t('daylightSaving')}</h4>
      <div className="settings-grid">
        <BooleanControl name="scheduling.dst_enabled" label={t('enabled')} />
        <NumberControl name="scheduling.dst_offset_minutes" label={t('offsetMinutes')} minimum={-999} maximum={999} step={1} />
        <NumberControl name="scheduling.dst_start_week" label={t('startWeek')} minimum={0} maximum={4} step={1} />
        <NumberControl name="scheduling.dst_start_weekday" label={t('startWeekday')} minimum={0} maximum={7} step={1} />
        <NumberControl name="scheduling.dst_start_month" label={t('startMonth')} minimum={0} maximum={12} step={1} />
        <NumberControl name="scheduling.dst_start_hour" label={t('startHour')} minimum={0} maximum={23} step={1} />
        <NumberControl name="scheduling.dst_end_week" label={t('endWeek')} minimum={0} maximum={4} step={1} />
        <NumberControl name="scheduling.dst_end_weekday" label={t('endWeekday')} minimum={0} maximum={7} step={1} />
        <NumberControl name="scheduling.dst_end_month" label={t('endMonth')} minimum={0} maximum={12} step={1} />
        <NumberControl name="scheduling.dst_end_hour" label={t('endHour')} minimum={0} maximum={23} step={1} />
      </div>
      <div className="settings-divider" />
      <h4>{t('tariffControl')}</h4>
      <div className="settings-grid">
        <BooleanControl name="scheduling.tariff_winter_enabled" label={t('winterSchedule')} />
        <NumberControl name="scheduling.tariff_winter_day" label={t('winterStartDay')} minimum={1} maximum={31} step={1} />
        <NumberControl name="scheduling.tariff_winter_month" label={t('winterStartMonth')} minimum={1} maximum={12} step={1} />
        <BooleanControl name="scheduling.tariff_summer_enabled" label={t('summerSchedule')} />
        <NumberControl name="scheduling.tariff_summer_day" label={t('summerStartDay')} minimum={1} maximum={31} step={1} />
        <NumberControl name="scheduling.tariff_summer_month" label={t('summerStartMonth')} minimum={1} maximum={12} step={1} />
        {tariffTemperatures.map(([name, label]) => (
          <NumberControl key={name} name={name} label={t(label)} minimum={-999.9} maximum={999.9} unit="°C" />
        ))}
      </div>
      <details className="settings-advanced">
        <summary>{t('advancedSchedulingValues')}</summary>
        <pre className="settings-data">{JSON.stringify(settings.scheduling, null, 2)}</pre>
      </details>
    </section>
  );
}
