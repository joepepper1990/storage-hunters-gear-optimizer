/**
 * Changes from items seen in a grid or on the plot (see gridReads.ts).
 *
 * - One recorded copy fits (name and tags; a Gavel by its exact boosts; the shown value picks
 *   between identical-looking accessories) and it is recorded somewhere else: it is moved there.
 *   A placed Gavel whose tooltip shows a different charm gets that charm.
 * - Nothing recorded fits: a notice asks for its panel to be opened, so it can be read and added.
 *   An accessory read without tags is noticed only when no copy of it is recorded at all, since a
 *   tag line the OCR missed would otherwise look like a new item. A name not recorded at all counts
 *   only on the Accessories tab, and only when it reads like an accessory's. Placed Gavels are never noticed:
 *   the tooltip may be over someone else's plot.
 * - Several copies fit: nothing (identical copies are tracked by count, not place).
 *
 * Only the latest sighting of each item counts, so an item taken out of the crate is not put back.
 */
import type { AppData, GavelCharm, GavelTrophy, GearItem, ItemLocation, Slot, TrophyModifier } from '../types';
import { splitMutation, type CompanionProposal } from './historyChanges';
import type { SeenItem } from './gridReads';
import type { HistoryEntry } from './itemHistory';
import { snapName } from './screenReads';

const lower = (s: string) => s.trim().toLowerCase();
const tagSet = (tags: string[]) => tags.map(lower).filter(t => t && t !== 'none').sort().join('+');
const signature = (mods: TrophyModifier[]) => mods.map(m => `${lower(m.mutation)}:${m.boostPct}`).sort().join('|');
const WHERE: Record<ItemLocation, string> = { inventory: 'in your inventory', storage: 'in your storage crate', shelf: 'on your shelf',
  'lost-found': 'at Lost & Found', plot: 'placed on your plot' };

/** The same item seen anywhere: name and tags (a Gavel's with boosts). */
export function seenIdentity(item: Pick<SeenItem, 'name' | 'tags' | 'boosts'>): string {
  return `seen|${lower(item.name)}|${item.boosts ? signature(item.boosts) : tagSet(item.tags)}`;
}

function tagged(item: SeenItem): string {
  const tags = item.boosts ? item.boosts.map(b => `${b.mutation} +${b.boostPct}%`) : item.tags;
  return `${tags.length ? `[${tags.join('] [')}] ` : ''}${item.name}`;
}

function entryFor(item: SeenItem & { seenAt: string }): HistoryEntry {
  return { key: seenIdentity(item), utcMinute: item.seenAt, name: item.name, mutations: item.tags, action: 'Seen', detail: `Seen ${WHERE[item.area]}`,
    ...(item.value !== undefined ? { price: item.value } : {}), issues: [] };
}

const sameCharm = (a: GavelCharm | undefined, b: GavelCharm | undefined) => a?.type === b?.type && a?.value === b?.value;
const charmWords = (c: GavelCharm) => `${c.type} Charm${c.value ? ` +${c.value}%` : ''}`;

/** Recorded accessories a grid cell could be: by name, then tags, with the shown value picking between identical-looking copies. */
function gearFits(data: AppData, item: Pick<SeenItem, 'name' | 'tags' | 'value'>): { sameName: GearItem[]; fits: GearItem[] } {
  const sameName = data.gear.filter((g: GearItem) => lower(g.baseName) === lower(item.name));
  let fits = sameName.filter(g => tagSet(splitMutation(g.mutation)) === tagSet(item.tags));
  if (fits.length > 1 && item.value !== undefined) {
    const byValue = fits.filter(g => g.displayedValue !== undefined && Math.abs(g.displayedValue - item.value!) < 0.01);
    if (byValue.length === 1) fits = byValue;
  }
  return { sameName, fits };
}

export type WornPieces = Partial<Record<Slot, { id: string; seenAt: string }>>;

/**
 * Which recorded piece is worn in each slot, from the EQUIPPED badge on the Accessories tab: the
 * latest badge seen for a slot wins. A badged cell that fits several recorded copies (or none) says nothing.
 */
