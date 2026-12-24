import { createContext, useContext } from 'react';
import { parseNumericInput, Value } from './format';

export interface NumberDraft {
  raw: string;
  minimum: number;
  maximum: number;
}

export interface SettingsForm {
  t: (key: string) => string;
  editing: boolean;
  value: (key: string) => Value;
  set: (key: string, next: Value) => void;
  numberDrafts: Record<string, NumberDraft>;
  setNumber: (key: string, draft: NumberDraft) => void;
}

export const SettingsFormContext = createContext<SettingsForm | null>(null);

export function useSettingsForm(): SettingsForm {
  const form = useContext(SettingsFormContext);
  if (!form) throw new Error('Settings controls need a SettingsFormContext');
  return form;
}

export function isValidNumber({ raw, minimum, maximum }: NumberDraft): boolean {
  const number = parseNumericInput(raw);
  return number != null && number >= minimum && number <= maximum;
}

export function BooleanControl({ name, label }: { name: string; label: string }) {
  const { t, editing, value, set } = useSettingsForm();
  return (
    <label className="settings-control">
      <span>{label}</span>
      <select
        disabled={!editing}
        value={value(name) ? '1' : '0'}
        onChange={(event) => set(name, event.target.value === '1')}
      >
        <option value="0">{t('disabled')}</option>
        <option value="1">{t('enabled')}</option>
      </select>
    </label>
  );
}

export function NumberControl({
  name,
  label,
  minimum,
  maximum,
  step = 0.1,
  unit = '',
}: {
  name: string;
  label: string;
  minimum: number;
  maximum: number;
  step?: number;
  unit?: string;
}) {
  const { editing, value, numberDrafts, setNumber } = useSettingsForm();
  const draft = numberDrafts[name];
  return (
    <label className="settings-control">
      <span>{label}</span>
      <div className="settings-number">
        <input
          type="text"
          inputMode={minimum < 0 ? 'text' : step >= 1 ? 'numeric' : 'decimal'}
          disabled={!editing}
          min={minimum}
          max={maximum}
          step={step}
          value={draft?.raw ?? String(value(name))}
          aria-invalid={draft !== undefined && !isValidNumber(draft)}
          onChange={(event) => setNumber(name, { raw: event.target.value, minimum, maximum })}
        />
        {unit && <small>{unit}</small>}
      </div>
    </label>
  );
}

export function GroupOffsets({ kind, count }: { kind: 'heating' | 'cooling'; count: number }) {
  const { t, editing, value, set } = useSettingsForm();
  return (
    <>
      <h4>{t('groupOffsets')}</h4>
      <div className="settings-grid compact">
        {Array.from({ length: count }, (_, index) => {
          const name = `${kind}.group_offsets.${index + 1}`;
          return (
            <label className="settings-control" key={name}>
              <span>{t('group')} {index + 1}</span>
              <select
                disabled={!editing}
                value={Number(value(name))}
                onChange={(event) => set(name, Number(event.target.value))}
              >
                {[-2, -1, 0, 1, 2].map((level) => <option value={level} key={level}>{t('level')} {level > 0 ? '+' : ''}{level}</option>)}
              </select>
            </label>
          );
        })}
      </div>
    </>
  );
}
