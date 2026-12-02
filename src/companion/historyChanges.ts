/**
 * Item History → proposed inventory changes.
 *
 * The companion reads Item History (see itemHistory.ts) and turns each complete entry that
 * concerns a tracked item into a proposal the owner confirms on the phone. Nothing is applied
 * automatically. Only accessories, Gavels and charms are tracked; every other item is ignored.
 *
 * Matching an entry to an owned copy uses name, mutations, stars and condition. One match is
 * "matched"; several are "ambiguous" (the owner picks); none is "not owned". Moves between
 * inventory, storage and shelves change nothing the optimiser uses, so they are not proposed.
 */
import type { AppData, GavelCharm, GavelTrophy, GearItem } from '../types';
import type { HistoryEntry } from './itemHistory';

export type ProposalKind = 'remove' | 'grade' | 'new-item';
export type ProposalTarget = 'gear' | 'gavel' | 'charm';
export type MatchStatus = 'matched' | 'ambiguous' | 'not-owned';

export interface CompanionProposal {
  /** Stable: the history key plus an index for identical actions in the same minute. */
  id: string;
  kind: ProposalKind;
  target: ProposalTarget;
  status: MatchStatus;
  /** Owned copies that fit (one when matched). Charms are identified by type and value. */
  candidateIds: string[];
  /** For a grade proposal, the stars the item was returned with. */
  stars?: number;
  /** One plain line for the review list. */
  summary: string;
  entry: HistoryEntry;
}

const REMOVING = (e: HistoryEntry) =>
  e.action === 'Sold' || e.action === 'Handed in' || (e.action === 'Used' && /authentication/i.test(e.detail));
const ARRIVING = (e: HistoryEntry) => /Unloaded to inventory|Picked up/i.test(e.detail);
const GRADED = (e: HistoryEntry) => /Returned from grading/i.test(e.detail) && e.stars !== undefined;

const lower = (s: string) => s.trim().toLowerCase();
const tagSet = (tags: string[]) => tags.map(lower).filter(t => t && t !== 'none').sort().join('+');
const gearTags = (g: GearItem) => tagSet((g.mutation ?? '').split('+'));
const charmType = (name: string) => /^(Clover|Mosaic|Moon|Diamond|Magnifier|Star) Charm$/i.exec(name.trim())?.[1];
const charmId = (c: GavelCharm, i: number) => `charm:${i}:${c.type}:${c.value}`;

function fits(entry: HistoryEntry, stars: number | undefined, condition: number | undefined, checkStars: boolean): boolean {
  if (checkStars && entry.stars !== undefined && stars !== undefined && entry.stars !== stars) return false;
  if (entry.conditionPct !== undefined && condition !== undefined && entry.conditionPct !== condition) return false;
  return true;
}

function status(ids: string[]): MatchStatus {
  return ids.length === 1 ? 'matched' : ids.length > 1 ? 'ambiguous' : 'not-owned';
}

function describe(e: HistoryEntry): string {
  const tags = e.mutations.length ? `[${e.mutations.join('] [')}] ` : '';
  return `${tags}${e.name}`;
}

function money(v: number | undefined): string {
  return v === undefined ? '' : ` for $${v.toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

/**
 * Identity of the real-world action behind an entry. A sale is identified by item name and exact
 * price, so the toast seen while playing and the Item History row read later are the same proposal.
 */
export function proposalBase(e: HistoryEntry): string {
  if (e.action === 'Sold' && e.price !== undefined) return `sale|${lower(e.name).replace(/\s+/g, '')}|${e.price.toFixed(2)}`;
  return e.key;
}

/** Proposals for entries not yet resolved. `resolved` holds ids the owner confirmed or dismissed. */
export function proposeChanges(data: AppData, entries: Array<{ entry: HistoryEntry; count: number }>, resolved: ReadonlySet<string> = new Set()): CompanionProposal[] {
  const out: CompanionProposal[] = [];
  const gearNames = new Set(data.gear.map(g => lower(g.baseName)));
  for (const { entry: e, count } of entries) {
    if (e.issues.length) continue;
    const kind: ProposalKind | undefined = REMOVING(e) ? 'remove' : GRADED(e) ? 'grade' : ARRIVING(e) ? 'new-item' : undefined;
    if (!kind) continue;

    let target: ProposalTarget, candidates: string[];
    const charm = charmType(e.name);
    if (lower(e.name) === 'gavel trophy') {
      target = 'gavel';
      const tags = tagSet(e.mutations);
      candidates = data.trophies.filter((t: GavelTrophy) => (e.mutationsUnknown || tagSet(t.modifiers.map(m => m.mutation)) === tags)
        && fits(e, t.gradeStars, t.conditionPct, kind !== 'grade')).map(t => t.id);
    } else if (charm) {
      target = 'charm';
      candidates = (data.looseCharms ?? []).map((c, i) => ({ c, i })).filter(({ c }) => lower(c.type) === lower(charm)).map(({ c, i }) => charmId(c, i));
    } else if (gearNames.has(lower(e.name))) {
      target = 'gear';
      const tags = tagSet(e.mutations);
      candidates = data.gear.filter(g => lower(g.baseName) === lower(e.name) && (e.mutationsUnknown || gearTags(g) === tags)
        && fits(e, g.gradeStars, g.conditionPct, kind !== 'grade')).map(g => g.id);
    } else continue; // not an accessory, Gavel or charm this inventory knows

    for (let n = 0; n < count; n++) {
      const id = `${proposalBase(e)}#${n}`;
      if (resolved.has(id)) continue;
      const name = describe(e);
      const summary = kind === 'remove' ? `${name}: ${e.action === 'Sold' ? `sold${money(e.price)}` : e.detail.toLowerCase()}. Remove it from your inventory?`
        : kind === 'grade' ? `${name}: returned from grading at ${e.stars}★. Update its stars? Open its panel in game so its new stats can be read.`
        : `${name}: new in your inventory. Open its panel in game so its stats can be read.`;
      // A new copy is "not owned" by definition; a known name only means it is tracked.
      const st = kind === 'new-item' ? 'not-owned' : status(candidates);
      out.push({ id, kind, target, status: st, candidateIds: kind === 'new-item' ? [] : candidates, ...(kind === 'grade' ? { stars: e.stars } : {}), summary, entry: e });
    }
  }
  return out;
}

