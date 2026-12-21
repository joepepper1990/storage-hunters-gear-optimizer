import { useMemo, useState } from 'react';
import { resolveProposal, type CompanionProposal } from '../companion/historyChanges';
import { changedNothing, undoApplied } from '../companion/autoApply';
import { applyDraft } from '../data/screenshotImport';
import { useGearAnalysis, useTargetCertificate } from '../hooks/useAnalysis';
import { chanceText } from '../screens/Certificates';
import { gradePotential, perStarValue } from '../engine/potential';
import { chanceOfAtLeast } from '../engine/regrade';
import { approvedPerStar } from '../engine/approvals';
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
 * rules as the Equipment screen (120% Arrow minimum, then Luck): Equip, Grade, Keep (with why) or Safe to sell.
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
  return it ? <Verdict data={preview} id="companion-preview" it={it} /> : <p className="note verdict">Checking whether to keep it…</p>;
}

/**
 * Equip when it is in the Best Set now; otherwise Grade when grading it would put it there
 * (the lowest grade that does); otherwise Authenticate when an owned certificate could; else the Keep rules' verdict.
 */
function Verdict({ data, id, it }: { data: AppData; id: string; it: { verdict: string; reason: string } }) {
  const grade = useMemo(() => {
    if (it.verdict === 'EQUIP') return undefined;
    const k = perStarValue(data.gradeObservations, approvedPerStar(data));
    const stars = gradePotential(data.gear, data.settings, id, k.perStar);
    return stars === undefined ? undefined : { stars, from: k.from };
  }, [data, id, it.verdict]);
  // Authenticate: only when neither wearing nor grading it puts it into the Best Set.
  const auth = useTargetCertificate(data, id, it.verdict !== 'EQUIP' && !grade);
  if (grade) return <p className="note verdict">Grade: at {grade.stars}★ it would go into your best set ({Math.round(chanceOfAtLeast(grade.stars) * 100)}% chance each grade){grade.from === 'game help' ? ' (if 3★ adds 50%, as the game says)' : ''}.</p>;
  if (it.verdict === 'EQUIP') return <p className="note verdict">{verdictLine(it)}</p>;
  if (auth.computing) return <p className="note verdict">{verdictLine(it)} <small className="muted">Checking certificates…</small></p>;
  if (auth.result) {
    const t = auth.result.target, c = auth.result.certificate;
    const label = `${c.type.replace(/ Certificate of Authenticity$/, '').replace(/^Certificate of /, '')}${c.gradeStars ? ` ${c.gradeStars}★` : ''}`;
    return <p className="note verdict">{t.selectedNeutralChanceLowerPct > 0
      ? `Authenticate: a ${label} certificate could put it into your best set (${chanceText(t).value} chance).`
      : `Authenticate: a ${label} certificate could put it into your best set, depending on the roll.`}</p>;
  }
  return <p className="note verdict">{verdictLine(it)}</p>;
}

function verdictLine(it: { verdict: string; reason: string }): string {
  return it.verdict === 'EQUIP' ? 'Equip: it goes into your best set.'
    : it.verdict === 'KEEP' ? `Keep: ${it.reason.toLowerCase()}.` : `Safe to sell: ${it.reason.toLowerCase()}.`;
}

/**
 * Changes the Ally companion found in Item History. Nothing changes until the owner confirms;
 * an ambiguous match needs the owner to pick which copy, and a copy that is not recorded can
 * only be dismissed.
 */
export function CompanionInbox({ data, setData }: { data: AppData; setData: SetData }) {
  return <>
    <AutoApplyToggle data={data} setData={setData} />
    <PendingList data={data} setData={setData} />
    <DoneList data={data} setData={setData} />
  </>;
}

function AutoApplyToggle({ data, setData }: { data: AppData; setData: SetData }) {
  const on = data.companionInbox?.autoApply !== false;
  const set = (value: boolean) => setData({ ...data, companionInbox: { proposals: [], resolved: [], ...data.companionInbox, autoApply: value } });
  return <label className="toggleRow"><input type="checkbox" checked={on} onChange={e => set(e.target.checked)} />
    <span>Apply sure changes automatically <small className="muted">An exact match, or an item read in full. Each can be undone.</small></span></label>;
}

/** Changes the companion made by itself, newest first, each with Undo. */
function DoneList({ data, setData }: { data: AppData; setData: SetData }) {
  const applied = [...(data.companionInbox?.applied ?? [])].reverse();
  const analysis = useGearAnalysis(applied.some(a => a.kind === 'item') ? data : null);
  if (!applied.length) return null;
  const analysed = (id: string | undefined) => id && analysis.current ? analysis.analyses.find(x => x.item.id === id) : undefined;
  return <>
    <h3>Done automatically</h3>
    <ul className="plainList companionInbox" aria-label="Changes made automatically">
      {applied.slice(0, 30).map(a => <li key={a.id} className="inboxItem">
        <p>{a.summary}</p>
        {a.kind === 'item' && analysed(a.undo.collections.gear?.added[0]) && <Verdict data={data} id={a.undo.collections.gear!.added[0]} it={analysed(a.undo.collections.gear?.added[0])!} />}
        <p className="muted">{new Date(a.at).toLocaleString()}</p>
        {!changedNothing(a) && <div className="buttonGrid"><button className="secondary" onClick={() => setData(undoApplied(data, a.id))}>Undo</button></div>}
      </li>)}
    </ul>
  </>;
}

function PendingList({ data, setData }: { data: AppData; setData: SetData }) {
  const pending = data.companionInbox?.proposals ?? [];
  const [choice, setChoice] = useState<Record<string, string>>({});
  if (!pending.length) return <p className="muted">Nothing needs you. Changes the Ally companion is not sure of appear here for you to confirm.</p>;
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
          {p.status === 'matched' && <button className="primary" onClick={() => resolve(p, 'confirm')}>{p.refresh ? 'Update' : p.existingId ? 'Yes, change it' : 'Add it'}</button>}
          {p.status === 'needs-slot' && (['Head', 'Back', 'Wrist'] as const).map(slot => <button key={slot} className="primary" onClick={() => decide(slot)}>{slot}</button>)}
          {p.status === 'ambiguous' && <><button className="primary" onClick={() => decide('new')}>Another copy</button>
            <button className="secondary" onClick={() => decide('update')}>Mine changed</button></>}
          <button className="secondary" onClick={() => resolve(p, 'dismiss')}>Dismiss</button>
        </div>
      </li>;
      return <li key={p.id} className="inboxItem">
        <p><strong>{p.summary}</strong></p>
        <p className="muted">{when}{p.status === 'not-owned' && p.kind !== 'new-item' ? ' · no matching copy in your records, so nothing will change' : ''}
          {p.status === 'ambiguous' ? (p.conditionDiffers ? ` · seen at ${p.entry.conditionPct}% condition, which no record has (condition wears down): is it this one?` : ' · more than one copy fits: choose which') : ''}</p>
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
