import { useMemo } from 'react';
import { applyFinding, approvedFinding, stopUsing } from '../engine/approvals';
import { canUse, researchFindings, type Finding } from '../engine/findings';
import type { AppData } from '../types';
import type { SetData } from '../ui';

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** What using a finding does, in one line. */
function useLine(f: Finding): string {
  if (!f.value) return '';
  if ('perStar' in f.value) return `Grading advice and potential will use +${pct(f.value.perStar)} per star.`;
  return `The certificate model's range becomes ${f.value.rows.map(r => `${r.min}% to ${r.max}%`).join(', ')}.`;
}

/**
 * What the recorded evidence says so far, each with how sure it is (Unknown → Hypothesis →
 * Preliminary → Strong evidence → Confirmed). Nothing changes the optimiser until the owner
 * chooses "Use this" on a finding that is strong enough; "Stop using" puts it back.
 */
export function ResearchFindings({ data, setData }: { data: AppData; setData?: SetData }) {
  const findings = useMemo(() => researchFindings(data), [data.gradeObservations, data.rollLog, data.authModel]);
  const used = (data.approvedFindings ?? []).filter(a => !findings.some(f => f.id === a.id));
  return <div className="researchFindings">
    <ul className="plainList">{findings.map(f => {
      const approval = approvedFinding(data, f.id);
      return <li key={f.id}>
        <strong>{f.question}</strong> <span className={`chip level-${f.level.toLowerCase().replace(/\s+/g, '-')}`}>{f.level}</span>
        <small className="muted">{f.samples ? ` ${f.samples} seen` : ''}</small>
        <p>{f.answer}</p>
        {approval && <p className="note">In use since {new Date(approval.approvedAt).toLocaleDateString('en-GB')} ({approval.samples} seen then).{' '}
          {setData && <button className="secondary" onClick={() => setData(stopUsing(data, f.id))}>Stop using</button>}</p>}
        {!approval && setData && canUse(f) && <p className="note">{useLine(f)}{' '}
          <button className="secondary" onClick={() => setData(applyFinding(data, f, new Date().toISOString()))}>Use this</button></p>}
      </li>;
    })}
    {used.map(a => <li key={a.id}><strong>In use: {a.id.startsWith('auth-range|') ? a.id.split('|').slice(1).join(' · ') : a.id}</strong>
      {setData && <> <button className="secondary" onClick={() => setData(stopUsing(data, a.id))}>Stop using</button></>}</li>)}</ul>
    <p className="muted">Evidence only: the optimiser keeps its current rules until you choose "Use this" on a strong finding. Certificate odds always stay equal.</p>
  </div>;
}