/**
 * Applies one confirmed proposal. `chosenId` picks the copy when the match was ambiguous.
 * Returns the data unchanged when the proposal cannot be applied safely (nothing to change, or
 * the chosen copy is not one of the candidates).
 */
export function applyProposal(data: AppData, p: CompanionProposal, now: string, chosenId?: string): AppData {
  if (p.kind === 'new-item') return data; // details come from reading the item's panel
  const id = chosenId ?? (p.status === 'matched' ? p.candidateIds[0] : undefined);
  if (!id || !p.candidateIds.includes(id)) return data;
  if (p.target === 'gear') {
    if (!data.gear.some(g => g.id === id)) return data;
    if (p.kind === 'remove') return { ...data, gear: data.gear.filter(g => g.id !== id) };
    return { ...data, gear: data.gear.map(g => g.id === id ? { ...g, gradeStars: p.stars, updatedAt: now,
      reviewNotes: [g.reviewNotes, `Regraded to ${p.stars}★ (Item History ${p.entry.utcMinute}); stats not yet re-read.`].filter(Boolean).join(' ') } : g) };
  }
  if (p.target === 'gavel') {
    if (!data.trophies.some(t => t.id === id)) return data;
    if (p.kind === 'remove') return { ...data, trophies: data.trophies.filter(t => t.id !== id) };
    return { ...data, trophies: data.trophies.map(t => t.id === id ? { ...t, gradeStars: p.stars, updatedAt: now } : t) };
  }
  if (p.kind !== 'remove') return data;
  const charms = data.looseCharms ?? [];
  const index = charms.findIndex((c, i) => charmId(c, i) === id);
  return index < 0 ? data : { ...data, looseCharms: charms.filter((_, i) => i !== index) };
}

/** Most recent resolved ids kept, so a re-read Item History never re-proposes them. */
export const RESOLVED_LIMIT = 5000;

/** Adds new proposals to the data's inbox, skipping ones already pending or resolved. */
export function addToInbox(data: AppData, proposals: CompanionProposal[]): AppData {
  const inbox = data.companionInbox ?? { proposals: [], resolved: [] };
  const resolved = new Set(inbox.resolved);
  const rank = (p: CompanionProposal) => (p.status === 'matched' ? 2 : p.status === 'ambiguous' ? 1 : 0) + (p.entry.mutationsUnknown ? 0 : 0.5);
  let changed = false;
  const pending = new Map(inbox.proposals.map(p => [p.id, p]));
  for (const p of proposals) {
    if (resolved.has(p.id)) continue;
    const have = pending.get(p.id);
    // The same action read again with more detail (Item History after a toast) replaces the vaguer pending copy.
    if (!have || rank(p) > rank(have)) { pending.set(p.id, p); changed = true; }
  }
  return changed ? { ...data, companionInbox: { ...inbox, proposals: [...pending.values()] } } : data;
}

/**
 * Confirms or dismisses one pending proposal. Confirming applies it (see applyProposal); if it
 * cannot be applied (ambiguous without a choice, or the copy is gone) the proposal stays pending.
 */
export function resolveProposal(data: AppData, id: string, outcome: 'confirm' | 'dismiss', now: string, chosenId?: string): AppData {
  const inbox = data.companionInbox;
  const proposal = inbox?.proposals.find(p => p.id === id);
  if (!inbox || !proposal) return data;
  let next = data;
  if (outcome === 'confirm' && proposal.kind !== 'new-item') {
    next = applyProposal(data, proposal, now, chosenId);
    if (next === data) return data;
  }
  return { ...next, companionInbox: { proposals: inbox.proposals.filter(p => p.id !== id), resolved: [...inbox.resolved, id].slice(-RESOLVED_LIMIT) } };
}
