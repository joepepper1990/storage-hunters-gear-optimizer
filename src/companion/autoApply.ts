/**
 * Changes the companion is sure of are applied straight away, each with an Undo on the phone.
 *
 * "Sure" means the evidence names exactly one recorded copy and nothing had to be guessed:
 * - a sale, hand-in or authentication use from Item History whose name, mutations, stars and
 *   condition all match one copy (a sale toast without mutations or condition is not enough);
 * - a grade from Item History for one exactly matching copy;
 * - a new accessory or Gavel read in full from an item label or detail panel;
 * - new stats on a tooltip for the one copy they fit (after grading);
 * - an authentication result paired with one copy and one certificate stack.
 * Everything else (more than one copy fits, condition differs, slot unknown, something new that
 * still needs its panel read) stays in the review list for the owner.
 *
 * Undo stores only what the change touched: the before-copies of changed or removed records and
 * the ids of added ones, so the inventory row stays small.
 */
import type { AppData } from '../types';
import { applyProposal, RESOLVED_LIMIT, splitMutation, type CompanionProposal } from './historyChanges';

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
export function isConfident(p: CompanionProposal): boolean {
  if (p.status !== 'matched' || p.conditionDiffers || p.candidateIds.length > 1) return false;
  switch (p.kind) {
    case 'remove':
    case 'grade':
      // Item History rows carry mutations and condition; a toast does not, so it waits for Item History.
      // A certificate taken off without its result seen still needs the owner to record the roll.
      if (p.target === 'certificate') return false;
      return p.entry.source !== 'toast' && !p.entry.mutationsUnknown && p.candidateIds.length === 1
        && (p.target === 'charm' || p.entry.conditionPct !== undefined);
    case 'item': return Boolean(p.draft);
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
export function autoApply(data: AppData, now: string): AppData {
  const inbox = data.companionInbox;
  if (!inbox || inbox.autoApply === false || !inbox.proposals.length) return data;
  let next = data;
  const applied: AppliedChange[] = [], done = new Set<string>();
  for (const p of inbox.proposals) {
    if (!isConfident(p)) continue;
    let n = 0;
    const result = applyProposal(next, p, now, undefined, () => stableId(`${p.id}|${n++}`));
    if (result === next) continue; // nothing to change, or no longer safe
    applied.push({ id: p.id, summary: doneSummary(p), at: now, kind: p.kind, undo: diff(next, result) });
    done.add(p.id);
    next = result;
  }
  if (!done.size) return data;
  // "New in your inventory: open its panel" notices that an added item now covers.
  for (const p of inbox.proposals) {
    if (p.kind !== 'new-item' || done.has(p.id)) continue;
    const covered = applied.some(a => {
      const source = inbox.proposals.find(x => x.id === a.id);
      const d = source?.kind === 'item' && !source.refresh ? source.draft : undefined;
      if (!d) return false;
      const name = d.kind === 'gear' ? d.baseName : 'Gavel Trophy';
      const tags = d.kind === 'gear' ? splitMutation(d.mutation) : d.kind === 'gavel' ? d.modifiers.map(m => m.mutation) : [];
      const same = (x: string[], y: string[]) => x.map(s => s.toLowerCase()).sort().join() === y.map(s => s.toLowerCase()).sort().join();
      return name.toLowerCase() === p.entry.name.toLowerCase() && (p.entry.mutationsUnknown || same(tags, p.entry.mutations));
    });
    if (covered) done.add(p.id);
  }
  return { ...next, companionInbox: { ...inbox, proposals: inbox.proposals.filter(p => !done.has(p.id)),
    resolved: [...inbox.resolved, ...done].slice(-RESOLVED_LIMIT), applied: [...(inbox.applied ?? []), ...applied].slice(-APPLIED_LIMIT) } };
}

function doneSummary(p: CompanionProposal): string {
  // The summary without its closing question ("Remove it from your inventory?", "Update its stars? Open…").
  const s = p.summary.replace(/\s*[^.?]*\?.*$/, '').trim();
  if (p.kind === 'move') return p.summary;
  const what = p.kind === 'remove' ? 'Removed' : p.kind === 'grade' ? 'Stars updated' : p.kind === 'authenticate' ? 'Authentication recorded'
    : p.refresh ? 'Stats updated' : 'Added';
  return `${what}: ${s.replace(/^New: /, '')}`;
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
