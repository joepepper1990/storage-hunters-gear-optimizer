import { useMemo } from 'react';
import { researchFindings } from '../engine/findings';
import type { AppData } from '../types';

/**
 * What the recorded evidence says so far, each with how sure it is (Unknown → Hypothesis →
 * Preliminary → Strong evidence → Confirmed). Findings never change the optimiser's rules.
 */
export function ResearchFindings({ data }: { data: AppData }) {
  const findings = useMemo(() => researchFindings(data), [data.gradeObservations, data.rollLog, data.authModel]);
  return <div className="researchFindings">
    <ul className="plainList">{findings.map(f => <li key={f.id}>
      <strong>{f.question}</strong> <span className={`chip level-${f.level.toLowerCase().replace(/\s+/g, '-')}`}>{f.level}</span>
      <small className="muted">{f.samples ? ` ${f.samples} seen` : ''}</small>
      <p>{f.answer}</p>
    </li>)}</ul>
    <p className="muted">Evidence only: the optimiser keeps its current rules until you choose otherwise.</p>
  </div>;
}
