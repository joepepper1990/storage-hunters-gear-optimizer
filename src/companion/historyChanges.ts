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
import type { AppData, GavelCharm, GavelTrophy, GearItem, ItemLocation, OwnedCertificate, Slot } from '../types';
import { applyRecordedCertificateRoll, applyRollToItem, authModelTypeForOwnedCertificate, buildRecordedRoll } from '../engine/certificateRolls';
import { plausibleRoll, type AuthResult } from './authResults';
import type { PanelScan } from '../scanner/panel';
import { applyDraft, charmName, knownSlots, matchDraft } from '../data/screenshotImport';
import { generateGearName } from '../naming';
import { snapName, type ScreenItem } from './screenReads';
import { KNOWN_TAGS, type HistoryEntry } from './itemHistory';
import type { SeenItem } from './gridReads';

export type ProposalKind = 'remove' | 'grade' | 'new-item' | 'item' | 'authenticate' | 'move';
export type ProposalTarget = 'gear' | 'gavel' | 'charm' | 'certificate';
/** For an 'item' (read from a label or panel): matched = new, ambiguous = like one already recorded, needs-slot = slot unknown. */
export type MatchStatus = 'matched' | 'ambiguous' | 'not-owned' | 'needs-slot';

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
  /** For an 'item': the item as read, in the website's screenshot-import form. */
  draft?: PanelScan;
  /** For an 'item' like one already recorded: that record and what would change. */
  existingId?: string;
  changes?: string[];
  /** A tooltip showed new stats for a recorded item (after grading): only its stats change. */
  refresh?: boolean;
  /** Matches one recorded item but changes something the screen may have misread: the owner confirms it. */
  confirm?: boolean;
  /**
   * The copies fit by name, mutation and stars but not by condition (condition wears down over
   * time, so the record may be older): the owner confirms which copy, nothing is automatic.
   */
  conditionDiffers?: boolean;
  /** For 'move': where the item went, and its condition after washing. */
  location?: ItemLocation;
  newCondition?: number;
  /** For a 'move' of a placed Gavel: the charm its tooltip shows. */
  newCharm?: GavelCharm;
  /** Seen in a grid or on the plot (not Item History): re-checked from this, see seenChanges.ts. */
  seen?: SeenItem;
  /** For 'authenticate': the result read on screen, and the certificate stack to take one from. */
  auth?: { effect: string; value: number; certificateType: OwnedCertificate['type'] };
  certificateId?: string;
}

const REMOVING = (e: HistoryEntry) =>
  e.action === 'Sold' || e.action === 'Handed in' || (e.action === 'Used' && /authentication/i.test(e.detail));
const ARRIVING = (e: HistoryEntry) => /Unloaded to inventory|Picked up/i.test(e.detail);
/** Where an Item History action puts an item (moves only change where it is, never what it is). */
export function locationAfter(e: HistoryEntry): ItemLocation | undefined {
  if (/Moved to storage box/i.test(e.detail)) return 'storage';
  if (/Moved to Lost/i.test(e.detail)) return 'lost-found';
  if (/Listed on shelf/i.test(e.detail)) return 'shelf';
  if (/Returned from (storage box|washing)|Picked up from plot/i.test(e.detail)) return 'inventory';
  return undefined;
}
const WASHED = (e: HistoryEntry) => /Returned from washing/i.test(e.detail);
const LOCATION_WORDS: Record<ItemLocation, string> = { inventory: 'back in your inventory', storage: 'moved to a storage box', shelf: 'listed on your shelf', 'lost-found': 'moved to Lost & Found', plot: 'placed on your plot' };
const GRADED = (e: HistoryEntry) => /Returned from grading/i.test(e.detail) && e.stars !== undefined;

const lower = (s: string) => s.trim().toLowerCase();
const tagSet = (tags: string[]) => tags.map(lower).filter(t => t && t !== 'none').sort().join('+');
/**
 * A recorded mutation as separate tags. Records use "+", ";" or plain spaces between tags
 * ("Gold + Sapphire", "Secret; Silver; Mint", "Firefly Spotless"); two-word tags such as
 * "Whipped Cream" are kept together.
 */
