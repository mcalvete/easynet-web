import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CurrentState,
  DailyEnergy,
  DemandHistoryPoint,
  EquipmentSettings,
  HistoryRange,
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
  const [demandDay, setDemandDay] = useState(todayIso);
  const [month, setMonth] = useState(currentMonth);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const ranges = useQuery({
    queryKey: ['history-range'],
    queryFn: () => getJson<HistoryRange>('/api/history/range'),
  });
  const availableYears = ranges.data?.years ?? [];
  const dailyMin = ranges.data?.daily_min ?? todayIso();
  const dailyMax = ranges.data?.daily_max ?? todayIso();
  const demandMin = ranges.data?.demand_min ?? todayIso();
  const demandMax = ranges.data?.demand_max ?? todayIso();
  const availableMonths = ranges.data?.months ?? [];
  const selectedMonthMin = availableMonths[0] ?? currentMonth();
  const selectedMonthMax = availableMonths.at(-1) ?? currentMonth();
  const daily = useQuery({
    queryKey: ['history-day', day],
    queryFn: () => getJson<HistoryPoint[]>(`/api/history/daily?day=${day}`),
  });
  const demandHistory = useQuery({
    queryKey: ['history-demands', demandDay],
    queryFn: () =>
      getJson<DemandHistoryPoint[]>(`/api/history/demands?day=${demandDay}`),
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

  useEffect(() => {
    if (availableYears.length > 0 && !availableYears.includes(year)) {
      setYear(availableYears.at(-1)!);
    }
    if (day < dailyMin || day > dailyMax) setDay(dailyMax);
    if (demandDay < demandMin || demandDay > demandMax) setDemandDay(demandMax);
    if (
      month < selectedMonthMin ||
      month > selectedMonthMax ||
      !availableMonths.includes(month)
    ) {
      setMonth(selectedMonthMax);
    }
  }, [
    availableYears,
    year,
    day,
    demandDay,
    dailyMin,
    dailyMax,
    demandMin,
    demandMax,
    month,
    availableMonths,
    selectedMonthMin,
    selectedMonthMax,
  ]);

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
    return demandOption(
      history,
      demandDay === day ? daily.data ?? [] : [],
      demandRows(history, enabled, t),
      t,
    );
  }, [
    daily.data,
    demandDay,
    day,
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
            min={dailyMin}
            max={dailyMax}
            language={language}
            onChange={(value) => {
              setDay(value);
              if (value >= demandMin && value <= demandMax) setDemandDay(value);
            }}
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
            value={demandDay}
            min={demandMin}
            max={demandMax}
            language={language}
            onChange={(value) => {
              setDemandDay(value);
              if (value >= dailyMin && value <= dailyMax) setDay(value);
            }}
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
            min={selectedMonthMin}
            max={selectedMonthMax}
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
            <select
              value={year}
              onChange={(event) => setYear(Number(event.target.value))}
            >
              {[...availableYears].reverse().map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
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
