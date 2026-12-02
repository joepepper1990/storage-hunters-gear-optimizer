import { useMemo, useState } from 'react';
import { resolveProposal, type CompanionProposal } from '../companion/historyChanges';
import { applyDraft } from '../data/screenshotImport';
import { useGearAnalysis } from '../hooks/useAnalysis';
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
  if (p.target === 'certificate') {
    const c = data.ownedCertificates.find(x => x.id === id);
    return c ? `${c.type}${c.gradeStars ? ` ${c.gradeStars}★` : ''} · ${c.quantity} left` : 'certificate no longer recorded';
  }
  const [, , type, value] = id.split(':');
  return `${type} charm ${value}`;
}

/**
 * The one-line verdict for a new accessory, worked out with the whole inventory and the same Keep
 * rules as the Equipment screen (120% Arrow minimum, then Luck): Equip, Keep (with why) or Safe to sell.
 */
function NewItemVerdict({ data, p }: { data: AppData; p: CompanionProposal }) {
  const preview = useMemo(() => {
    const d = p.draft;
    if (!d || d.kind !== 'gear' || !d.slot) return null;
    try { return applyDraft(data, d, new Date().toISOString(), 'companion-preview', { asNew: true }); } catch { return null; }
  }, [data, p.draft]);
  const analysis = useGearAnalysis(preview);
  if (!preview) return null;
  const it = analysis.current ? analysis.analyses.find(a => a.item.id === 'companion-preview') : undefined;
  const text = !it ? 'Checking whether to keep it…'
    : it.verdict === 'EQUIP' ? 'Equip: it goes into your best set.'
    : it.verdict === 'KEEP' ? `Keep: ${it.reason.toLowerCase()}.`
    : `Safe to sell: ${it.reason.toLowerCase()}.`;
  return <p className="note verdict">{text}</p>;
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
        {p.status === 'matched' && !p.refresh && <NewItemVerdict data={data} p={p} />}
        <div className="buttonGrid">
          {p.status === 'matched' && <button className="primary" onClick={() => resolve(p, 'confirm')}>{p.refresh ? 'Update' : 'Add it'}</button>}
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