export function splitMutation(mutation: string | undefined): string[] {
  const known = new Map(KNOWN_TAGS.map(t => [lower(t), t]));
  const out: string[] = [];
  for (const part of (mutation ?? '').split(/[+;,]/).map(s => s.trim()).filter(Boolean)) {
    if (known.has(lower(part))) { out.push(known.get(lower(part))!); continue; }
    const words = part.split(/\s+/);
    for (let i = 0; i < words.length; i++) {
      const two = i + 1 < words.length ? lower(`${words[i]} ${words[i + 1]}`) : '';
      if (two && known.has(two)) { out.push(known.get(two)!); i++; } else out.push(words[i]);
    }
  }
  return out.filter(t => lower(t) !== 'none');
}
const gearTags = (g: GearItem) => tagSet(splitMutation(g.mutation));
const charmType = (name: string) => /^(Clover|Mosaic|Moon|Diamond|Magnifier|Star|Stopwatch) Charm$/i.exec(name.trim())?.[1];
const charmId = (c: GavelCharm, i: number) => `charm:${i}:${c.type}:${c.value}`;

/**
 * The stars an entry shows. Item History prints "N Star" on the same line as the condition, so a row
 * whose condition was read without any star text is an ungraded item. A toast shows neither.
 */
const starsShown = (e: HistoryEntry) => e.stars ?? (e.source !== 'toast' && e.conditionPct !== undefined ? 0 : undefined);

