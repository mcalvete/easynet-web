import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AppConfig,
  EquipmentAlarms,
  EquipmentApplyResult,
  EquipmentSettings,
  getJson,
  postJson,
} from '../api';
import { Language, languageLocales, translate, languages } from '../i18n';
import { ConfigDialog } from './ConfigDialog';
import { PencilIcon, ResetIcon } from './icons';
import { changeLabel, field, formatChange, parseNumericInput, Value } from './settings/format';
import { isValidNumber, NumberDraft, SettingsForm, SettingsFormContext } from './settings/form';
import { SchedulingSection } from './settings/SchedulingSection';
import {
  CoolingSection,
  DhwSection,
  HeatingSection,
  PoolSection,
  SystemSection,
} from './settings/sections';

type Section = 'app' | 'system' | 'heating' | 'dhw' | 'cooling' | 'pool' | 'scheduling' | 'alarms';

export function SettingsView({
  appConfig,
  language,
  initialSection = 'app',
  onAppConfigSaved,
}: {
  appConfig: AppConfig;
  language: Language;
  initialSection?: string;
  onAppConfigSaved: () => Promise<void>;
}) {
  const t = (key: string) => translate(language, key);
  const [section, setSection] = useState<Section>(initialSection as Section);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, Value>>({});
  const [numberDrafts, setNumberDrafts] = useState<Record<string, NumberDraft>>({});
  const [confirmation, setConfirmation] = useState<Record<string, Value> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [appOpen, setAppOpen] = useState(false);
  const settings = useQuery({
    queryKey: ['equipment-settings'],
    queryFn: () => getJson<EquipmentSettings>('/api/equipment/settings'),
    retry: false,
    enabled: section !== 'app' && section !== 'alarms',
  });
  const alarms = useQuery({
    queryKey: ['equipment-alarms'],
    queryFn: () => getJson<EquipmentAlarms>('/api/equipment/alarms'),
    retry: false,
    enabled: section === 'alarms',
  });

  const headings: Record<Section, { title: string; description: string }> = {
    app: { title: t('application'), description: t('appSettingsHelp') },
    system: { title: t('machineControl'), description: t('systemSettingsHelp') },
    heating: { title: t('heating'), description: t('heatingSettingsHelp') },
    dhw: { title: t('dhw'), description: t('dhwSettingsHelp') },
    cooling: { title: t('cooling'), description: t('coolingSettingsHelp') },
    pool: { title: t('pool'), description: t('poolSettingsHelp') },
    scheduling: { title: t('scheduling'), description: t('schedulingSettingsHelp') },
    alarms: { title: t('alarms'), description: t('alarmsHelp') },
  };

  useEffect(() => {
    setSection(initialSection as Section);
    setDraft({});
    setNumberDrafts({});
    setConfirmation(null);
    setEditing(false);
    setError('');
  }, [initialSection]);

  const changes = useMemo(() => {
    if (!settings.data) return {};
    return Object.fromEntries(
      Object.entries(draft).filter(([key, value]) => field(settings.data!, key) !== value),
    );
  }, [draft, settings.data]);
  const hasInvalidNumbers = !Object.values(numberDrafts).every(isValidNumber);

  const form: SettingsForm = {
    t,
    editing,
    numberDrafts,
    value: (key) => (key in draft ? draft[key] : field(settings.data as EquipmentSettings, key)),
    set: (key, next) => setDraft((current) => ({ ...current, [key]: next })),
    setNumber: (key, numberDraft) => {
      setNumberDrafts((current) => ({ ...current, [key]: numberDraft }));
      if (isValidNumber(numberDraft)) {
        form.set(key, parseNumericInput(numberDraft.raw)!);
      } else {
        setDraft((current) => {
          const next = { ...current };
          delete next[key];
          return next;
        });
      }
    },
  };
  const sectionAvailable =
    !settings.data ||
    (section === 'cooling' ? settings.data.cooling.available : section === 'pool' ? settings.data.pool.available : true);

  function startEditing() {
    setDraft({});
    setNumberDrafts({});
    setError('');
    setEditing(true);
  }

  function cancelEditing() {
    setDraft({});
    setNumberDrafts({});
    setConfirmation(null);
    setError('');
    setEditing(false);
  }

  async function apply() {
    if (!confirmation) return;
    setSaving(true);
    setError('');
    try {
      await postJson<EquipmentApplyResult>('/api/equipment/settings/apply', {
        changes: confirmation,
        confirm: true,
      });
      await settings.refetch();
      setDraft({});
      setNumberDrafts({});
      setConfirmation(null);
      setEditing(false);
    } catch (reason) {
      await settings.refetch();
      setError(reason instanceof Error ? reason.message : t('equipmentError'));
    } finally {
      setSaving(false);
    }
  }

  async function resetAlarms() {
    if (!window.confirm(t('resetAlarmConfirm'))) return;
    setSaving(true);
    setError('');
    try {
      await postJson('/api/equipment/alarms/reset', { confirm: true });
      await alarms.refetch();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('equipmentError'));
    } finally {
      setSaving(false);
    }
  }

  async function syncClock() {
    const now = new Date();
    if (!window.confirm(`${t('syncClockConfirm')} ${now.toLocaleString(languageLocales[language])}.`)) {
      return;
    }
    setSaving(true);
    setError('');
    try {
      await postJson('/api/equipment/clock/sync', { confirm: true });
      await settings.refetch();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('equipmentError'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-view">
      <div className={`settings-heading${editing ? ' editing' : ''}`}>
        <div className="settings-title">
          <h2>{headings[section].title}</h2>
          <p>{headings[section].description}</p>
        </div>
        <div className="settings-actions">
          {section === 'app' ? (
            <button
              className="settings-icon-action"
              onClick={() => setAppOpen(true)}
              aria-label={t('editPreferences')}
              title={t('editPreferences')}
            >
              <PencilIcon />
            </button>
          ) : section === 'alarms' ? (
            <button
              className="settings-icon-action danger"
              onClick={resetAlarms}
              disabled={saving || !alarms.data?.active.length}
              aria-label={t('resetAlarms')}
              title={t('resetAlarms')}
            >
              <ResetIcon />
            </button>
          ) : !editing ? (
            <button
              className="settings-icon-action"
              onClick={startEditing}
              disabled={!settings.data || !sectionAvailable}
              aria-label={t('enableEditing')}
              title={t('enableEditing')}
            >
              <PencilIcon />
            </button>
          ) : (
            <>
              <button className="secondary" onClick={cancelEditing}>{t('cancel')}</button>
              <button
                onClick={() => setConfirmation(changes)}
                disabled={Object.keys(changes).length === 0 || hasInvalidNumbers}
              >
                {t('reviewChanges')}
              </button>
            </>
          )}
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}

      {section === 'app' && (
        <section className="settings-card">
          <dl className="settings-summary">
            <div><dt>{t('language')}</dt><dd>{languages.find((item) => item.value === appConfig.language)?.label}</dd></div>
            <div><dt>{t('temperature')}</dt><dd>{appConfig.temperature_unit === 'f' ? '°F' : '°C'}</dd></div>
            <div><dt>{t('easynetIp')}</dt><dd>{appConfig.easynet_ip}</dd></div>
          </dl>
        </section>
      )}

      {section !== 'app' && section !== 'alarms' && settings.isPending && (
        <div className="loading compact">{t('loadingSettings')}</div>
      )}
      {section !== 'app' && section !== 'alarms' && settings.isError && (
        <section className="chart-card error"><p>{t('equipmentError')}</p><button onClick={() => settings.refetch()}>{t('retry')}</button></section>
      )}

      {settings.data && (
        <SettingsFormContext.Provider value={form}>
          {section === 'system' && <SystemSection settings={settings.data} />}
          {section === 'heating' && <HeatingSection settings={settings.data} />}
          {section === 'dhw' && <DhwSection />}
          {section === 'cooling' && <CoolingSection settings={settings.data} />}
          {section === 'pool' && <PoolSection settings={settings.data} />}
          {section === 'scheduling' && (
            <SchedulingSection settings={settings.data} language={language} saving={saving} onSyncClock={syncClock} />
          )}
        </SettingsFormContext.Provider>
      )}

      {section === 'alarms' && (
        <section className="settings-card alarm-status-card">
          {alarms.isPending ? <p className="alarm-loading">{t('loadingAlarms')}</p> : alarms.isError ? <p className="form-error">{t('equipmentError')}</p> : alarms.data.active.length ? (
            <ul className="alarm-list">{alarms.data.active.map((alarm) => <li key={alarm}>{alarm}</li>)}</ul>
          ) : (
            <div className="alarm-empty" role="status">
              <span className="alarm-empty-icon" aria-hidden="true">✓</span>
              <div>
                <strong>{t('noActiveAlarms')}</strong>
                <small>{t('pumpReady')}</small>
              </div>
            </div>
          )}
        </section>
      )}

      {confirmation && settings.data && (
        <div className="dialog-backdrop" role="presentation">
          <section className="config-dialog confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
            <h2 id="confirm-title">{t('confirmEquipmentChanges')}</h2>
            <p>{t('confirmEquipmentChangesHelp')}</p>
            <ul className="change-list">
              {Object.entries(confirmation).map(([key, after]) => (
                <li key={key}><strong>{changeLabel(key, language)}</strong><span>{formatChange(key, field(settings.data!, key), language)} → {formatChange(key, after, language)}</span></li>
              ))}
            </ul>
            {error && <p className="form-error">{error}</p>}
            <div className="dialog-actions">
              <button className="secondary" onClick={() => setConfirmation(null)} disabled={saving}>{t('cancel')}</button>
              <button onClick={apply} disabled={saving}>{saving ? t('saving') : t('applyChanges')}</button>
            </div>
          </section>
        </div>
      )}

      {appOpen && (
        <ConfigDialog config={appConfig} language={language} onClose={() => setAppOpen(false)} onSaved={async () => { await onAppConfigSaved(); setAppOpen(false); }} />
      )}
    </div>
  );
}
