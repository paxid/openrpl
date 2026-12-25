import { useEffect, useState } from 'react';

interface Props {
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit(v: number): void;
  id?: string;
  'aria-label'?: string;
}

/**
 * Numeric input that never fights the keyboard: the typed text is kept as a
 * draft, in-range values are committed live, and out-of-range values are only
 * clamped on blur or Enter (clearing the box to retype no longer snaps it to
 * the minimum mid-edit).
 */
export function NumberField({ value, min, max, step, onCommit, ...rest }: Props) {
  const [draft, setDraft] = useState(String(value));
  const [editing, setEditing] = useState(false);

  // Follow external changes (presets) while the user isn't typing.
  useEffect(() => { if (!editing) setDraft(String(value)); }, [value, editing]);

  const parsed = Number(draft);
  const valid = draft.trim() !== '' && Number.isFinite(parsed) && parsed >= min && parsed <= max;

  const finish = () => {
    setEditing(false);
    if (draft.trim() === '' || !Number.isFinite(parsed)) { setDraft(String(value)); return; }
    const clamped = Math.min(max, Math.max(min, parsed));
    if (clamped !== value) onCommit(clamped);
    setDraft(String(clamped));
  };

  return (<>
    <input
      type="number" inputMode="decimal" autoComplete="off" aria-invalid={editing && !valid} min={min} max={max} step={step}
      value={draft}
      className={valid || !editing ? undefined : 'invalid'}
      title={`${min} to ${max}`}
      onFocus={() => setEditing(true)}
      onChange={(e) => {
        setEditing(true);
        setDraft(e.target.value);
        const v = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(v) && v >= min && v <= max && v !== value) {
          onCommit(v);
        }
      }}
      onBlur={finish}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      {...rest}
    />
    {editing && !valid && draft.trim() !== '' && <span className="range-hint" role="alert">Use {min} to {max}</span>}
  </>);
}
