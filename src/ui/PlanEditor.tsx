import { useState } from 'react';
import { analysePlan, setStopLap } from '../engine/insights.ts';
import type { AnalyseOptions } from '../engine/insights.ts';
import type { WearRates } from '../engine/strategy.ts';
import { COMPOUNDS, DRY_COMPOUNDS } from '../engine/tyres.ts';
import type { Compound, StrategyPlan } from '../engine/types.ts';
import { cssVar } from './colour.ts';

interface Props {
  plan: StrategyPlan;
  totalLaps: number;
  rates: WearRates;
  onChange: (plan: StrategyPlan) => void;
  /** Pre-race the start tyre can be changed; mid-race it is fixed. */
  lockStart?: boolean;
  opts?: AnalyseOptions;
  /** Earliest lap a stop may be planned on. */
  minStopLap?: number;
  onSuggest?: () => void;
  /** Tyres offered for the start; slicks unless it is raining at the start. */
  startOptions?: readonly Compound[];
}

export function CompoundSelect({
  value,
  onChange,
  options = DRY_COMPOUNDS,
}: {
  value: Compound;
  onChange: (c: Compound) => void;
  options?: readonly Compound[];
}) {
  return (
    <span className="btn-group">
      {options.map((c) => (
        <button
          key={c}
          type="button"
          className={`btn small tyre-choice ${value === c ? 'active' : ''}`}
          style={value === c ? { borderColor: COMPOUNDS[c].color } : undefined}
          onClick={() => onChange(c)}
          title={COMPOUNDS[c].name}
        >
          <span style={{ color: COMPOUNDS[c].color, fontWeight: 800 }}>{c}</span>
        </button>
      ))}
    </span>
  );
}

/**
 * A stop's lap. What is typed stays as typed until the box is left (or Enter is pressed), so a lap can be typed
 * one digit at a time; only then is it held to the race and the stops put in order. A step from the arrows or
 * the spinner applies at once. If the stop's lap changes while text is typed (in a race, a stop made shifts
 * the rest up a row), the typed text is dropped, so it never lands on another stop.
 */
function LapField({ lap, min, max, onCommit }: { lap: number; min: number; max: number; onCommit: (lap: number) => void }) {
  const [typed, setTyped] = useState<{ text: string; over: number } | null>(null);
  const draft = typed?.over === lap ? typed.text : null;
  const commit = () => {
    if (draft !== null && draft.trim() !== '') onCommit(Number(draft));
    setTyped(null);
  };
  return (
    <input
      type="number"
      className="num"
      style={{ width: 62 }}
      min={min}
      max={max}
      value={draft ?? lap}
      onChange={(e) => {
        // Typing, deleting and pasting carry an input type; a step from the arrows or the spinner does not.
        if ((e.nativeEvent as InputEvent).inputType) {
          setTyped({ text: e.target.value, over: lap });
        } else {
          setTyped(null);
          onCommit(Number(e.target.value));
        }
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

export function PlanEditor({ plan, totalLaps, rates, onChange, lockStart, opts, minStopLap = 1, onSuggest, startOptions }: Props) {
  const report = analysePlan(plan, totalLaps, rates, opts);
  const span = Math.max(1, totalLaps - (opts?.fromLap ?? 1) + 1);

  const maxStopLap = totalLaps - 1;
  const setCompound = (i: number, compound: Compound) => {
    onChange({ ...plan, stops: plan.stops.map((s, k) => (k === i ? { ...s, compound } : s)) });
  };
  const addStop = () => {
    const latest = Math.max(0, ...plan.stops.map((s) => s.lap));
    const lap = latest ? latest + 8 : Math.round(totalLaps / 2);
    const compound: Compound = plan.stops.length % 2 === 0 ? 'H' : 'M';
    const added = { ...plan, stops: [...plan.stops, { lap, compound }] };
    onChange(setStopLap(added, added.stops.length - 1, lap, minStopLap, maxStopLap));
  };

  return (
    <div
      className="stack"
      style={{ gap: 10 }}
      // A button pressed with a lap still being typed keeps the focus in the lap box, so the typed lap does not
      // re-sort the stops between the press and the click and send the click to a different stop.
      onMouseDown={(e) => {
        if (e.target instanceof Element && e.target.closest('button')) e.preventDefault();
      }}
    >
      <div className="stint" aria-label="Stint overview">
        {report.stints.map((s, i) => (
          <div key={i} style={{ flex: Math.max(s.laps, 0.5) / span, background: COMPOUNDS[s.compound].color }} title={`${COMPOUNDS[s.compound].name}: laps ${s.fromLap}-${s.toLap}`}>
            {s.laps >= 4 ? `${s.compound} ${s.laps}` : ''}
          </div>
        ))}
      </div>

      <div className="row wrap">
        <span className="muted" style={{ width: 52 }}>Start</span>
        {lockStart ? (
          <span className="tyre-dot" style={cssVar('--tyre', COMPOUNDS[plan.startCompound].color)}>{plan.startCompound}</span>
        ) : (
          <CompoundSelect value={plan.startCompound} onChange={(c) => onChange({ ...plan, startCompound: c })} options={startOptions} />
        )}
        <span className="muted num small">
          {report.stints[0] ? `to lap ${report.stints[0].toLap} (~${Math.round(report.stints[0].endWear * 100)}% worn)` : ''}
        </span>
      </div>

      {plan.stops.map((s, i) => (
        <div className="row wrap" key={i}>
          <span className="muted" style={{ width: 52 }}>Stop {i + 1}</span>
          <label className="row" style={{ gap: 4 }}>
            <span className="muted small">lap</span>
            <LapField lap={s.lap} min={minStopLap} max={maxStopLap} onCommit={(lap) => onChange(setStopLap(plan, i, lap, minStopLap, maxStopLap))} />
          </label>
          <CompoundSelect value={s.compound} onChange={(c) => setCompound(i, c)} />
          <span className="muted num small">
            {report.stints[i + 1] ? `${report.stints[i + 1].laps} laps, ~${Math.round(report.stints[i + 1].endWear * 100)}%` : ''}
          </span>
          <button className="btn small" type="button" onClick={() => onChange({ ...plan, stops: plan.stops.filter((_, k) => k !== i) })} aria-label={`Remove stop ${i + 1}`}>
            Remove
          </button>
        </div>
      ))}

      <div className="row wrap">
        <button className="btn small" type="button" onClick={addStop} disabled={plan.stops.length >= 4 || minStopLap > maxStopLap}>
          Add stop
        </button>
        {onSuggest && (
          <button className="btn small" type="button" onClick={onSuggest}>
            Suggest best plan
          </button>
        )}
      </div>

      {report.warnings.length > 0 && (
        <div className="warnbox">
          {report.warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
      )}
    </div>
  );
}
