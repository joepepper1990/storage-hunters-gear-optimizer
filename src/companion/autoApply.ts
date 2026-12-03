/**
 * Changes the companion is sure of are applied straight away, each with an Undo on the phone.
 *
 * "Sure" means the evidence names exactly one recorded copy and nothing had to be guessed:
 * - a sale, hand-in or authentication use from Item History whose name, mutations, stars and
 *   condition all match one copy (a sale toast without mutations or condition is not enough);
 * - a grade from Item History for one exactly matching copy;
 * - a new accessory or Gavel read in full from an item label or detail panel;
 * - new stats on a tooltip for the one copy they fit (after grading);
 * - an authentication result paired with one copy and one certificate stack;
 * - where an item is, when a grid or the plot shows the one copy it can be (and a placed Gavel's charm).
 * Everything else (more than one copy fits, condition differs, slot unknown, something new that
 * still needs its panel read) stays in the review list for the owner.
 *
 * Undo stores only what the change touched: the before-copies of changed or removed records and
 * the ids of added ones, so the inventory row stays small.
 */
import type { AppData } from '../types';
import { applyProposal, proposeChanges, RESOLVED_LIMIT, splitMutation, type CompanionProposal } from './historyChanges';
import type { HistoryEntry } from './itemHistory';
import { proposeSeen } from './seenChanges';

type IdKey = 'gear' | 'trophies' | 'ownedCertificates' | 'rollLog' | 'gradeObservations' | 'authModel';
const ID_KEYS: IdKey[] = ['gear', 'trophies', 'ownedCertificates', 'rollLog', 'gradeObservations', 'authModel'];
type Keyed = { id: string };

export interface CollectionChange { before: Keyed[]; added: string[] }
export interface AppliedChange {
  /** The proposal that was applied. */
  id: string;
  summary: string;
  at: string;
  kind: CompanionProposal['kind'];
  /** What undo restores, per changed collection. looseCharms is small and kept whole. */
  undo: { collections: Partial<Record<IdKey, CollectionChange>>; looseCharms?: AppData['looseCharms'] };
}

/** Changes kept for undo (newest last). */
export const APPLIED_LIMIT = 60;

/** Whether the companion may apply this proposal without asking. */
export function isConfident(p: CompanionProposal, arrival?: unknown): boolean {
  if (p.status !== 'matched' || p.conditionDiffers || p.candidateIds.length > 1 || p.confirm) return false;
  switch (p.kind) {
    case 'remove':
    case 'grade':
      // Item History rows carry mutations and condition; a toast does not, so it waits for Item History.
      // A certificate taken off without its result seen still needs the owner to record the roll.
      if (p.target === 'certificate') return false;
      return p.entry.source !== 'toast' && !p.entry.mutationsUnknown && p.candidateIds.length === 1
        && (p.target === 'charm' || p.entry.conditionPct !== undefined);
    // A label can float over an item that is not yours (an auction before it is won, another plot), so a
    // label item is added only once Item History shows it arriving (see arrivalFor). Panels and tooltips are
    // your own inventory.
    case 'item': return Boolean(p.draft) && (p.refresh || p.entry.detail !== 'Seen on an item label' || Boolean(arrival));
    case 'move': return p.candidateIds.length === 1;
    case 'authenticate': return p.candidateIds.length === 1 && Boolean(p.certificateId);
    default: return false;
  }
}

/**
 * A UUID-shaped id worked out from the proposal, so applying the same change on any device (or
 * twice) gives the same record id.
 */