export function wornPieces(data: AppData, items: Array<SeenItem & { seenAt: string }>): WornPieces {
  const names = [...new Set(data.gear.map(g => g.baseName))];
  const out: WornPieces = { ...(data.companionInbox?.wornPieces ?? {}) };
  for (const item of items.filter(i => i.source === 'grid' && i.worn).sort((a, b) => a.seenAt.localeCompare(b.seenAt))) {
    const { fits } = gearFits(data, { ...item, name: snapName(item.name, names) });
    if (fits.length !== 1) continue;
    const g = fits[0], before = out[g.slot];
    if (!before || before.seenAt <= item.seenAt) out[g.slot] = { id: g.id, seenAt: item.seenAt };
  }
  return out;
}

export function proposeSeen(data: AppData, items: Array<SeenItem & { seenAt: string }>, resolved: ReadonlySet<string> = new Set()): CompanionProposal[] {
  const names = [...new Set(data.gear.map(g => g.baseName))];
  // On the Accessories tab every cell is an accessory, so a name not yet recorded counts when it reads
  // like one: two or more words ending in a word recorded accessories end in ("Spec Ops Dominus").
  const kinds = new Set(names.map(n => lower(n).split(/\s+/).pop()!));
  const newAccessory = (item: SeenItem) => item.accessoryTab && /^[A-Z][A-Za-z'&-]*(?: [A-Z][A-Za-z'&-]*)+$/.test(item.name)
    && kinds.has(lower(item.name).split(/\s+/).pop()!);
  // The latest sighting of each item (by name and tags), with its name as this inventory spells it.
  const latest = new Map<string, SeenItem & { seenAt: string }>();
  for (const raw of items) {
    if (raw.source !== 'grid' && raw.source !== 'placed') continue;
    const name = raw.name === 'Gavel Trophy' ? raw.name : names.find(n => lower(n) === lower(snapName(raw.name, names))) ?? (newAccessory(raw) ? raw.name : undefined);
    if (!name) continue; // not an accessory this inventory has
    const item = { ...raw, name };
    const id = seenIdentity(item), before = latest.get(id);
    if (!before || before.seenAt <= item.seenAt) latest.set(id, item);
  }
  const out: CompanionProposal[] = [];
  const push = (p: CompanionProposal) => { if (!resolved.has(p.id) && !out.some(o => o.id === p.id)) out.push(p); };
  for (const item of latest.values()) {
    const seen = item, entry = entryFor(item), hour = item.seenAt.slice(0, 13);
    const notice = (target: 'gear' | 'gavel') => push({ id: `${seenIdentity(item)}|notice#0`, kind: 'new-item', target, status: 'not-owned', candidateIds: [],
      summary: `${tagged(item)}: ${WHERE[item.area]} but not in your records. Open its panel in game so it can be read.`, entry, seen });
    if (item.name === 'Gavel Trophy') {
      if (!item.boosts?.length) continue;
      const shapes = [signature(item.boosts)];
      // A Clover's boost may or may not be part of the number shown; either way it is the same Gavel.
      if (item.clover) shapes.push(signature(item.boosts.map(b => lower(b.mutation) === lower(item.clover!.mutation) ? { ...b, boostPct: b.boostPct - item.clover!.boostPct } : b)));
      const fits = data.trophies.filter((t: GavelTrophy) => shapes.includes(signature(t.modifiers)));
      if (!fits.length) { if (item.source === 'grid') notice('gavel'); continue; }
      if (fits.length > 1) continue;
      const t = fits[0];
      const moved = (t.location ?? 'inventory') !== item.area;
      const newCharm = item.charm && !sameCharm(t.charm, item.charm) ? item.charm : undefined;
      if (!moved && !newCharm) continue;
      const what = [moved ? WHERE[item.area] : '', newCharm ? `with a ${charmWords(newCharm)}` : ''].filter(Boolean).join(', ');
      push({ id: `${seenIdentity(item)}|${item.area}|${newCharm ? charmWords(newCharm) : ''}|${hour}#0`, kind: 'move', target: 'gavel', status: 'matched',
        candidateIds: [t.id], location: item.area, ...(newCharm ? { newCharm } : {}), summary: `${t.name}: ${what}.`, entry, seen });
      continue;
    }
    const { sameName, fits } = gearFits(data, item);
    if (!fits.length) { if (item.tags.length || !sameName.length) notice('gear'); continue; }
    if (fits.length > 1 || (fits[0].location ?? 'inventory') === item.area) continue;
    const g = fits[0];
    push({ id: `${seenIdentity(item)}|${item.area}||${hour}#0`, kind: 'move', target: 'gear', status: 'matched', candidateIds: [g.id], location: item.area,
      summary: `${tagged(item)}: ${WHERE[item.area]}.`, entry, seen });
  }
  return out;
}
