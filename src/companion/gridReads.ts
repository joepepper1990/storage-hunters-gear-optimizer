/**
 * Where items are, from the grids the game shows and the Gavels placed on the plot.
 *
 * - **Storage Crate**: "Your Inventory" on the left, the crate on the right. Each cell shows the
 *   item's [Tags] (a Gavel's with their boosts, "[Hologram +124%]"), its name and its value.
 * - **My Inventory** (Items and Accessories tabs): the same cells, all in the inventory.
 * - **Placed Gavels**: hovering a Gavel on the plot shows "Increases Secret mutation chance by
 *   +132%" per boost and its charm ("Mosaic Charm: +13% luck for each different charm you have
 *   placed.", "(Clover +27%)" after the boost a Clover adds to).
 *
 * Grid text is small and often misread ("$13Z930", "[void [Gold", "Hcwerboard"), so a cell is
 * used only when its tags are complete and known and its name is one this inventory already has.
 * Cells only say where an item is; they never add or remove one.
 */
import type { GavelCharm, ItemLocation, TrophyModifier } from '../types';
import { KNOWN_TAGS, type OcrLine } from './itemHistory';
import { snapName } from './screenReads';

export interface SeenItem {
  source: 'grid' | 'placed';
  /** Where the grid or plot shows the item. */
  area: ItemLocation;
  /** "Gavel Trophy" or an accessory's name, as this inventory spells it. */
  name: string;
  /** Mutation tags in display order. */
  tags: string[];
  /** Gavels: each tag's boost. */
  boosts?: TrophyModifier[];
  /** Placed Gavels: the boost a Clover charm adds to one of the lines ("(Clover +27%)"). */
  clover?: { mutation: string; boostPct: number };
  /** Placed Gavels: the charm read from the tooltip, when its type and value were both shown. */
  charm?: GavelCharm;
  /** Displayed value in dollars, when read cleanly. */
  value?: number;
  /** The Accessories tab: every cell is an accessory. */
  accessoryTab?: boolean;
  /** Cells showing this same item (same key) in the frame. */
  count?: number;
  /** How many cells show this item (name and tags) in each area of the frame, when more than one does. */
  counts?: Partial<Record<ItemLocation, number>>;
  /** Item History has shown an item with this name, so the name is not a misread (set by proposeAll). */
  nameInHistory?: boolean;
  /** The Accessories tab: the cell has the EQUIPPED (or HIDDEN, worn but not shown) badge, so this is the piece worn in its slot. */
  worn?: boolean;
  key: string;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const compact = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const cx = (l: OcrLine) => l.X + l.Width / 2;
const MONEY = /^\$(\d{1,3}(?:,\d{3})+|\d{1,9})(\.\d{2})?$/;
const TAG_BY_COMPACT = new Map(KNOWN_TAGS.map(t => [compact(t), t]));

function money(text: string): number | undefined {
  const m = MONEY.exec(squash(text));
  if (!m) return undefined;
  const v = Number(m[1].replace(/,/g, '') + (m[2] ?? ''));
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

/** "[Hologram +124%] [Chrome +123%]" → tags with boosts. Undefined when anything is left over or unknown. */
export function parseTags(text: string): Array<{ mutation: string; boostPct?: number }> | undefined {
  const t = squash(text);
  if (!t) return [];
  if ((t.match(/\[/g)?.length ?? 0) !== (t.match(/\]/g)?.length ?? 0)) return undefined;
  const out: Array<{ mutation: string; boostPct?: number }> = [];
  const rest = t.replace(/\[([^[\]]+)\]/g, (_, inner: string) => {
    const m = /^([A-Za-z ]+?)\s*(?:\+\s*(\d{1,3})\s*%)?$/.exec(inner.trim());
    const tag = m ? TAG_BY_COMPACT.get(compact(m[1])) : undefined;
    if (!m || !tag) { out.push({ mutation: '' }); return ''; }
    out.push({ mutation: tag, ...(m[2] ? { boostPct: Number(m[2]) } : {}) });
    return '';
  });
  if (rest.trim() || out.some(x => !x.mutation)) return undefined;
  return out;
}

const tagKey = (item: Pick<SeenItem, 'tags' | 'boosts'>) => item.boosts ? item.boosts.map(b => `${b.mutation}:${b.boostPct}`).join(',') : item.tags.join('+');

/**
 * The cells of a Storage Crate or My Inventory screen in one frame's OCR lines. `knownNames` are
 * the item names the inventory has (an unknown or misread name is skipped; with none, names are kept as read). Positions are for
 * 1920×1080; `height` scales them.
 */
export function readGrid(lines: OcrLine[], knownNames: string[], height = 1080): SeenItem[] {
  const s = height / 1080;
  const find = (re: RegExp) => lines.find(l => re.test(squash(l.Text)));
  const crateTitle = find(/^Storage Crate$/i), yours = find(/^Your Inventory$/i), crateHead = find(/^Crate$/i);
  const myInventory = find(/^My Inventory$/i);
  let boundary: number | undefined, top: number, left: number;
  if (crateTitle && yours && crateHead && crateHead.X > yours.X) {
    boundary = (yours.X + yours.Width + crateHead.X) / 2;
    top = Math.max(yours.Y, crateHead.Y) + 40 * s;
    left = crateTitle.X - 20 * s;
  } else if (myInventory && !crateTitle) {
    top = myInventory.Y + 100 * s;
    left = myInventory.X - 20 * s;
  } else return [];
  const accessoryTab = !boundary && lines.some(l => /ACCESSORIES\s*.?\s*LOADOUT/i.test(l.Text));
  // On the Accessories tab the left half is TOTAL BONUSES and the loadouts; the grid is on the right.
  if (accessoryTab) left = Math.max(left, 960 * s);
  // The worn piece of the tab's slot has a small EQUIPPED or HIDDEN badge at its top right.
  const badge = accessoryTab ? lines.find(l => /^(EQUIPPED|HIDDEN)$/i.test(squash(l.Text))) : undefined;
  const bottom = 960 * s;
  const inGrid = lines.filter(l => l.Y > top && l.Y < bottom && l.X > left);
  const known = new Set(['Gavel Trophy', ...knownNames].map(n => n.toLowerCase()));
  const names = ['Gavel Trophy', ...knownNames];
  const byKey = new Map<string, SeenItem>();
  for (const v of inGrid) {
    const value = money(v.Text);
    if (value === undefined || v.Height < 10 * s || v.Height > 24 * s) continue;
    const near = (l: OcrLine, dx: number) => Math.abs(cx(l) - cx(v)) <= dx * s;
    const textual = inGrid.filter(l => l !== v && l.Y < v.Y && v.Y - l.Y <= 75 * s && near(l, 75) && money(l.Text) === undefined
      && !/^x\d+$/i.test(squash(l.Text)) && !/[[\]%]/.test(l.Text) && !/^\+/.test(squash(l.Text)));
    if (!textual.length) continue;
    const lowest = Math.max(...textual.map(l => l.Y));
    const nameLines = textual.filter(l => lowest - l.Y <= 22 * s).sort((a, b) => a.Y - b.Y || a.X - b.X);
    const nameTop = nameLines[0].Y;
    const name = snapName(squash(nameLines.map(l => l.Text).join(' ')), names);
    // Without the inventory (the companion reads before it has it) a clean-looking name is kept; proposals match it later.
    if (knownNames.length ? !known.has(name.toLowerCase()) : !/^[A-Za-z][A-Za-z'&\- ]{2,40}$/.test(name)) continue;
    const tagLines = inGrid.filter(l => l.Y < nameTop && nameTop - l.Y <= 50 * s && near(l, 85) && /[[\]%]/.test(l.Text))
      .sort((a, b) => a.Y - b.Y || a.X - b.X);
    const tags = parseTags(tagLines.map(l => l.Text).join(' '));
    if (!tags) continue;
    const gavel = name === 'Gavel Trophy';
    if (gavel ? !tags.length || tags.some(t => t.boostPct === undefined) : tags.some(t => t.boostPct !== undefined)) continue;
    const area: ItemLocation = boundary !== undefined && cx(v) > boundary ? 'storage' : 'inventory';
    const item: SeenItem = { source: 'grid', area, name, tags: tags.map(t => t.mutation),
      ...(gavel ? { boosts: tags.map(t => ({ mutation: t.mutation, boostPct: t.boostPct! })) } : {}),
      value, ...(accessoryTab ? { accessoryTab: true } : {}), key: '' };
    if (badge && v.Y - badge.Y >= 90 * s && v.Y - badge.Y <= 170 * s && cx(v) >= badge.X - 120 * s && cx(v) <= badge.X + badge.Width) item.worn = true;
    item.key = `grid|${area}|${name.toLowerCase()}|${tagKey(item)}|${value}${item.worn ? '|worn' : ''}`;
    const same = byKey.get(item.key);
    if (same) { same.count = (same.count ?? 1) + 1; continue; }
    byKey.set(item.key, item);
  }
  // Identical copies: how many cells show the same item in each area, carried on every one of its cells.
  const out = [...byKey.values()];
  const identity = (i: SeenItem) => `${i.name.toLowerCase()}|${tagKey(i)}`;
  for (const item of out) {
    const counts: Partial<Record<ItemLocation, number>> = {};
    for (const o of out) if (identity(o) === identity(item)) counts[o.area] = (counts[o.area] ?? 0) + (o.count ?? 1);
    if (Object.values(counts).reduce((a, b) => a + b!, 0)! > 1) {
      item.counts = counts;
      item.key += `|${Object.entries(counts).map(([a, n]) => `${a}:${n}`).sort().join(',')}`;
    }
  }
  return out;
}

const BOOST = /^Increases\s+([A-Za-z]+(?: [A-Za-z]+)?)\s+mutation\s+chance\s+by\s+\+(\d{1,3})%(?:\s*\(Clover\s*\+(\d{1,3})%\))?$/i;

/**
 * Tooltips over Gavels placed on the plot. Each needs every boost line read in full; a charm is
 * kept only when the tooltip shows both its type and its value (Mosaic "+13% luck", a Clover's
 * "(Clover +27%)", a Magnifier, which has no value). Billboards are drawn in the world, so line
 * sizes vary with distance: grouping is relative to each line's own height.
 */
export function readPlacedGavels(lines: OcrLine[]): SeenItem[] {
  const byY = [...lines].sort((a, b) => a.Y - b.Y);
  const used = new Set<OcrLine>();
  const out: SeenItem[] = [];
  for (const start of byY) {
    if (used.has(start) || !/^I\s?n\s?creases\b/i.test(squash(start.Text))) continue;
    const h = Math.max(start.Height, 8);
    const column = byY.filter(l => Math.abs(l.X - start.X) <= Math.max(30, 4 * h));
    // The tooltip is the run of lines around this one with no big gap, upwards and downwards.
    let from = column.indexOf(start), to = from;
    const gap = (a: OcrLine, b: OcrLine) => b.Y - a.Y > 2.6 * Math.max(h, a.Height, b.Height);
    while (from > 0 && !gap(column[from - 1], column[from])) from--;
    while (to < column.length - 1 && !gap(column[to], column[to + 1])) to++;
    const rows = column.slice(from, to + 1);
    rows.forEach(l => used.add(l));
    const texts = rows.map(l => squash(l.Text).replace(/^I\s?n\s?creases/i, 'Increases'));
    const boosts: TrophyModifier[] = [];
    let clover: SeenItem['clover'], charm: GavelCharm | undefined, broken = false, charmLine = false;
    for (let i = 0; i < texts.length; i++) {
      const t = texts[i];
      if (/^Increases\b/i.test(t) && !charmLine) {
        const m = BOOST.exec(`${t} ${texts[i + 1] ?? ''}`.trim());
        const tag = m ? TAG_BY_COMPACT.get(compact(m[1])) : undefined;
        if (!m || !tag) { broken = true; break; }
        boosts.push({ mutation: tag, boostPct: Number(m[2]) });
        if (m[3]) clover = { mutation: tag, boostPct: Number(m[3]) };
        i++;
        continue;
      }
      const c = /^([A-Za-z]+) Charm:\s*(.*)$/.exec(t);
      if (c && !charmLine) {
        charmLine = true;
        const type = c[1].toLowerCase();
        const pct = /^\+(\d{1,3})% luck\b/i.exec(c[2]);
        if (type === 'mosaic' && pct) charm = { type: 'Mosaic', value: Number(pct[1]) };
        else if (type === 'magnifier') charm = { type: 'Magnifier', value: 0 };
        continue;
      }
      // Part of a boost line that was cut off or misread ("creases Tiny mutation"): the Gavel was not read in full.
      if (/creases|mutation|chance\s*by/i.test(t) || !charmLine) { broken = true; break; }
    }
    if (broken || !boosts.length || boosts.length > 3) continue;
    if (clover && !charmLine) charm = { type: 'Clover', value: clover.boostPct };
    const item: SeenItem = { source: 'placed', area: 'plot', name: 'Gavel Trophy', tags: boosts.map(b => b.mutation), boosts,
      ...(clover ? { clover } : {}), ...(charm ? { charm } : {}), key: '' };
    item.key = `placed|${tagKey(item)}|${charm ? `${charm.type}:${charm.value}` : ''}`;
    if (!out.some(o => o.key === item.key)) out.push(item);
  }
  return out;
}
