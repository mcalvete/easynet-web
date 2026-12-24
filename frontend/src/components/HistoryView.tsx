import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { EChartsOption } from 'echarts';
import {
  CurrentState,
  DailyEnergy,
  DemandHistoryPoint,
  EquipmentSettings,
  HistoryPoint,
  YearlyEnergy,
  getJson,
} from '../api';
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

  const dailyOption = useMemo<EChartsOption>(
    () => ({
      animation: false,
      color: ['#18864b', '#dd4f3e', '#337dcc'],
      legend: {
        type: 'plain',
        bottom: 0,
        left: 0,
        right: 0,
        itemWidth: 18,
        itemHeight: 10,
        itemGap: 12,
        textStyle: { fontSize: 12 },
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        extraCssText: 'max-width: min(320px, calc(100vw - 32px)); white-space: normal;',
        formatter: (params: unknown) => {
          const list = (Array.isArray(params) ? params : [params]) as Array<{
            axisValue?: number;
            marker?: string;
            seriesName?: string;
            value?: [number, number | null];
          }>;
          const minute = Math.round(Number(list[0]?.axisValue));
          const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
          const values = list
            .map((item) => {
              const value = item.value?.[1];
              return value === null || value === undefined
                ? null
                : `${item.marker ?? ''}${item.seriesName}: ${value.toFixed(2)} kW`;
            })
            .filter(Boolean);
          return `<strong>${time}</strong><br/>${values.join('<br/>')}`;
        },
      },
      grid: { left: 46, right: 22, top: 24, bottom: 90 },
      xAxis: {
        type: 'value',
        min: 0,
        max: 1440,
        interval: 180,
        axisLabel: {
          formatter: (value: number) =>
            `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`,
        },
      },
      yAxis: { type: 'value', name: 'kW' },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 22, bottom: 34 }],
      series: [
        {
          type: 'line',
          name: t('electric'),
          data:
            daily.data?.map((point) => [
              Number(point.recorded_at.slice(11, 13)) * 60 +
                Number(point.recorded_at.slice(14, 16)),
              point.electric_power_kw,
            ]) ?? [],
          showSymbol: false,
        },
        {
          type: 'line',
          name: t('heat'),
          data:
            daily.data?.map((point) => [
              Number(point.recorded_at.slice(11, 13)) * 60 +
                Number(point.recorded_at.slice(14, 16)),
              point.heating_power_kw,
            ]) ?? [],
          showSymbol: false,
        },
        {
          type: 'line',
          name: t('coolingShort'),
          data:
            daily.data?.map((point) => [
              Number(point.recorded_at.slice(11, 13)) * 60 +
                Number(point.recorded_at.slice(14, 16)),
              point.cooling_power_kw,
            ]) ?? [],
          showSymbol: false,
        },
      ],
    }),
    [daily.data, language],
  );

  // Only these values, so that the periodic state refresh does not redraw the chart
  // and reset the user's zoom.
  const dhwEnabled = state.data?.dhw_enabled ?? false;
  const heatingEnabled = state.data?.heating_enabled ?? false;
  const coolingEnabled = Boolean(equipment.data?.cooling.available && equipment.data.cooling.enabled);
  const poolEnabled = Boolean(equipment.data?.pool.available && equipment.data.pool.enabled);
  const configuredGroups = (state.data?.group_setpoints ?? [])
    .map((setpoint, index) => (setpoint > 0 ? index : null))
    .filter((index) => index !== null)
    .join();

  const demandOption = useMemo<EChartsOption>(() => {
    const history = demandHistory.data ?? [];
    // Services that are off today still get a row on days when they asked for heat or cold.
    const shown = (enabled: boolean, value: (point: DemandHistoryPoint) => number) =>
      enabled || history.some((point) => value(point) !== 0);
    const pointRows = [
      { key: 'dhw', label: t('dhw'), color: '#b02be0', enabled: dhwEnabled, value: (point: DemandHistoryPoint) => point.demands.dhw ? 1 : 0 },
      { key: 'heating', label: t('inertia'), color: '#df8d2f', enabled: heatingEnabled, value: (point: DemandHistoryPoint) => point.demands.heating ? 1 : 0 },
      { key: 'cooling', label: t('cooling'), color: '#337dcc', enabled: coolingEnabled, value: (point: DemandHistoryPoint) => point.demands.cooling ? 2 : 0 },
      { key: 'pool', label: t('pool'), color: '#18a08c', enabled: poolEnabled, value: (point: DemandHistoryPoint) => point.demands.pool ? 1 : 0 },
      ...Array.from({ length: 5 }, (_, index) => ({
        key: `group-${index}`,
        label: `${t('group')} ${index + 1}`,
        color: '#6f42c1',
        enabled: configuredGroups.split(',').includes(String(index)),
        value: (point: DemandHistoryPoint) => point.group_demands[index] ?? 0,
      })),
    ].filter((row) => shown(row.enabled, row.value));
    const rows = pointRows.map(({ label }) => label);
    const pointsByMinute = new Map<number, DemandHistoryPoint>();
    for (const point of demandHistory.data ?? []) {
      const minute = Number(point.observed_at.slice(11, 13)) * 60 + Number(point.observed_at.slice(14, 16));
      pointsByMinute.set(minute, point);
    }
    const activationRanges = new Map<string, Array<{ start: number; end: number }>>();
    for (const row of pointRows) {
      const ranges: Array<{ start: number; end: number }> = [];
      let current: { start: number; end: number } | undefined;
      let previousMinute = -1;
      for (const point of demandHistory.data ?? []) {
        const minute =
          Number(point.observed_at.slice(11, 13)) * 60 +
          Number(point.observed_at.slice(14, 16));
        const active = row.value(point) !== 0;
        const hasGap = previousMinute >= 0 && minute - previousMinute > 2;
        if (hasGap && current) {
          ranges.push(current);
          current = undefined;
        }
        if (active) {
          if (!current) current = { start: minute, end: minute };
          else current.end = minute;
        } else if (current) {
          current.end = minute;
          ranges.push(current);
          current = undefined;
        }
        previousMinute = minute;
      }
      if (current) ranges.push(current);
      activationRanges.set(row.key, ranges);
    }
    const formatMinute = (minute: number) =>
      `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    const demandSeries = pointRows.map((row) => {
      const data: Array<[number, string | null]> = [];
      for (const range of activationRanges.get(row.key) ?? []) {
        const end = Math.max(range.end, range.start + 1);
        data.push([range.start, row.label], [end, row.label], [end, null]);
      }
      return {
        name: row.label,
        type: 'line' as const,
        connectNulls: false,
        data,
        yAxisIndex: 0,
        lineStyle: { color: row.color, width: 9, cap: 'butt' as const },
        itemStyle: { color: row.color },
        showSymbol: false,
        emphasis: { disabled: true },
        silent: true,
      };
    });
    const electricByMinute = new Map<number, number>();
    for (const point of daily.data ?? []) {
      const minute =
        Number(point.recorded_at.slice(11, 13)) * 60 +
        Number(point.recorded_at.slice(14, 16));
      if (point.electric_power_kw !== null) {
        electricByMinute.set(minute, point.electric_power_kw);
      }
    }
    for (const point of demandHistory.data ?? []) {
      const minute =
        Number(point.observed_at.slice(11, 13)) * 60 +
        Number(point.observed_at.slice(14, 16));
      electricByMinute.set(minute, point.electric_w / 1000);
    }
    const electric = [...electricByMinute.entries()]
      .sort(([left], [right]) => left - right)
      .map(([minute, value]) => [minute, value] as [number, number]);
    const nearestPoint = (minute: number) => {
      if (pointsByMinute.has(minute)) return pointsByMinute.get(minute);
      for (let delta = 1; delta <= 2; delta += 1) {
        if (pointsByMinute.has(minute - delta)) return pointsByMinute.get(minute - delta);
        if (pointsByMinute.has(minute + delta)) return pointsByMinute.get(minute + delta);
      }
      return undefined;
    };
    return {
      animation: false,
      legend: {
        bottom: 0,
        data: [t('electricPower'), ...rows],
        selectedMode: false,
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        extraCssText: 'max-width: min(340px, calc(100vw - 32px)); white-space: normal;',
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const typed = list as Array<{
            axisValue?: number | string;
            seriesName?: string;
            seriesType?: string;
            value?: [number, number | string | null];
          }>;
          const dataMinute = Number(
            typed.find(
              (item) =>
                item.seriesName === t('electricPower') &&
                Array.isArray(item.value) &&
                Number.isFinite(Number(item.value[0])),
            )?.value?.[0],
          );
          const axisMinute = Number(typed.find((item) => item.seriesType === 'line')?.axisValue);
          const minute = Math.round(
            Number.isFinite(dataMinute)
              ? dataMinute
              : Number.isFinite(axisMinute)
                ? axisMinute
                : 0,
          );
          const point = nearestPoint(minute);
          const electricValue =
            typed.find((item) => item.seriesName === t('electricPower'))?.value?.[1];
          const electricNumber =
            typeof electricValue === 'number' && Number.isFinite(electricValue)
              ? electricValue
              : undefined;
          const electricKw = point
            ? point.electric_w / 1000
            : electricNumber;
          if (!point && electricKw === undefined) return '';
          const labels = pointRows.flatMap((row) => {
            const range = activationRanges
              .get(row.key)
              ?.find(({ start, end }) => minute >= start - 1 && minute <= end + 1);
            return range
              ? [`${row.label}: ${formatMinute(range.start)}–${formatMinute(range.end)}`]
              : [];
          });
          const time = point
            ? point.observed_at.slice(11, 16)
            : formatMinute(minute);
          return [
            `<strong>${time}</strong>`,
            electricKw === undefined
              ? null
              : `${t('electricPower')}: ${electricKw.toFixed(2)} kW`,
            point ? (labels.length ? labels.join('<br/>') : t('noDemand')) : null,
          ]
            .filter(Boolean)
            .join('<br/>');
        },
      },
      grid: { left: 86, right: 48, top: 18, bottom: 145 },
      dataZoom: [
        { type: 'inside', xAxisIndex: 0 },
        { type: 'slider', xAxisIndex: 0, height: 22, bottom: 38 },
      ],
      xAxis: {
        type: 'value',
        min: 0,
        max: 1440,
        interval: 180,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          formatter: (value: number) =>
            `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`,
        },
      },
      yAxis: [
        {
          type: 'category',
          data: rows,
          boundaryGap: false,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            fontSize: 11,
          },
          splitLine: { show: true },
        },
        {
          type: 'value',
          position: 'right',
          name: 'kW',
          min: 0,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
        },
      ],
      series: [
        ...demandSeries,
        {
          name: t('electricPower'),
          type: 'line',
          yAxisIndex: 1,
          data: electric,
          showSymbol: false,
          smooth: false,
          lineStyle: { color: '#176b5b', width: 2.5 },
          itemStyle: { color: '#176b5b' },
        },
      ],
    };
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

  const monthlyOption = useMemo<EChartsOption>(
    () => ({
      animation: false,
      color: ['#18864b', '#dd4f3e', '#337dcc'],
      legend: {
        type: 'plain',
        bottom: 0,
        left: 0,
        right: 0,
        itemWidth: 18,
        itemHeight: 10,
        itemGap: 12,
        textStyle: { fontSize: 12 },
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        extraCssText: 'max-width: min(320px, calc(100vw - 32px)); white-space: normal;',
      },
      grid: { left: 48, right: 20, top: 24, bottom: 90 },
      xAxis: {
        type: 'category',
        data: monthly.data?.days.map((item) => item.day.slice(-2)) ?? [],
      },
      yAxis: { type: 'value', name: 'kWh' },
      series: [
        {
          type: 'bar',
          name: t('electric'),
          data: monthly.data?.days.map((item) => item.electric_kwh) ?? [],
        },
        {
          type: 'bar',
          name: t('heat'),
          data: monthly.data?.days.map((item) => item.heating_kwh) ?? [],
        },
        {
          type: 'bar',
          name: t('coolingShort'),
          data: monthly.data?.days.map((item) => item.cooling_kwh) ?? [],
        },
      ],
    }),
    [monthly.data, language],
  );

  const yearlyOption = useMemo<EChartsOption>(
    () => ({
      animation: false,
      color: [
        '#dd4f3e',
        '#f29b21',
        '#e1cc24',
        '#337dcc',
        '#82b9e7',
        '#18864b',
        '#8bd1ae',
        '#7357a5',
        '#a89bc7',
      ],
      legend: {
        type: 'plain',
        bottom: 0,
        left: 0,
        right: 0,
        itemWidth: 18,
        itemHeight: 10,
        itemGap: 12,
        textStyle: { fontSize: 11 },
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        extraCssText: 'max-width: min(320px, calc(100vw - 32px)); white-space: normal;',
      },
      grid: { left: 52, right: 45, top: 24, bottom: 132 },
      xAxis: {
        type: 'category',
        data: monthLabels,
      },
      yAxis: [
        { type: 'value', name: 'kWh' },
        { type: 'value', name: 'SPF', min: 0, splitLine: { show: false } },
      ],
      series: [
        {
          type: 'bar',
          stack: 'production',
          name: t('dhw'),
          data: yearly.data?.months.map((item) => item.dhw_kwh) ?? [],
        },
        {
          type: 'bar',
          stack: 'production',
          name: t('heating'),
          data: yearly.data?.months.map((item) => item.heating_kwh) ?? [],
        },
        {
          type: 'bar',
          stack: 'production',
          name: t('pool'),
          data: yearly.data?.months.map((item) => item.pool_kwh) ?? [],
        },
        {
          type: 'bar',
          stack: 'production',
          name: t('coolingShort'),
          data: yearly.data?.months.map((item) => item.cooling_kwh) ?? [],
        },
        {
          type: 'bar',
          stack: 'production',
          name: t('passiveCooling'),
          data: yearly.data?.months.map((item) => item.passive_cooling_kwh) ?? [],
        },
        {
          type: 'bar',
          stack: 'consumption',
          name: t('electric'),
          data: yearly.data?.months.map((item) => item.electric_kwh) ?? [],
        },
        {
          type: 'bar',
          stack: 'consumption',
          name: t('auxiliary'),
          data: yearly.data?.months.map((item) => item.electric_auxiliary_kwh) ?? [],
        },
        {
          type: 'line',
          yAxisIndex: 1,
          name: 'SPF',
          data: yearly.data?.months.map((item) => item.spf) ?? [],
          showSymbol: false,
        },
        {
          type: 'line',
          yAxisIndex: 1,
          name: 'SPFG',
          data: yearly.data?.months.map((item) => item.spfg) ?? [],
          showSymbol: false,
        },
      ],
    }),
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
          <EChart option={dailyOption} height={360} />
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
          <EChart option={demandOption} height={430} />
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
          <EChart option={monthlyOption} height={360} />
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
          <EChart option={yearlyOption} height={380} />
        )}
      </section>
    </div>
  );
}

