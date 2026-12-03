/**
 * Item screens the companion reads while Joe plays.
 *
 * - **Item labels** appear over an item in the world: an auction pickup, a placed item. A
 *   wearable's label has a stat box above it ("-28% Bid Arrow Speed") and below it the name,
 *   weight, "Condition: 75%", rarity and value, with [Tags] above the name when it has mutations.
 *   That is everything an accessory record needs except its grade, and fresh pickups are ungraded.
 * - **Inventory detail panels** show a Gavel's mutation boosts ("[Secret +39%] [Hologram +57%]"),
 *   its rarity, condition and star grade (the stars are counted from pixels by the companion).
 *
 * Both become the website's own PanelRead and go through its parsePanel, so the companion reads
 * items exactly like a screenshot import. Anything incomplete is skipped, never guessed: a
 * clipped condition, an unclosed tag, an unknown rarity, a label with no stat box.
 */
import { parsePanel, type PanelLineColor, type PanelRead, type PanelScan } from '../scanner/panel';
import type { Slot } from '../types';
import type { OcrLine } from './itemHistory';

export interface ColouredLine extends OcrLine { Color?: PanelLineColor }

const RARITIES = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythical', 'Exotic', 'Secret', 'Divine', 'Celestial', 'Limited', 'Event', 'Special'];
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const compact = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '').replace(/rn/g, 'm');

function rarityOf(text: string): string | undefined {
  if (/[[\]]/.test(text)) return undefined; // "[Secret +73%]" is a mutation tag, not the Secret rarity
  const c = compact(text);
  return RARITIES.find(r => compact(r) === c);
}

const CONDITION = /^Condition: ?(\d{1,3})%$/;
const STAT_LINE = /^[+\-−]?\s?\d+(?:[.,]\d+)?%(?:\/min)?\s+[A-Za-z]/;
const balanced = (s: string) => (s.match(/\[/g)?.length ?? 0) === (s.match(/\]/g)?.length ?? 0);

