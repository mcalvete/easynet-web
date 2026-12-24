import { describe, expect, it } from 'vitest';
import { convertTemperature } from './units';
import { parseNumericInput } from './components/settings/format';
import { errorMessage } from './api';
import { DemandRow, demandRows } from './historyCharts';

describe('convertTemperature', () => {
  it('keeps Celsius values unchanged', () => {
    expect(convertTemperature(-10, 'c')).toBe(-10);
  });

  describe('parseNumericInput', () => {
    it.each([
      ['5', 5],
      ['5.5', 5.5],
      ['6,5', 6.5],
      ['-2', -2],
      ['-2,5', -2.5],
    ])('parses %s', (raw, expected) => {
      expect(parseNumericInput(raw)).toBe(expected);
    });

    it.each(['', '-', '.', 'abc', '1.2.3'])('rejects incomplete value %s', (raw) => {
      expect(parseNumericInput(raw)).toBeNull();
    });
  });

  it('converts Celsius values to Fahrenheit', () => {
    expect(convertTemperature(0, 'f')).toBe(32);
    expect(convertTemperature(20, 'f')).toBe(68);
  });
});

describe('demandRows', () => {
  const off = { dhw: false, heating: false, cooling: false, pool: false, groups: [] };
  const point = {
    observed_at: '2026-01-10T08:00:00',
    electric_w: 900,
    demands: { dhw: false, heating: true, cooling: false, pool: false },
    group_demands: [0, 1, 0, 0, 0],
  };
  const keys = (rows: DemandRow[]) => rows.map((row) => row.key);

  it('keeps services that are off today but were used that day', () => {
    expect(keys(demandRows([point], off, String))).toEqual(['heating', 'group-1']);
  });

  it('shows enabled services without activity', () => {
    expect(keys(demandRows([], { ...off, dhw: true, groups: [0] }, String))).toEqual(['dhw', 'group-0']);
  });
});

describe('errorMessage', () => {
  it.each([
    ['{"detail":{"code":"x","message":"EasyNet write failed"}}', 'EasyNet write failed'],
    ['{"detail":"Not allowed"}', 'Not allowed'],
    ['<html>Bad gateway</html>', 'API request failed with status 502'],
  ])('reads %s', (body, message) => {
    expect(errorMessage(body, 502)).toBe(message);
  });
});