function fits(entry: HistoryEntry, stars: number | undefined, condition: number | undefined, checkStars: boolean): boolean {
  const shown = starsShown(entry);
  if (checkStars && shown !== undefined && stars !== undefined && shown !== stars) return false;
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

const CERTIFICATE_TYPES: OwnedCertificate['type'][] = ['Wooden Certificate of Authenticity', 'Ripped Certificate of Authenticity',
  'Premium Certificate of Authenticity', 'Limited Certificate of Authenticity', 'Certificate of Clownticity', 'Thanksgiving Certificate of Authenticity'];
export const certificateType = (name: string) => CERTIFICATE_TYPES.find(t => t.toLowerCase() === name.trim().toLowerCase());
const minutes = (utcMinute: string) => Date.parse(utcMinute.replace('Z', ':00Z')) / 60000;
const certName = (t: string) => t.replace(' Certificate of Authenticity', ' certificate').replace('Certificate of Clownticity', 'Clownticity certificate');

/**
 * A certificate "Used to authenticate <item>" in Item History. With the result read on screen
 * within two minutes (one reading, plausible for that certificate), it becomes "update the item's
 * authentication, take one certificate off and log the roll"; without one, just "take one off".
 */
export function proposeAuthentications(data: AppData, entries: Array<{ entry: HistoryEntry; count: number }>, results: Array<AuthResult & { seenAt: string }>,
  resolved: ReadonlySet<string> = new Set()): CompanionProposal[] {
  const out: CompanionProposal[] = [];
  for (const { entry: e, count } of entries) {
    const type = certificateType(e.name);
    const target = /Used to authenticate (.+)$/i.exec(e.detail)?.[1]?.trim();
    if (!type || e.action !== 'Used' || !target || e.issues.length) continue;
    const stacks = data.ownedCertificates.filter(c => c.type === type && c.quantity > 0 && (e.stars === undefined || (c.gradeStars ?? 0) === e.stars));
    const at = minutes(e.utcMinute);
    const seen = results.filter(r => Math.abs(minutes(r.seenAt) - at) <= 2 && plausibleRoll(type, r.effect, r.value));
    const distinct = [...new Map(seen.map(r => [`${r.effect}|${r.value}`, r])).values()];
    const copies = data.gear.filter(g => g.baseName.toLowerCase() === target.toLowerCase()).map(g => g.id);
    const stars = e.stars ? ` (${e.stars}★)` : '';
    for (let n = 0; n < count; n++) {
      const id = `${proposalBase(e)}#${n}`;
      if (resolved.has(id)) continue;
      if (distinct.length === 1 && n === 0) {
        const r = distinct[0];
        out.push({ id, kind: 'authenticate', target: 'gear', status: status(copies), candidateIds: copies, entry: e,
          auth: { effect: r.effect, value: r.value, certificateType: type }, ...(stacks.length === 1 ? { certificateId: stacks[0].id } : {}),
          summary: `${target} authenticated with a ${certName(type)}${stars}: ${r.value > 0 ? '+' : ''}${r.value}% ${r.effect}. ` +
            (stacks.length === 1 ? `Update its authentication, take one ${certName(type)} off and log the roll?` : 'Update its authentication? (No single matching certificate is recorded, so none is taken off.)') });
      } else {
        out.push({ id, kind: 'remove', target: 'certificate', status: status(stacks.map(s => s.id)), candidateIds: stacks.map(s => s.id), entry: e,
          summary: `${certName(type)[0].toUpperCase()}${certName(type).slice(1)}${stars} used to authenticate ${target}. Take one off your certificates? ` +
            (distinct.length > 1 ? 'The result was read in more than one way, so record it on the Certificates screen.' : 'Its result was not seen, so record it on the Certificates screen.') });
      }
    }
  }
  return out;
}

/** Proposals for entries not yet resolved. `resolved` holds ids the owner confirmed or dismissed. */
export function proposeChanges(data: AppData, entries: Array<{ entry: HistoryEntry; count: number }>, resolved: ReadonlySet<string> = new Set()): CompanionProposal[] {
  const out: CompanionProposal[] = [];
  const gearNames = new Set(data.gear.map(g => lower(g.baseName)));
  for (const { entry: e, count } of entries) {
    if (e.issues.length) continue;
    let kind: ProposalKind | undefined = REMOVING(e) ? 'remove' : GRADED(e) ? 'grade' : ARRIVING(e) ? 'new-item' : locationAfter(e) ? 'move' : undefined;
    if (!kind) continue;

    let target: ProposalTarget, candidates: string[];
    let conditionOf: (id: string) => number | undefined = () => undefined;
    let locationOf: (id: string) => ItemLocation | undefined = () => undefined;
    const charm = charmType(e.name);
    if (lower(e.name) === 'gavel trophy') {
      target = 'gavel';
      const tags = tagSet(e.mutations);
      candidates = data.trophies.filter((t: GavelTrophy) => (e.mutationsUnknown || tagSet(t.modifiers.map(m => m.mutation)) === tags)
        && fits(e, t.gradeStars, undefined, kind !== 'grade')).map(t => t.id);
      locationOf = id => data.trophies.find(t => t.id === id)?.location;
      conditionOf = id => data.trophies.find(t => t.id === id)?.conditionPct;
    } else if (charm) {
      target = 'charm';
      candidates = (data.looseCharms ?? []).map((c, i) => ({ c, i })).filter(({ c }) => lower(c.type) === lower(charm)).map(({ c, i }) => charmId(c, i));
    } else if (gearNames.has(lower(e.name))) {
      target = 'gear';
      const tags = tagSet(e.mutations);
      candidates = data.gear.filter(g => lower(g.baseName) === lower(e.name) && (e.mutationsUnknown || gearTags(g) === tags)
        && fits(e, g.gradeStars, undefined, kind !== 'grade')).map(g => g.id);
      locationOf = id => data.gear.find(g => g.id === id)?.location;
      conditionOf = id => data.gear.find(g => g.id === id)?.conditionPct;
    } else continue; // not an accessory, Gavel or charm this inventory knows
    // A plot pickup of an item already recorded (same condition) is a move back to the inventory, not a new item.
    if (kind === 'new-item' && /Picked up from plot/i.test(e.detail) && e.conditionPct !== undefined
      && candidates.some(id => conditionOf(id) === e.conditionPct)) kind = 'move';
    if (kind === 'move') {
      // Washing raises condition, so the washed copy is one recorded at or below the new condition.
      const fitting = candidates.filter(id => { const c = conditionOf(id); return WASHED(e) ? c === undefined || e.conditionPct === undefined || c <= e.conditionPct : c === e.conditionPct; });
      const to = locationAfter(e)!;
      // Identical copies are interchangeable: move one that is not already there. Unclear moves are not worth asking about.
      const movable = fitting.filter(id => (locationOf(id) ?? 'inventory') !== to || (WASHED(e) && conditionOf(id) !== e.conditionPct));
      if (target === 'charm' || !movable.length || e.conditionPct === undefined || e.mutationsUnknown) continue;
      for (let n = 0; n < count; n++) {
        const id = `${proposalBase(e)}#${n}`;
        if (resolved.has(id) || !movable[n]) continue;
        out.push({ id, kind: 'move', target, status: 'matched', candidateIds: [movable[n]], location: to, ...(WASHED(e) ? { newCondition: e.conditionPct } : {}), entry: e,
          summary: `${describe(e)}: ${WASHED(e) ? `washed, now ${e.conditionPct}% condition` : LOCATION_WORDS[to]}.` });
      }
      continue;
    }
    // Same condition is the sure match. Otherwise the copies that fit by name, mutation and stars are
    // offered for the owner to confirm, since condition wears down after it was recorded. Condition
    // only goes up by washing (recorded from Item History), so a copy recorded lower is another item.
    let conditionDiffers = false;
    if (kind !== 'new-item' && e.conditionPct !== undefined && candidates.length) {
      const exact = candidates.filter(id => { const c = conditionOf(id); return c === undefined || c === e.conditionPct; });
      if (exact.length) candidates = exact;
      else { candidates = candidates.filter(id => conditionOf(id)! > e.conditionPct!); conditionDiffers = candidates.length > 0; }
    }
    // Already recorded at these stars (graded by hand): nothing to change.
    if (kind === 'grade' && target === 'gear' && candidates.length === 1 && data.gear.find(g => g.id === candidates[0])?.gradeStars === e.stars) continue;

    for (let n = 0; n < count; n++) {
      const id = `${proposalBase(e)}#${n}`;
      if (resolved.has(id)) continue;
      const name = describe(e);
      const summary = kind === 'remove' ? `${name}: ${e.action === 'Sold' ? `sold${money(e.price)}` : e.detail.toLowerCase()}. Remove it from your inventory?`
        : kind === 'grade' ? `${name}: returned from grading at ${e.stars}★. Update its stars? Open its panel in game so its new stats can be read.`
        : `${name}: new in your inventory. Open its panel in game so its stats can be read.`;
      // A new copy is "not owned" by definition; a known name only means it is tracked.
      const st = kind === 'new-item' ? 'not-owned' : conditionDiffers ? 'ambiguous' : status(candidates);
      out.push({ id, kind, target, status: st, candidateIds: kind === 'new-item' ? [] : candidates, ...(kind === 'grade' ? { stars: e.stars } : {}),
        ...(conditionDiffers ? { conditionDiffers: true } : {}), summary, entry: e });
    }
  }
  return out;
}

/**
 * Applies one confirmed proposal. `chosenId` picks the copy when the match was ambiguous.
 * Returns the data unchanged when the proposal cannot be applied safely (nothing to change, or
 * the chosen copy is not one of the candidates).
 */
export function applyProposal(data: AppData, p: CompanionProposal, now: string, chosenId?: string, makeId: () => string = () => crypto.randomUUID()): AppData {
  if (p.kind === 'new-item') return data; // details come from reading the item's panel
  if (p.kind === 'authenticate') return applyAuthentication(data, p, now, chosenId, makeId);
  if (p.target === 'certificate' && p.kind !== 'item') {
    const id = chosenId ?? (p.status === 'matched' ? p.candidateIds[0] : undefined);
    if (!id || !p.candidateIds.includes(id) || !data.ownedCertificates.some(c => c.id === id && c.quantity > 0)) return data;
    return { ...data, ownedCertificates: data.ownedCertificates.map(c => c.id === id ? { ...c, quantity: c.quantity - 1 } : c) };
  }
  if (p.kind === 'item') return applyItem(data, p, now, chosenId, makeId);
  if (p.kind === 'move') {
    const id = p.candidateIds[0], at = { location: p.location, ...(p.newCondition !== undefined ? { conditionPct: p.newCondition } : {}), updatedAt: now };
    if (p.target === 'gavel' && p.newCharm && data.trophies.some(t => t.id === id)) return { ...data, trophies: data.trophies.map(t => t.id === id ? { ...t, ...at, charm: p.newCharm } : t) };
    if (p.target === 'gear' && data.gear.some(g => g.id === id)) return { ...data, gear: data.gear.map(g => g.id === id ? { ...g, ...at } : g) };
    if (p.target === 'gavel' && data.trophies.some(t => t.id === id)) return { ...data, trophies: data.trophies.map(t => t.id === id ? { ...t, ...at } : t) };
    return data;
  }
  const id = chosenId ?? (p.status === 'matched' ? p.candidateIds[0] : undefined);
  if (!id || !p.candidateIds.includes(id)) return data;
  if (p.target === 'gear') {
    if (!data.gear.some(g => g.id === id)) return data;
    if (p.kind === 'remove') return { ...data, gear: data.gear.filter(g => g.id !== id) };
    return { ...data, gear: data.gear.map(g => g.id === id ? { ...g, gradeStars: p.stars, updatedAt: now,
      reviewNotes: [g.reviewNotes, `Regraded from ${g.gradeStars ?? 0}★ to ${p.stars}★ (Item History ${p.entry.utcMinute}); stats not yet re-read.`].filter(Boolean).join(' ') } : g) };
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

const pct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}%`;
const STAT_LABEL: Record<string, string> = { luck: 'Luck', energy: 'Energy Drink Time', tip: 'Tip Chance', walk: 'Walkspeed', vehicle: 'Vehicle Speed',
  recovery: 'Bid Recovery', zone: 'Bid Zone Width', arrowReduction: 'Bid Arrow reduction', npc: 'NPC Offers Bonus' };

/** "−28% Bid Arrow Speed · +19% Energy Drink Time" style summary of a read item. */
export function describeDraft(d: PanelScan): string {
  if (d.kind === 'gavel') return d.modifiers.map(m => `${m.mutation} +${m.boostPct}%`).join(' · ');
  if (d.kind !== 'gear') return '';
  const stats = Object.entries(d.stats).filter(([, v]) => v !== 0).map(([k, v]) => `${pct(v)} ${STAT_LABEL[k] ?? k}`);
  if (d.authentication.kind !== 'None' && d.authentication.effect) stats.push(`${d.authentication.effect} ${d.authentication.value}%`);
  return stats.join(' · ');
}

/** Identity of a read item: the same item seen again on another frame or day gives the same id. */
export function screenItemKey(item: ScreenItem): string {
  const d = item.draft;
  if (d.kind === 'gear' && item.source === 'tooltip') return `item|tooltip|${d.baseName.toLowerCase()}|${Object.values(d.stats).join(',')}|${d.authentication.effect}:${d.authentication.value}`;
  if (d.kind === 'gear') return `item|gear|${d.baseName.toLowerCase()}|${d.mutation}|${d.conditionPct ?? ''}|${Object.values(d.stats).join(',')}|${d.authentication.effect}:${d.authentication.value}`;
  if (d.kind === 'gavel') return `item|gavel|${d.modifiers.map(m => `${m.mutation}:${m.boostPct}`).sort().join(',')}|${d.conditionPct ?? ''}|${d.stars}`;
  if (d.kind === 'certificate') return `item|certificate|${d.type}|${d.mutation ?? ''}|${d.stars}|${d.conditionPct ?? ''}|${item.value ?? ''}`;
  return `item|other|${JSON.stringify(d)}`;
}

/**
 * Proposals for accessories and Gavels read from item labels and detail panels. A new item is
 * offered to add; one that differs from a recorded copy is offered as "another copy or this one
 * changed?"; one already recorded exactly is skipped.
 */
export function proposeScreenItems(data: AppData, items: Array<ScreenItem & { seenAt: string }>): CompanionProposal[] {
  const out: CompanionProposal[] = [];
  const slots = knownSlots(data), names = data.gear.map(g => g.baseName);
  for (const item of items) {
    let d = item.draft;
    if (d?.kind === 'certificate' && item.source === 'panel') { const c = proposeCertificate(data, item); if (c) out.push(c); continue; }
    if (!d || (d.kind !== 'gear' && d.kind !== 'gavel')) continue;
    const id = screenItemKey(item);
    if (item.source === 'tooltip') { const r = proposeStatRefresh(data, item, names); if (r) out.push(r); continue; }
    // A label read before the companion had the inventory: use the known name and slot now.
    if (d.kind === 'gear') {
      const baseName = snapName(d.baseName, names);
      d = { ...d, baseName, slot: d.slot ?? slots.get(baseName.toLowerCase()) };
    }
    let match = d.kind === 'gear' && !d.slot ? undefined : matchDraft(data, d);
    // A label never shows the grade. When it matches a recorded copy, keep that copy's stars rather
    // than reporting "Stars: 2 → 0" or resetting them (fresh auction pickups are ungraded, so a new copy keeps 0).
    if (d.kind === 'gear' && item.source === 'label' && match?.status === 'update') {
      const found = data.gear.find(g => g.id === (match as { id: string }).id);
      d = { ...d, stars: found?.gradeStars ?? 0 };
      match = matchDraft(data, d);
    }
    const name = d.kind === 'gear' ? `${d.mutation && d.mutation !== 'None' ? `[${d.mutation.split(' + ').join('] [')}] ` : ''}${d.baseName}` : 'Gavel Trophy';
    const facts = [d.kind === 'gear' && d.stars ? `${d.stars}★` : d.kind === 'gavel' ? `${d.stars}★` : undefined,
      d.conditionPct !== undefined ? `${d.conditionPct}% condition` : undefined].filter(Boolean).join(', ');
    const entry: HistoryEntry = { key: id, utcMinute: item.seenAt, name: d.kind === 'gear' ? d.baseName : 'Gavel Trophy',
      mutations: d.kind === 'gear' ? (d.mutation === 'None' ? [] : d.mutation.split(' + ')) : d.modifiers.map(m => m.mutation),
      action: 'Updated', detail: item.source === 'label' ? 'Seen on an item label' : 'Seen in your inventory', issues: [], source: 'history' };
    const base = { id, kind: 'item' as const, target: d.kind, candidateIds: [] as string[], entry, draft: d };
    const line = `${name}${facts ? ` (${facts})` : ''}: ${describeDraft(d)}`;
    if (d.kind === 'gear' && !d.slot) { out.push({ ...base, status: 'needs-slot', summary: `New: ${line}. Which slot is it?` }); continue; }
    if (!match || match.status === 'invalid' || match.status === 'add-one') continue;
    if (match.status === 'new') { out.push({ ...base, status: 'matched', summary: `New: ${line}. Add it to your inventory?` }); continue; }
    if (!match.changes.length) continue; // already recorded exactly
    // A Gavel is known by its exact boosts, so one whose only difference is the charm beside its panel is that Gavel with a new charm.
    if (d.kind === 'gavel' && d.charm && match.changes.every(c => c.startsWith('Charm:'))) {
      const was = data.trophies.find(t => t.id === match.id)?.charm;
      out.push({ ...base, id: `${id}|charm|${charmName(d.charm)}|${item.seenAt.slice(0, 13)}`, status: 'matched', existingId: match.id, candidateIds: [match.id], changes: match.changes,
        summary: `${match.name}: now has a ${charmName(d.charm)} charm${was ? ` (was ${charmName(was)})` : ''}.` });
      continue;
    }
    // No charm beside the panel: the recorded charm probably came off, but a missed read looks the same, so the owner confirms.
    if (d.kind === 'gavel' && d.noCharm && match.changes.every(c => c.startsWith('Charm:'))) {
      const was = data.trophies.find(t => t.id === match.id)?.charm;
      out.push({ ...base, id: `${id}|charm|none|${item.seenAt.slice(0, 13)}`, status: 'matched', confirm: true, existingId: match.id, candidateIds: [match.id], changes: match.changes,
        summary: `${match.name}: its panel shows no charm. Remove the ${was ? charmName(was) : ''} charm from its record?` });
      continue;
    }
    out.push({ ...base, status: 'ambiguous', existingId: match.id, changes: match.changes,
      summary: `${line}. This looks like a ${match.name} you already have (${match.changes.join('; ')}). Is it another copy, or has yours changed?` });
  }
  return out;
}

/**
 * A certificate's detail panel. Certificates are recorded as stacks, so seeing one again cannot
 * tell a new copy from a known one: only a type and grade with no recorded stack at all is added.
 */
function proposeCertificate(data: AppData, item: ScreenItem & { seenAt: string }): CompanionProposal | undefined {
  const d = item.draft;
  if (d.kind !== 'certificate') return undefined;
  const known = data.ownedCertificates.some(c => c.type === d.type && (c.gradeStars ?? 0) === d.stars && c.quantity > 0 && (c.mutation ?? undefined) === (d.mutation ?? undefined));
  if (known) return undefined;
  const id = screenItemKey(item);
  const name = `${certName(d.type)}${d.mutation ? ` [${d.mutation}]` : ''}`;
  const facts = [`${d.stars}★`, d.conditionPct !== undefined ? `${d.conditionPct}% condition` : undefined].filter(Boolean).join(', ');
  const entry: HistoryEntry = { key: id, utcMinute: item.seenAt, name: d.type, mutations: d.mutation ? d.mutation.split(' + ') : [], ...(d.stars ? { stars: d.stars } : {}),
    action: 'Updated', detail: 'Seen in your inventory', issues: [], source: 'history', ...(d.conditionPct !== undefined ? { conditionPct: d.conditionPct } : {}) };
  return { id, kind: 'item', target: 'certificate', status: 'matched', candidateIds: [], entry, draft: d,
    summary: `New: ${name[0].toUpperCase()}${name.slice(1)} (${facts}). Add it to your certificates?` };
}

const STAT_KEYS = ['luck', 'energy', 'tip', 'walk', 'vehicle', 'recovery', 'zone', 'arrowReduction', 'npc'] as const;

/**
 * A tooltip whose stats differ from the one recorded copy that fits by a single common factor
 * (as grading does) becomes "stats changed, update them?". Nothing is proposed when a recorded
 * copy already shows exactly these stats, when the change is not one common factor, or when
 * more than one copy could be the one.
 */
function proposeStatRefresh(data: AppData, item: ScreenItem & { seenAt: string }, names: string[]): CompanionProposal | undefined {
  const d = item.draft;
  if (d.kind !== 'gear') return undefined;
  const baseName = snapName(d.baseName, names);
  const keys = STAT_KEYS.filter(k => d.stats[k] !== 0);
  const effect = (e: string) => e.toLowerCase().replace(/\s+/g, '');
  const copies = data.gear.filter(g => g.baseName.toLowerCase() === baseName.toLowerCase()
    && (!item.mutationHint || (g.mutation ?? '').toLowerCase().includes(item.mutationHint.toLowerCase()))
    && STAT_KEYS.filter(k => (g.stats[k] ?? 0) !== 0).join() === keys.join()
    && effect(g.authenticated ? g.authentication.effect : '') === effect(d.authentication.effect));
  if (copies.some(g => keys.every(k => Math.abs(g.stats[k] - d.stats[k]) < 1e-6))) return undefined; // recorded exactly
  const fits = copies.filter(g => {
    const ratios = keys.map(k => d.stats[k] / g.stats[k]);
    const r = ratios.slice().sort((a, b) => a - b)[ratios.length >> 1];
    return r > 0.5 && r < 2.5 && ratios.every(x => x > 0) && keys.every(k => Math.abs(d.stats[k] - g.stats[k] * r) <= Math.max(0.6, Math.abs(d.stats[k]) * 0.03));
  });
  if (fits.length !== 1) return undefined;
  const g = fits[0];
  const changes = keys.filter(k => Math.abs(g.stats[k] - d.stats[k]) >= 1e-6).map(k => `${STAT_LABEL[k]} ${pct(g.stats[k])} → ${pct(d.stats[k])}`);
  const entry: HistoryEntry = { key: screenItemKey(item), utcMinute: item.seenAt, name: baseName, mutations: [], action: 'Updated', detail: 'Seen in an inventory tooltip', issues: [], source: 'history' };
  return { id: `${screenItemKey(item)}|${g.id}`, kind: 'item', target: 'gear', status: 'matched', candidateIds: [g.id], existingId: g.id, refresh: true, changes,
    draft: { ...d, baseName, slot: g.slot }, entry,
    summary: `${baseName}${g.gradeStars ? ` (${g.gradeStars}★)` : ''}: stats changed, as after grading (${changes.join('; ')}). Update them?` };
}

function applyAuthentication(data: AppData, p: CompanionProposal, now: string, chosenId: string | undefined, makeId: () => string): AppData {
  const id = chosenId ?? (p.status === 'matched' ? p.candidateIds[0] : undefined);
  const item = data.gear.find(g => g.id === id);
  if (!item || !p.auth || !p.candidateIds.includes(item.id)) return data;
  const certificate = data.ownedCertificates.find(c => c.id === p.certificateId && c.quantity > 0);
  const modelType = authModelTypeForOwnedCertificate(certificate ?? ({ type: p.auth.certificateType } as OwnedCertificate));
  const updated = { ...applyRollToItem(item, p.auth.effect, p.auth.value, modelType), updatedAt: now };
  if (!certificate) return { ...data, gear: data.gear.map(g => g.id === item.id ? updated : g) };
  const roll = buildRecordedRoll(data, certificate, item, updated, p.auth.effect, p.auth.value, now, makeId());
  return applyRecordedCertificateRoll(data, certificate.id, roll, updated);
}

/**
 * Adds or updates the item a proposal read. chosenId: a slot for needs-slot ("Head", "Back",
 * "Wrist"); "new" or "update" for an item like a recorded one. Anything else changes nothing.
 */
function applyItem(data: AppData, p: CompanionProposal, now: string, chosenId: string | undefined, makeId: () => string): AppData {
  let draft = p.draft;
  if (draft?.kind === 'certificate') return p.status === 'matched' ? applyDraft(data, draft, now, makeId()) : data;
  if (!draft || (draft.kind !== 'gear' && draft.kind !== 'gavel')) return data;
  if (p.refresh) {
    const stats = draft.kind === 'gear' ? draft.stats : undefined;
    const old = data.gear.find(g => g.id === p.existingId);
    if (!stats || !old) return data;
    // After a regrade confirmed from Item History, the new stats are the evidence of what the stars did.
    const note = /Regraded from (\d)★ to (\d)★ \(Item History [^)]*\); stats not yet re-read\./.exec(old.reviewNotes ?? '');
    const keys = STAT_KEYS.filter(k => old.stats[k] !== 0 && stats[k] !== 0);
    const ratios = keys.map(k => stats[k] / old.stats[k]).sort((a, b) => a - b);
    const ratio = ratios[ratios.length >> 1];
    const observations = note && ratio && Number(note[1]) !== Number(note[2])
      ? [...(data.gradeObservations ?? []), { id: makeId(), date: now, itemName: old.baseName, fromStars: Number(note[1]), toStars: Number(note[2]), ratio }]
      : data.gradeObservations;
    const reviewNotes = note ? old.reviewNotes!.replace(note[0], '').replace(/\s+/g, ' ').trim() || undefined : old.reviewNotes;
    return { ...data, gradeObservations: observations, gear: data.gear.map(g => g.id === p.existingId ? { ...g, stats: { ...g.stats, ...stats }, updatedAt: now, reviewNotes,
      name: generateGearName(g.baseName, { ...g.stats, ...stats }, g.authenticated, g.authentication) } : g) };
  }
  if (p.status === 'needs-slot') {
    if (draft.kind !== 'gear' || !['Head', 'Back', 'Wrist'].includes(chosenId ?? '')) return data;
    draft = { ...draft, slot: chosenId as Slot };
  } else if (p.status === 'ambiguous' && chosenId !== 'new' && chosenId !== 'update') return data;
  if (draft.kind === 'gear' && !draft.slot) draft = { ...draft, slot: knownSlots(data).get(draft.baseName.toLowerCase()) };
  // Another copy seen on a label is a fresh pickup: ungraded, whatever the similar recorded copy has.
  if (chosenId === 'new' && draft.kind === 'gear' && p.entry.detail === 'Seen on an item label') draft = { ...draft, stars: 0 };
  const match = matchDraft(data, draft);
  if (match.status === 'invalid') return data;
  // The owner's "update" only applies to the copy the proposal named; if it is gone, nothing changes.
  if (p.status === 'ambiguous' && chosenId === 'update' && !(match.status === 'update' && match.id === p.existingId)) return data;
  return applyDraft(data, draft, now, makeId(), { asNew: chosenId === 'new' });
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
  return { ...next, companionInbox: { ...inbox, proposals: inbox.proposals.filter(p => p.id !== id), resolved: [...inbox.resolved, id].slice(-RESOLVED_LIMIT) } };
}