/** A name the OCR clipped or decorated ("Military Radio Backpac•") snaps to a known name it begins. */
export function snapName(read: string, known: Iterable<string>): string {
  const cleaned = squash(read.replace(/[^A-Za-z0-9'&\- ]+$/g, ''));
  if (!cleaned) return cleaned;
  let best: string | undefined;
  for (const k of known) {
    const a = compact(k), b = compact(cleaned);
    if (a === b) return k;
    if (b.length >= 6 && a.startsWith(b) && a.length - b.length <= 3 && (!best || k.length < best.length)) best = k;
  }
  return best ?? cleaned;
}

export interface ScreenItem {
  source: 'label' | 'panel' | 'tooltip';
  draft: PanelScan;
  /** Displayed value in dollars, when read. */
  value?: number;
  /** Tooltips only: the mutation named in "(+20% from Corrupted)". */
  mutationHint?: string;
}

/** Item labels in one frame's OCR lines. Only wearables (labels with a stat box) are returned. */
export function readItemLabels(lines: ColouredLine[], knownSlots: Map<string, Slot>, knownNames: string[] = [...knownSlots.keys()]): ScreenItem[] {
  const out: ScreenItem[] = [];
  for (const condition of lines.filter(l => CONDITION.test(squash(l.Text)) && l.Height < 20)) {
    const column = lines.filter(l => Math.abs(l.X - condition.X) <= 25);
    const below = column.filter(l => l.Y > condition.Y && l.Y - condition.Y < 50).sort((a, b) => a.Y - b.Y);
    const rarityLine = below.find(l => rarityOf(l.Text));
    if (!rarityLine) continue;
    const valueLine = column.find(l => l.Y > rarityLine.Y && l.Y - rarityLine.Y < 50 && /^\$\d/.test(l.Text));
    const above = column.filter(l => l.Y < condition.Y && condition.Y - l.Y < 110).sort((a, b) => b.Y - a.Y);
    const nameLine = above.find(l => !/^\d+(?:\.\d+)?kg$/i.test(squash(l.Text)) && !STAT_LINE.test(squash(l.Text)) && !squash(l.Text).startsWith('[') && l.Height >= 18);
    if (!nameLine) continue;
    const tagLines = column.filter(l => l.Y < nameLine.Y && nameLine.Y - l.Y < 45 && squash(l.Text).startsWith('[')).sort((a, b) => a.Y - b.Y);
    const tags = squash(tagLines.map(l => l.Text).join(' '));
    if (!balanced(tags)) continue; // a tag cut off by the label edge
    const top = tagLines[0]?.Y ?? nameLine.Y;
    const stats = column.filter(l => l.Y < top && top - l.Y < 130 && STAT_LINE.test(squash(l.Text))).sort((a, b) => a.Y - b.Y);
    if (!stats.length) continue; // not a wearable
    const name = snapName(nameLine.Text, knownNames);
    const read: PanelRead = {
      infoLines: [squash(`${tags} ${name}`), rarityOf(rarityLine.Text)!, squash(condition.Text)],
      statLines: stats.map(l => ({ text: squash(l.Text), color: l.Color ?? 'neutral' })),
      stars: 0
    };
    const draft = parsePanel(read, knownSlots);
    if (draft.kind !== 'gear') continue;
    const value = valueLine ? Number(/^\$([\d,]+(?:\.\d{2})?)$/.exec(squash(valueLine.Text))?.[1]?.replace(/,/g, '')) : undefined;
    out.push({ source: 'label', draft, ...(value && Number.isFinite(value) ? { value } : {}) });
  }
  return out;
}

/**
 * The inventory detail panel ("Condition: 74%" in large text, rarity above it, the name with its
 * [Tags] above that). Returns Gavels and certificates (accessory detail panels have not been
 * recorded yet). The panel's "Found by" line is never read.
 */
export function readDetailPanel(lines: OcrLine[], stars: number): ScreenItem | undefined {
  const condition = lines.find(l => CONDITION.test(squash(l.Text)) && l.Height >= 20);
  if (!condition || !(stars >= 0 && stars <= 3)) return undefined;
  const column = lines.filter(l => l.X >= condition.X - 20 && l.Y < condition.Y && condition.Y - l.Y < 240);
  const rarityLine = column.find(l => rarityOf(l.Text));
  if (!rarityLine) return undefined;
  const nameRows = column.filter(l => l.Y < rarityLine.Y - 10).sort((a, b) => a.Y - b.Y || a.X - b.X);
  const name = squash(nameRows.map(l => l.Text).join(' '));
  if (!name || !balanced(name)) return undefined;
  const draft = parsePanel({ infoLines: [name, rarityOf(rarityLine.Text)!, squash(condition.Text)], statLines: [], stars });
  if (draft.kind === 'certificate') {
    const valueLine = lines.find(l => l.Y > rarityLine.Y && l.Y < condition.Y && /^\$\d/.test(squash(l.Text)) && Math.abs(l.X - condition.X) <= 30);
    const value = valueLine ? Number(/^\$([\d,]+(?:\.\d{2})?)$/.exec(squash(valueLine.Text))?.[1]?.replace(/,/g, '')) : undefined;
    return { source: 'panel', draft, ...(value && Number.isFinite(value) ? { value } : {}) };
  }
  if (draft.kind !== 'gavel' || !draft.modifiers.length) return undefined;
  // Every tag must have been read as a boost: a tag missing its number means part of the name was lost.
  if ((name.match(/\[/g)?.length ?? 0) !== draft.modifiers.length) return undefined;
  const valueLine = lines.find(l => l.Y > rarityLine.Y && l.Y < condition.Y && /^\$\d/.test(squash(l.Text)) && Math.abs(l.X - condition.X) <= 30);
  const value = valueLine ? Number(/^\$([\d,]+(?:\.\d{2})?)$/.exec(squash(valueLine.Text))?.[1]?.replace(/,/g, '')) : undefined;
  return { source: 'panel', draft, ...(value && Number.isFinite(value) ? { value } : {}) };
}

/**
 * Hover tooltips over an accessory in the inventory: the name in large text with the stat lines
 * straight below it ("-32% Bid Arrow Speed", "+54% Luck", blue for the authentication). They show
 * no condition, grade or [Tags], so they are used only to notice that a recorded item's stats
 * changed (after grading), never to add an item. A Focused item shows boosted stats ("was +80%")
 * and is skipped.
 */
export function readTooltips(lines: ColouredLine[], knownSlots: Map<string, Slot>): ScreenItem[] {
  const out: ScreenItem[] = [];
  const byY = [...lines].sort((a, b) => a.Y - b.Y);
  for (const title of byY) {
    const t = squash(title.Text);
    if (title.Height < 24 || STAT_LINE.test(t) || t.startsWith('[') || !/[A-Za-z]{3}/.test(t) || CONDITION.test(t)) continue;
    const stats: ColouredLine[] = [];
    let lastY = title.Y;
    for (const l of byY) {
      if (l.Y <= title.Y || Math.abs(l.X - title.X) > 12) continue;
      if (l.Y - lastY > 50) break;
      const text = squash(l.Text);
      if (STAT_LINE.test(text) || (l.Color === 'blue' && /[A-Za-z]{4}/.test(text))) { stats.push(l); lastY = l.Y; }
    }
    if (!stats.length || stats.some(l => /\(was\b/i.test(l.Text) || /^focused/i.test(squash(l.Text)))) continue;
    const draft = parsePanel({ infoLines: [t, 'Legendary'], statLines: stats.map(l => ({ text: squash(l.Text), color: l.Color ?? 'neutral' })), stars: 0 }, knownSlots);
    if (draft.kind !== 'gear' || Object.values(draft.stats).every(v => v === 0)) continue;
    const hint = stats.map(l => /\(\+\d+% from ([A-Za-z]+)\)/.exec(l.Text)?.[1]).find(Boolean);
    out.push({ source: 'tooltip', draft: { ...draft, conditionPct: undefined }, ...(hint ? { mutationHint: hint[0].toUpperCase() + hint.slice(1).toLowerCase() } : {}) });
  }
  return out;
}

/** The accessories tab's TOTAL BONUSES box: what the worn Head, Back and Wrist add up to. */
export interface WornTotals { source: 'totals'; luck: number; arrowReduction: number; key: string }

/**
 * Reads TOTAL BONUSES ("-112% Bid Arrow Speed", "+164% Luck", …). Both the Arrow and the Luck
 * line must be read cleanly (sign, number, name) or nothing is returned: the box uses small text,
 * where a misread like "+8.2%" → "+82%" is possible, so only these two well-read lines are used.
 */
export function readTotalBonuses(lines: OcrLine[]): WornTotals | undefined {
  const title = lines.find(l => compact(l.Text) === 'totalbonuses');
  if (!title) return undefined;
  let luck: number | undefined, arrow: number | undefined;
  for (const l of lines.filter(l => l.Y > title.Y && l.Y - title.Y < 220 && Math.abs(l.X - title.X) <= 20)) {
    const m = /^([+\-−])(\d{1,4}(?:\.\d+)?)%\s+(.+)$/.exec(squash(l.Text));
    if (!m) continue;
    const value = Number(m[2]) * (m[1] === '+' ? 1 : -1);
    if (compact(m[3]) === 'luck') luck = value;
    else if (compact(m[3]) === 'bidarrowspeed') arrow = -value;
  }
  if (luck === undefined || arrow === undefined || luck < 0 || luck > 3000 || arrow < -100 || arrow > 500) return undefined;
  return { source: 'totals', luck, arrowReduction: arrow, key: `totals|${luck}|${arrow}` };
}

/** "AUCTION WON!" with what was won and the winning bid ("Plastic Crate Winning bid -$95000.00"). */
export interface AuctionWon { source: 'auction-won'; lot: string; bid: number; key: string }

export function readAuctionWon(lines: OcrLine[], utcMinute: string): AuctionWon | undefined {
  const banner = lines.find(l => /AUCTION/.test(l.Text) && l.Height >= 40);
  if (!banner) return undefined;
  for (const l of lines.filter(l => l.Y > banner.Y && l.Y - banner.Y < 300)) {
    const m = /^(.*?)\s*Winning bid\s*[-−]?\$(\d[\d,]*(?:\.\d{2})?)$/.exec(squash(l.Text));
    if (!m) continue;
    const bid = Number(m[2].replace(/,/g, ''));
    const lot = m[1].trim() || 'Unknown lot';
    if (!Number.isFinite(bid) || bid <= 0) return undefined;
    return { source: 'auction-won', lot, bid, key: `auction|${utcMinute}|${lot.toLowerCase()}|${bid}` };
  }
  return undefined;
}

/** What the main screen shows around the player: the Luck total, the game clock and an event banner. */
export interface HudContext { source: 'hud'; luck?: number; clock?: string; event?: string; key: string }

const HUD_LUCK = /^(\d{1,3}(?:,\d{3})*|\d+)%$/;
const CLOCK = /^(\d{1,2}):(\d{2}) ?([AP])M$/i;
const EVENT = /^(.+?)\s*HAS\s*STARTED!?$/i;

/** The event's name from a banner read like "RAIN EVENT HAS STARTED" or "RAINGEVENT HAS STARTED". */
function eventName(read: string): string | undefined {
  const words = read.toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\s?.?EVENT$/, '').trim();
  if (words.length < 3 || words.length > 30) return undefined;
  return words.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
}

/**
 * The bottom-left Luck total ("1,218%" beside the clover), the clock at the top ("10:18 PM") and
 * a large "… HAS STARTED" banner, in one frame's OCR lines. Positions are for 1920×1080; `height`
 * scales them. Undefined when neither the Luck total nor a banner is read (the clock alone says little).
 */
export function readHud(lines: OcrLine[], utcMinute: string, height = 1080): HudContext | undefined {
  const s = height / 1080;
  const luckLine = lines.find(l => l.X < 220 * s && l.Y > 760 * s && l.Y < 870 * s && l.Height >= 22 * s && HUD_LUCK.test(squash(l.Text)));
  const luck = luckLine ? Number(HUD_LUCK.exec(squash(luckLine.Text))![1].replace(/,/g, '')) : undefined;
  const banner = lines.find(l => l.Y < 400 * s && l.Height >= 28 * s && EVENT.test(squash(l.Text)));
  const event = banner ? eventName(EVENT.exec(squash(banner.Text))![1]) : undefined;
  if ((luck === undefined || !(luck > 0 && luck < 100000)) && !event) return undefined;
  const clockLine = lines.find(l => l.Y < 45 * s && l.X > 800 * s && l.X < 1050 * s && CLOCK.test(squash(l.Text)));
  const m = clockLine ? CLOCK.exec(squash(clockLine.Text)) : null;
  const clock = m && Number(m[1]) >= 1 && Number(m[1]) <= 12 && Number(m[2]) < 60
    ? `${String((Number(m[1]) % 12) + (m[3].toUpperCase() === 'P' ? 12 : 0)).padStart(2, '0')}:${m[2]}` : undefined;
  const goodLuck = luck !== undefined && luck > 0 && luck < 100000 ? luck : undefined;
  return { source: 'hud', ...(goodLuck !== undefined ? { luck: goodLuck } : {}), ...(clock ? { clock } : {}), ...(event ? { event } : {}),
    key: `hud|${utcMinute}|${goodLuck ?? ''}|${event ?? ''}` };
}