export function stableId(seed: string): string {
  const parts: string[] = [];
  for (let round = 0; round < 4; round++) {
    let h = 0x811c9dc5 ^ round;
    for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    parts.push(h.toString(16).padStart(8, '0'));
  }
  const hex = parts.join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const ARRIVAL_WINDOW_MINUTES = 180;
const minutesOf = (utc: string) => Date.parse(utc.length === 17 ? utc.replace('Z', ':00Z') : utc) / 60000;
const sameTags = (x: string[], y: string[]) => x.map(s => s.toLowerCase()).sort().join() === y.map(s => s.toLowerCase()).sort().join();

/** Whether an Item History arrival ("Unloaded to inventory", "Picked up") is this item read on screen. */
function arrives(e: HistoryEntry, item: CompanionProposal, window = Infinity): boolean {
  const d = item.kind === 'item' && !item.refresh ? item.draft : undefined;
  if (!d || !ARRIVING.test(e.detail)) return false;
  const name = d.kind === 'gear' ? d.baseName : 'Gavel Trophy';
  const tags = d.kind === 'gear' ? splitMutation(d.mutation) : d.kind === 'gavel' ? d.modifiers.map(m => m.mutation) : [];
  return name.toLowerCase() === e.name.toLowerCase() && (e.mutationsUnknown || sameTags(tags, e.mutations))
    && (e.conditionPct === undefined || d.conditionPct === undefined || e.conditionPct === d.conditionPct)
    && Math.abs(minutesOf(e.utcMinute) - minutesOf(item.entry.utcMinute)) <= window;
}
const ARRIVING = /Unloaded to inventory|Picked up/i;

function diff(before: AppData, after: AppData): AppliedChange['undo'] {
  const collections: AppliedChange['undo']['collections'] = {};
  for (const key of ID_KEYS) {
    const a = (before[key] ?? []) as Keyed[], b = (after[key] ?? []) as Keyed[];
    if (a === b) continue;
    const afterById = new Map(b.map(x => [x.id, x]));
    const beforeIds = new Set(a.map(x => x.id));
    const changed = a.filter(x => afterById.get(x.id) !== x && JSON.stringify(afterById.get(x.id)) !== JSON.stringify(x));
    const added = b.filter(x => !beforeIds.has(x.id)).map(x => x.id);
    if (changed.length || added.length) collections[key] = { before: changed, added };
  }
  const charms = before.looseCharms !== after.looseCharms && JSON.stringify(before.looseCharms ?? []) !== JSON.stringify(after.looseCharms ?? []);
  return { collections, ...(charms ? { looseCharms: before.looseCharms ?? [] } : {}) };
}

/** The inbox with confident proposals applied and recorded for undo. A no-op when auto-apply is off. */
export function autoApply(data: AppData, now: string, history: Array<{ entry: HistoryEntry; count: number }> = []): AppData {
  const inbox = data.companionInbox;
  if (!inbox || inbox.autoApply === false || !inbox.proposals.length) return data;
  let next = data;
  const applied: AppliedChange[] = [], done = new Set<string>();
  // Each arrival in Item History (or its "new in your inventory" notice) confirms one label item.
  const arrivals = [...history.flatMap(({ entry, count }) => Array.from({ length: count }, (_, n) => ({ id: `${entry.key}#${n}`, entry }))),
    ...inbox.proposals.filter(n => n.kind === 'new-item' && !n.seen).map(n => ({ id: `${n.entry.key}#${n.id.split('#').pop()}`, entry: n.entry }))];
  const used = new Set<string>();
  for (const p of inbox.proposals) {
    // A sale or hand-in of a copy that was never recorded: there is nothing to change or ask.
    if (unrecordedRemoval(p)) {
      applied.push({ id: p.id, summary: doneSummary(p), at: now, kind: p.kind, undo: { collections: {} } });
      done.add(p.id);
      continue;
    }
    const arrival = p.kind === 'item' && p.entry.detail === 'Seen on an item label'
      ? arrivals.find(a => !used.has(a.id) && arrives(a.entry, p, ARRIVAL_WINDOW_MINUTES)) : undefined;
    if (!isConfident(p, arrival)) continue;
    let n = 0;
    const result = applyProposal(next, p, now, undefined, () => stableId(`${p.id}|${n++}`));
    if (result === next) continue; // nothing to change, or no longer safe
    applied.push({ id: p.id, summary: doneSummary(p), at: now, kind: p.kind, undo: diff(next, result) });
    done.add(p.id);
    if (arrival) used.add(arrival.id);
    next = result;
  }
  if (!done.size) return data;
  // "New in your inventory: open its panel" notices that an added item now covers.
  for (const p of inbox.proposals) {
    if (p.kind !== 'new-item' || done.has(p.id)) continue;
    const covered = applied.some(a => { const source = inbox.proposals.find(x => x.id === a.id); return Boolean(source) && arrives(p.entry, source!); });
    if (covered) done.add(p.id);
  }
  return { ...next, companionInbox: { ...inbox, proposals: inbox.proposals.filter(p => !done.has(p.id)),
    resolved: [...inbox.resolved, ...done].slice(-RESOLVED_LIMIT), applied: [...(inbox.applied ?? []), ...applied].slice(-APPLIED_LIMIT) } };
}

const unrecordedRemoval = (p: CompanionProposal) => p.kind === 'remove' && p.status === 'not-owned' && p.target !== 'certificate';

/** Whether an automatic change only recorded something and changed nothing (no Undo needed). */
export const changedNothing = (a: AppliedChange) => !Object.keys(a.undo.collections).length && !a.undo.looseCharms;

function doneSummary(p: CompanionProposal): string {
  // The summary without its closing question ("Remove it from your inventory?", "Update its stars? Open…").
  const s = p.summary.replace(/\s*[^.?]*\?.*$/, '').trim();
  if (p.kind === 'move' || (p.kind === 'item' && p.existingId && !p.refresh && p.status === 'matched')) return p.summary;
  if (unrecordedRemoval(p)) return `${s.replace(/\.$/, '')} (not in your records, so nothing changed).`;
  const what = p.kind === 'remove' ? 'Removed' : p.kind === 'grade' ? 'Stars updated' : p.kind === 'authenticate' ? 'Authentication recorded'
    : p.refresh ? 'Stats updated' : 'Added';
  return `${what}: ${s.replace(/^New: /, '')}`;
}

const FROM_HISTORY: ReadonlySet<CompanionProposal['kind']> = new Set(['remove', 'grade', 'new-item', 'move']);

/**
 * Re-checks waiting Item History proposals against the inventory as it is now, with the current
 * matching: one that would no longer be made (a grade already recorded, an item since removed) is
 * dropped, and one that now matches differently is replaced. Items seen in a grid or on the plot
 * are re-checked the same way. Other proposals read from the screen are kept as they are. Returns the same object when nothing changed.
 */
export function tidyInbox(data: AppData): AppData {
  const inbox = data.companionInbox;
  if (!inbox?.proposals.length) return data;
  const resolved = new Set(inbox.resolved);
  const dropped: string[] = [];
  let changed = false;
  const proposals = inbox.proposals.flatMap(p => {
    const n = Number(p.id.split('#').pop());
    if (p.seen) {
      const again = proposeSeen(data, [{ ...p.seen, seenAt: p.entry.utcMinute }], resolved).find(x => x.id === p.id);
      if (!again) { dropped.push(p.id); changed = true; return []; }
      if (JSON.stringify(again) === JSON.stringify(p)) return [p];
      changed = true;
      return [again];
    }
    if (!FROM_HISTORY.has(p.kind) || p.target === 'certificate' || !Number.isInteger(n) || n < 0) return [p];
    const fresh = proposeChanges(data, [{ entry: p.entry, count: n + 1 }], resolved).find(x => x.id === p.id);
    if (!fresh) { dropped.push(p.id); changed = true; return []; }
    if (JSON.stringify(fresh) === JSON.stringify(p)) return [p];
    changed = true;
    return [fresh];
  });
  if (!changed) return data;
  return { ...data, companionInbox: { ...inbox, proposals, resolved: [...inbox.resolved, ...dropped].slice(-RESOLVED_LIMIT) } };
}

/**
 * Puts back what one automatic change altered. Records changed again since then are restored
 * too (the undo is for "that was wrong"); a record that was removed is re-added in its place.
 */
export function undoApplied(data: AppData, id: string): AppData {
  const inbox = data.companionInbox;
  const change = inbox?.applied?.find(a => a.id === id);
  if (!inbox || !change) return data;
  let next: AppData = { ...data };
  for (const key of ID_KEYS) {
    const c = change.undo.collections[key];
    if (!c) continue;
    const added = new Set(c.added), restore = new Map(c.before.map(x => [x.id, x]));
    const current = ((next[key] ?? []) as Keyed[]).filter(x => !added.has(x.id));
    const kept = current.map(x => restore.get(x.id) ?? x);
    const present = new Set(kept.map(x => x.id));
    (next as unknown as Record<string, Keyed[]>)[key] = [...kept, ...c.before.filter(x => !present.has(x.id))];
  }
  if (change.undo.looseCharms) next.looseCharms = change.undo.looseCharms;
  next = { ...next, companionInbox: { ...inbox, applied: inbox.applied!.filter(a => a.id !== id) } };
  return next;
}
