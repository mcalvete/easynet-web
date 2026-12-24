import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CurrentState,
  DailyEnergy,
  DemandHistoryPoint,
  EquipmentSettings,
  HistoryPoint,
  YearlyEnergy,
  getJson,
} from '../api';
import {
  dailyPowerOption,
  demandOption,
  demandRows,
  monthlyOption,
  yearlyOption,
} from '../historyCharts';
import { EChart } from './EChart';
import { Language, languageLocales, translate } from '../i18n';
import { LocalizedDateInput } from './LocalizedDateInput';

function todayIso(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function currentMonth(): string {
  return todayIso().slice(0, 7);
}

export function HistoryView({ language }: { language: Language }) {
  const t = (key: string) => translate(language, key);
  const monthLabels = useMemo(
    () =>
      Array.from({ length: 12 }, (_, month) =>
        new Intl.DateTimeFormat(languageLocales[language], { month: 'short' }).format(
          new Date(2020, month, 1),
        ),
      ),
    [language],
  );
  const [day, setDay] = useState(todayIso);
  const [month, setMonth] = useState(currentMonth);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const daily = useQuery({
    queryKey: ['history-day', day],
    queryFn: () => getJson<HistoryPoint[]>(`/api/history/daily?day=${day}`),
  });
  const demandHistory = useQuery({
    queryKey: ['history-demands', day],
    queryFn: () => getJson<DemandHistoryPoint[]>(`/api/history/demands?day=${day}`),
  });
  const state = useQuery({
    queryKey: ['state'],
    queryFn: () => getJson<CurrentState>('/api/state'),
  });
  const equipment = useQuery({
    queryKey: ['equipment-settings'],
    queryFn: () => getJson<EquipmentSettings>('/api/equipment/settings'),
    retry: false,
  });
  const monthly = useQuery({
    queryKey: ['history-month', month],
    queryFn: () => {
      const [year, monthNumber] = month.split('-').map(Number);
      return getJson<{ days: DailyEnergy[] }>(
        `/api/history/month?year=${year}&month=${monthNumber}`,
      );
    },
  });
  const yearly = useQuery({
    queryKey: ['history-year', year],
    queryFn: () => getJson<YearlyEnergy>(`/api/history/year?year=${year}`),
  });

  // Only these values, so that the periodic state refresh does not redraw the demand
  // chart and reset the user's zoom.
  const dhwEnabled = state.data?.dhw_enabled ?? false;
  const heatingEnabled = state.data?.heating_enabled ?? false;
  const coolingEnabled = Boolean(equipment.data?.cooling.available && equipment.data.cooling.enabled);
  const poolEnabled = Boolean(equipment.data?.pool.available && equipment.data.pool.enabled);
  const configuredGroups = (state.data?.group_setpoints ?? [])
    .flatMap((setpoint, index) => (setpoint > 0 ? [index] : []))
    .join();

  const dailyChart = useMemo(() => dailyPowerOption(daily.data ?? [], t), [daily.data, language]);
  const demandChart = useMemo(() => {
    const history = demandHistory.data ?? [];
    const enabled = {
      dhw: dhwEnabled,
      heating: heatingEnabled,
      cooling: coolingEnabled,
      pool: poolEnabled,
      groups: configuredGroups ? configuredGroups.split(',').map(Number) : [],
    };
    return demandOption(history, daily.data ?? [], demandRows(history, enabled, t), t);
  }, [
    daily.data,
    demandHistory.data,
    dhwEnabled,
    heatingEnabled,
    coolingEnabled,
    poolEnabled,
    configuredGroups,
    language,
  ]);
  const monthlyChart = useMemo(
    () => monthlyOption(monthly.data?.days ?? [], t),
    [monthly.data, language],
  );
  const yearlyChart = useMemo(
    () => yearlyOption(yearly.data?.months ?? [], monthLabels, t),
    [yearly.data, language, monthLabels],
  );

  return (
    <div className="history">
      <section className="chart-card">
        <div className="section-heading">
          <div>
            <h2>{t('dayPowers')}</h2>
          </div>
          <LocalizedDateInput
            label={t('day')}
            value={day}
            max={todayIso()}
            language={language}
            onChange={setDay}
          />
        </div>
        {daily.isError ? (
          <p>{t('dailyError')}</p>
        ) : daily.data?.length === 0 ? (
          <p>{t('noDailyData')}</p>
        ) : (
          <EChart option={dailyChart} height={360} />
        )}
      </section>

      <section className="chart-card">
        <div className="section-heading">
          <div>
            <h2>{t('demandHistory')}</h2>
          </div>
          <LocalizedDateInput
            label={t('day')}
            value={day}
            max={todayIso()}
            language={language}
            onChange={setDay}
          />
        </div>
        {demandHistory.isError ? (
          <p>{t('dailyError')}</p>
        ) : demandHistory.data?.length === 0 ? (
          <p>{t('noDemandHistory')}</p>
        ) : (
          <EChart option={demandChart} height={430} />
        )}
      </section>

      <section className="chart-card">
        <div className="section-heading">
          <div>
            <h2>{t('monthProduction')}</h2>
          </div>
          <LocalizedDateInput
            label={t('month')}
            value={month}
            max={currentMonth()}
            language={language}
            type="month"
            onChange={setMonth}
          />
        </div>
        {monthly.isError ? (
          <p>{t('monthlyError')}</p>
        ) : monthly.data?.days.length === 0 ? (
          <p>{t('noMonthlyData')}</p>
        ) : (
          <EChart option={monthlyChart} height={360} />
        )}
      </section>

      <section className="chart-card">
        <div className="section-heading">
          <div>
            <h2>{t('yearProduction')}</h2>
          </div>
          <label>
            {t('year')}
            <input
              type="number"
              min="2000"
              max={new Date().getFullYear()}
              value={year}
              onChange={(event) => setYear(Number(event.target.value))}
            />
          </label>
        </div>
        {yearly.isError ? (
          <p>{t('yearlyError')}</p>
        ) : (
          <EChart option={yearlyChart} height={380} />
        )}
      </section>
    </div>
  );
}
