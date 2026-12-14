import { describe, expect, it } from 'vitest';
import { convertTemperature } from './units';
import { parseNumericInput } from './components/SettingsView';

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

