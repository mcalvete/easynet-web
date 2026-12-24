import type { EquipmentSettings } from '../../api';
import { weekdayKeys } from './format';
import { BooleanControl, GroupOffsets, NumberControl, useSettingsForm } from './form';

interface SectionProps {
  settings: EquipmentSettings;
}

export function SystemSection({ settings }: SectionProps) {
  const { t, editing, value, set } = useSettingsForm();
  const programs = [t('winter'), t('summer'), t('auto'), t('combined')];
  // Remote control cannot be chosen here, but must be shown when it is active.
  if (settings.system.program === 4) programs.push(t('remote'));
  return (
    <section className="settings-card">
      <div className="settings-grid">
        <label className="settings-control">
          <span>{t('powered')}</span>
          <select disabled={!editing} value={Number(value('system.mode'))} onChange={(event) => set('system.mode', Number(event.target.value))}>
            {[t('off'), t('on'), t('emergency')].map((label, index) => <option value={index} key={label}>{label}</option>)}
          </select>
        </label>
        <label className="settings-control">
          <span>{t('programMode')}</span>
          <select disabled={!editing} value={Number(value('system.program'))} onChange={(event) => set('system.program', Number(event.target.value))}>
            {programs.map((label, index) => <option value={index} key={label}>{label}</option>)}
          </select>
        </label>
      </div>
    </section>
  );
}

export function HeatingSection({ settings }: SectionProps) {
  const { t } = useSettingsForm();
  return (
    <section className="settings-card">
      <div className="settings-grid">
        <BooleanControl name="heating.enabled" label={t('enabled')} />
        <NumberControl name="heating.cutoff_c" label={t('heatingCutoff')} minimum={-20} maximum={40} unit="°C" />
        <NumberControl name="heating.delta_c" label={t('startDelta')} minimum={0} maximum={20} unit="°C" />
      </div>
      <div className="settings-divider" />
      <GroupOffsets kind="heating" count={settings.heating.group_offsets.length} />
    </section>
  );
}

export function DhwSection() {
  const { t, editing, value, set } = useSettingsForm();
  return (
    <section className="settings-card">
      <div className="settings-grid">
        <BooleanControl name="dhw.enabled" label={t('enabled')} />
        <NumberControl name="dhw.setpoint_c" label={t('setpoint')} minimum={25} maximum={80} unit="°C" />
        <NumberControl name="dhw.delta_c" label={t('startDelta')} minimum={0} maximum={20} unit="°C" />
        <NumberControl name="dhw.htr_setpoint_c" label={t('htrSetpoint')} minimum={0} maximum={100} unit="°C" />
      </div>
      <div className="settings-divider" />
      <h4>{t('legionellaProtection')}</h4>
      <div className="settings-grid">
        <BooleanControl name="dhw.legionella.enabled" label={t('enabled')} />
        <NumberControl name="dhw.legionella.hour" label={t('hour')} minimum={0} maximum={23} step={1} />
        <NumberControl name="dhw.legionella.minute" label={t('minute')} minimum={0} maximum={59} step={1} />
      </div>
      <div className="weekday-grid">
        {weekdayKeys.map((day, index) => (
          <label className="weekday-toggle" key={day}>
            <input type="checkbox" disabled={!editing} checked={Boolean(value(`dhw.legionella.days.${index}`))} onChange={(event) => set(`dhw.legionella.days.${index}`, event.target.checked)} />
            <span>{t(day)}</span>
          </label>
        ))}
      </div>
    </section>
  );
}

function Unavailable({ help }: { help: string }) {
  const { t } = useSettingsForm();
  return (
    <section className="settings-card feature-unavailable">
      <strong>{t('featureUnavailable')}</strong>
      <p>{help}</p>
    </section>
  );
}

export function CoolingSection({ settings }: SectionProps) {
  const { t } = useSettingsForm();
  if (!settings.cooling.available) return <Unavailable help={t('coolingUnavailableHelp')} />;
  return (
    <section className="settings-card">
      <div className="settings-grid">
        <BooleanControl name="cooling.enabled" label={t('enabled')} />
        <NumberControl name="cooling.active_cutoff_c" label={t('activeCoolingCutoff')} minimum={-20} maximum={40} unit="°C" />
        <NumberControl name="cooling.passive_cutoff_c" label={t('passiveCoolingCutoff')} minimum={-20} maximum={40} unit="°C" />
        <NumberControl name="cooling.delta_c" label={t('startDelta')} minimum={0} maximum={20} unit="°C" />
      </div>
      <div className="settings-divider" />
      <GroupOffsets kind="cooling" count={settings.cooling.group_offsets.length} />
    </section>
  );
}

export function PoolSection({ settings }: SectionProps) {
  const { t } = useSettingsForm();
  if (!settings.pool.available) return <Unavailable help={t('poolUnavailableHelp')} />;
  return (
    <section className="settings-card">
      <div className="settings-grid">
        <BooleanControl name="pool.enabled" label={t('enabled')} />
        <NumberControl name="pool.setpoint_c" label={t('setpoint')} minimum={10} maximum={50} unit="°C" />
        <NumberControl name="pool.delta_c" label={t('startDelta')} minimum={0} maximum={20} unit="°C" />
        <NumberControl name="pool.duration_minutes" label={t('durationMinutes')} minimum={0} maximum={1440} step={1} />
        <BooleanControl name="pool.winter_enabled" label={t('winterSystem')} />
        <BooleanControl name="pool.summer_enabled" label={t('summerSystem')} />
      </div>
    </section>
  );
}
