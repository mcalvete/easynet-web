import type { EChartsOption } from 'echarts';
import type { DailyEnergy, DemandHistoryPoint, HistoryPoint, YearlyEnergyMonth } from './api';

type Translate = (key: string) => string;

export interface EnabledDemands {
  dhw: boolean;
  heating: boolean;
  cooling: boolean;
  pool: boolean;
  groups: number[];
}

export interface DemandRow {
  key: string;
  label: string;
  color: string;
  value: (point: DemandHistoryPoint) => number;
}

interface Range {
  start: number;
  end: number;
}

const legend = {
  type: 'plain' as const,
  bottom: 0,
  left: 0,
  right: 0,
  itemWidth: 18,
  itemHeight: 10,
  itemGap: 12,
  textStyle: { fontSize: 12 },
};

const axisTooltip = {
  trigger: 'axis' as const,
  confine: true,
  extraCssText: 'max-width: min(320px, calc(100vw - 32px)); white-space: normal;',
};

const powerColors = ['#18864b', '#dd4f3e', '#337dcc'];

function minuteOfDay(timestamp: string): number {
  return Number(timestamp.slice(11, 13)) * 60 + Number(timestamp.slice(14, 16));
}

function formatMinute(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

export function dailyPowerOption(points: HistoryPoint[], t: Translate): EChartsOption {
  const series = (name: string, value: (point: HistoryPoint) => number | null) => ({
    type: 'line' as const,
    name,
    data: points.map((point) => [minuteOfDay(point.recorded_at), value(point)]),
    showSymbol: false,
  });
  return {
    animation: false,
    color: powerColors,
    legend,
    tooltip: {
      ...axisTooltip,
      formatter: (params: unknown) => {
        const list = (Array.isArray(params) ? params : [params]) as Array<{
          axisValue?: number;
          marker?: string;
          seriesName?: string;
          value?: [number, number | null];
        }>;
        const minute = Math.round(Number(list[0]?.axisValue));
        const values = list
          .map((item) => {
            const value = item.value?.[1];
            return value === null || value === undefined
              ? null
              : `${item.marker ?? ''}${item.seriesName}: ${value.toFixed(2)} kW`;
          })
          .filter(Boolean);
        return `<strong>${formatMinute(minute)}</strong><br/>${values.join('<br/>')}`;
      },
    },
    grid: { left: 46, right: 22, top: 24, bottom: 90 },
    xAxis: {
      type: 'value',
      min: 0,
      max: 1440,
      interval: 180,
      axisLabel: { formatter: formatMinute },
    },
    yAxis: { type: 'value', name: 'kW' },
    dataZoom: [{ type: 'inside' }, { type: 'slider', height: 22, bottom: 34 }],
    series: [
      series(t('electric'), (point) => point.electric_power_kw),
      series(t('heat'), (point) => point.heating_power_kw),
      series(t('coolingShort'), (point) => point.cooling_power_kw),
    ],
  };
}

/** Rows of the demand chart. Services that are off today keep the days they were used. */
export function demandRows(
  history: DemandHistoryPoint[],
  enabled: EnabledDemands,
  t: Translate,
): DemandRow[] {
  const rows = [
    { key: 'dhw', label: t('dhw'), color: '#b02be0', enabled: enabled.dhw, value: (point: DemandHistoryPoint) => (point.demands.dhw ? 1 : 0) },
    { key: 'heating', label: t('inertia'), color: '#df8d2f', enabled: enabled.heating, value: (point: DemandHistoryPoint) => (point.demands.heating ? 1 : 0) },
    { key: 'cooling', label: t('cooling'), color: '#337dcc', enabled: enabled.cooling, value: (point: DemandHistoryPoint) => (point.demands.cooling ? 2 : 0) },
    { key: 'pool', label: t('pool'), color: '#18a08c', enabled: enabled.pool, value: (point: DemandHistoryPoint) => (point.demands.pool ? 1 : 0) },
    ...Array.from({ length: 5 }, (_, index) => ({
      key: `group-${index}`,
      label: `${t('group')} ${index + 1}`,
      color: '#6f42c1',
      enabled: enabled.groups.includes(index),
      value: (point: DemandHistoryPoint) => point.group_demands[index] ?? 0,
    })),
  ];
  return rows.filter((row) => row.enabled || history.some((point) => row.value(point) !== 0));
}

function activationRanges(history: DemandHistoryPoint[], row: DemandRow): Range[] {
  const ranges: Range[] = [];
  let current: Range | undefined;
  let previousMinute = -1;
  for (const point of history) {
    const minute = minuteOfDay(point.observed_at);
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
  return ranges;
}

export function demandOption(
  history: DemandHistoryPoint[],
  power: HistoryPoint[],
  pointRows: DemandRow[],
  t: Translate,
): EChartsOption {
  const rows = pointRows.map(({ label }) => label);
  const pointsByMinute = new Map(history.map((point) => [minuteOfDay(point.observed_at), point]));
  const ranges = new Map(pointRows.map((row) => [row.key, activationRanges(history, row)]));
  const demandSeries = pointRows.map((row) => {
    const data: Array<[number, string | null]> = [];
    for (const range of ranges.get(row.key) ?? []) {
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
  for (const point of power) {
    if (point.electric_power_kw !== null) {
      electricByMinute.set(minuteOfDay(point.recorded_at), point.electric_power_kw);
    }
  }
  for (const point of history) {
    electricByMinute.set(minuteOfDay(point.observed_at), point.electric_w / 1000);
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
      ...axisTooltip,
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
        const electricKw = point ? point.electric_w / 1000 : electricNumber;
        if (!point && electricKw === undefined) return '';
        const labels = pointRows.flatMap((row) => {
          const range = ranges
            .get(row.key)
            ?.find(({ start, end }) => minute >= start - 1 && minute <= end + 1);
          return range
            ? [`${row.label}: ${formatMinute(range.start)}–${formatMinute(range.end)}`]
            : [];
        });
        const time = point ? point.observed_at.slice(11, 16) : formatMinute(minute);
        return [
          `<strong>${time}</strong>`,
          electricKw === undefined ? null : `${t('electricPower')}: ${electricKw.toFixed(2)} kW`,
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
      axisLabel: { formatter: formatMinute },
    },
    yAxis: [
      {
        type: 'category',
        data: rows,
        boundaryGap: false,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { fontSize: 11 },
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
}

export function monthlyOption(days: DailyEnergy[], t: Translate): EChartsOption {
  const series = (name: string, value: (day: DailyEnergy) => number) => ({
    type: 'bar' as const,
    name,
    data: days.map(value),
  });
  return {
    animation: false,
    color: powerColors,
    legend,
    tooltip: axisTooltip,
    grid: { left: 48, right: 20, top: 24, bottom: 90 },
    xAxis: { type: 'category', data: days.map((item) => item.day.slice(-2)) },
    yAxis: { type: 'value', name: 'kWh' },
    series: [
      series(t('electric'), (item) => item.electric_kwh),
      series(t('heat'), (item) => item.heating_kwh),
      series(t('coolingShort'), (item) => item.cooling_kwh),
    ],
  };
}

export function yearlyOption(
  months: YearlyEnergyMonth[],
  monthLabels: string[],
  t: Translate,
): EChartsOption {
  const bar = (stack: string, name: string, value: (month: YearlyEnergyMonth) => number) => ({
    type: 'bar' as const,
    stack,
    name,
    data: months.map(value),
  });
  const line = (name: string, value: (month: YearlyEnergyMonth) => number) => ({
    type: 'line' as const,
    yAxisIndex: 1,
    name,
    data: months.map(value),
    showSymbol: false,
  });
  return {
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
    legend: { ...legend, textStyle: { fontSize: 11 } },
    tooltip: axisTooltip,
    grid: { left: 52, right: 45, top: 24, bottom: 132 },
    xAxis: { type: 'category', data: monthLabels },
    yAxis: [
      { type: 'value', name: 'kWh' },
      { type: 'value', name: 'SPF', min: 0, splitLine: { show: false } },
    ],
    series: [
      bar('production', t('dhw'), (item) => item.dhw_kwh),
      bar('production', t('heating'), (item) => item.heating_kwh),
      bar('production', t('pool'), (item) => item.pool_kwh),
      bar('production', t('coolingShort'), (item) => item.cooling_kwh),
      bar('production', t('passiveCooling'), (item) => item.passive_cooling_kwh),
      bar('consumption', t('electric'), (item) => item.electric_kwh),
      bar('consumption', t('auxiliary'), (item) => item.electric_auxiliary_kwh),
      line('SPF', (item) => item.spf),
      line('SPFG', (item) => item.spfg),
    ],
  };
}
