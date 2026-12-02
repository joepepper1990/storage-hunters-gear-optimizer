import { useMemo, useState } from 'react';
import { resolveProposal, type CompanionProposal } from '../companion/historyChanges';
import { applyDraft } from '../data/screenshotImport';
import { buildGearLoadouts } from '../engine/gearLoadouts';
import type { AppData } from '../types';
import { itemTitle, type SetData } from '../ui';

/** How one candidate copy is told apart in an "ambiguous" choice. */
function candidateLabel(data: AppData, p: CompanionProposal, id: string): string {
  if (p.target === 'gear') {
    const g = data.gear.find(x => x.id === id);
    if (!g) return 'copy no longer recorded';
    return [g.mutation && g.mutation !== 'None' ? g.mutation : 'no mutation', g.gradeStars ? `${g.gradeStars}★` : undefined,
      g.conditionPct !== undefined ? `${g.conditionPct}% condition` : undefined, g.displayedValue ? `$${g.displayedValue.toLocaleString('en-GB')}` : undefined,
      itemTitle(g)].filter(Boolean).join(' · ');
  }
  if (p.target === 'gavel') {
    const t = data.trophies.find(x => x.id === id);
    return t ? [t.modifiers.map(m => `${m.mutation} +${m.boostPct}%`).join(' '), t.conditionPct !== undefined ? `${t.conditionPct}% condition` : undefined].filter(Boolean).join(' · ') : 'copy no longer recorded';
  }
  const [, , type, value] = id.split(':');
  return `${type} charm ${value}`;
}

/** For a new accessory: would it go into the best set (worked out with the whole inventory)? */
function BestSetVerdict({ data, p }: { data: AppData; p: CompanionProposal }) {
  const verdict = useMemo(() => {
    const d = p.draft;
    if (!d || d.kind !== 'gear' || !d.slot) return undefined;
    try {
      const withIt = applyDraft(data, d, new Date().toISOString(), 'companion-preview', { asNew: true });
      const best = buildGearLoadouts(withIt.gear, withIt.settings).main;
      if (!best) return undefined;
      return [best.head.id, best.back.id, best.wrist.id].includes('companion-preview')
        ? `Equip: it would go into your best set (${Math.round(best.stats.arrowReduction)}% Arrow, ${Math.round(best.stats.luck)}% Luck).`
        : 'Not better than your current best set. Equipment will say whether to keep it.';
    } catch { return undefined; }
  }, [data, p.draft]);
  return verdict ? <p className="note">{verdict}</p> : null;
}

/**
 * Changes the Ally companion found in Item History. Nothing changes until the owner confirms;
 * an ambiguous match needs the owner to pick which copy, and a copy that is not recorded can
 * only be dismissed.
 */
export function CompanionInbox({ data, setData }: { data: AppData; setData: SetData }) {
  const pending = data.companionInbox?.proposals ?? [];
  const [choice, setChoice] = useState<Record<string, string>>({});
  if (!pending.length) return <p className="muted">Nothing to review. Changes the Ally companion finds in Item History appear here for you to confirm.</p>;
  const resolve = (p: CompanionProposal, outcome: 'confirm' | 'dismiss') =>
    setData(resolveProposal(data, p.id, outcome, new Date().toISOString(), choice[p.id]));
  return <ul className="plainList companionInbox" aria-label="Changes to review">
    {pending.map(p => {
      const when = new Date(p.entry.utcMinute.replace('Z', ':00Z')).toLocaleString();
      const confirmable = p.kind !== 'new-item' && (p.status === 'matched' || (p.status === 'ambiguous' && Boolean(choice[p.id])));
      const decide = (chosen: string) => setData(resolveProposal(data, p.id, 'confirm', new Date().toISOString(), chosen));
      if (p.kind === 'item') return <li key={p.id} className="inboxItem">
        <p><strong>{p.summary}</strong></p>
        <p className="muted">{when} · {p.entry.detail.toLowerCase()}</p>
        {p.status === 'matched' && <BestSetVerdict data={data} p={p} />}
        <div className="buttonGrid">
          {p.status === 'matched' && <button className="primary" onClick={() => resolve(p, 'confirm')}>Add it</button>}
          {p.status === 'needs-slot' && (['Head', 'Back', 'Wrist'] as const).map(slot => <button key={slot} className="primary" onClick={() => decide(slot)}>{slot}</button>)}
          {p.status === 'ambiguous' && <><button className="primary" onClick={() => decide('new')}>Another copy</button>
            <button className="secondary" onClick={() => decide('update')}>Mine changed</button></>}
          <button className="secondary" onClick={() => resolve(p, 'dismiss')}>Dismiss</button>
        </div>
      </li>;
      return <li key={p.id} className="inboxItem">
        <p><strong>{p.summary}</strong></p>
        <p className="muted">{when}{p.status === 'not-owned' && p.kind !== 'new-item' ? ' · no matching copy in your records, so nothing will change' : ''}
          {p.status === 'ambiguous' ? ' · more than one copy fits: choose which' : ''}</p>
        {p.status === 'ambiguous' && <fieldset className="inboxChoice"><legend className="sr-only">Which copy</legend>
          {p.candidateIds.map(id => <label key={id}><input type="radio" name={`choice-${p.id}`} checked={choice[p.id] === id}
            onChange={() => setChoice(current => ({ ...current, [p.id]: id }))} /> {candidateLabel(data, p, id)}</label>)}
        </fieldset>}
        <div className="buttonGrid">
          {p.kind !== 'new-item' && p.status !== 'not-owned' && <button className="primary" disabled={!confirmable} onClick={() => resolve(p, 'confirm')}>Confirm</button>}
          <button className="secondary" onClick={() => resolve(p, 'dismiss')}>{p.kind === 'new-item' || p.status === 'not-owned' ? 'OK' : 'Dismiss'}</button>
        </div>
      </li>;
    })}
  </ul>;
}
