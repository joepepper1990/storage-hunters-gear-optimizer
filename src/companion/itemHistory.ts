/**
 * Item History reader for the Ally companion.
 *
 * Turns the OCR lines of one Item History screen (Settings → Item History in Storage Hunters)
 * into entries, and merges readings of overlapping pages without double counting. The game keeps
 * the last 600 actions with an exact UTC timestamp, so this is the companion's primary change log.
 *
 * Conservative by design: a field that does not parse cleanly is left out and named in `issues`,
 * never guessed. Rows cut off at the top or bottom of the list are skipped; they are read whole
 * on another frame. Probe run 2 showed the OCR mistakes this tolerates ("UTC" read as "LJTC",
 * "49s" as "495", "1h" as "lh") and the ones it refuses ("100%" read as "00%").
 */

export interface OcrLine { Text: string; X: number; Y: number; Width: number; Height: number }

/** 'Seen' marks an item seen in a grid or on the plot (not an Item History action). */
export type HistoryAction = 'Sold' | 'Returned' | 'Moved' | 'Listed' | 'Used' | 'Updated' | 'Handed in' | 'Seen';

export interface HistoryEntry {
  /** Identity of this action for de-duplication. */
  key: string;
  /** Minute of the action in UTC, "YYYY-MM-DDTHH:MMZ". */
  utcMinute: string;
  /** Seconds before capture shown by the game ("34m 49s ago"), when it parses cleanly. */
  agoSeconds?: number;
  name: string;
  /** Leading bracket tags in display order, e.g. ["Sapphire", "Pure"]. */
  mutations: string[];
  action: HistoryAction;
  /** The game's description line, e.g. "Moved to storage box", "Sold - Shelf Sale". */
  detail: string;
  channel?: 'Shelf Sale' | 'Quick Sell';
  buyer?: string;
  price?: number;
  listedAt?: number;
  finalOfferPct?: number;
  copies?: number;
  stars?: number;
  conditionPct?: number;
  /** Fields that were present but could not be read reliably. */
  issues: string[];
  /** The screen showed no mutation information (sale toasts), so tags must not be used to match. */
  mutationsUnknown?: boolean;
  /** Where the entry was read; Item History when absent. */
  source?: 'history' | 'toast';
}

export interface HistoryReading {
  page?: number;
  pages?: number;
  totalActions?: number;
  entries: HistoryEntry[];
  /** Rows seen only in part (cut off by the list edge). */
  partialRows: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STATUS_WORDS: HistoryAction[] = ['Returned', 'Moved', 'Listed', 'Used', 'Updated', 'Handed in'];
/** Bracket tags seen in game. Unknown tags are kept but flagged. */
export const KNOWN_TAGS = [
  'Silver', 'Gold', 'Corrupted', 'Diamond', 'Gem', 'Chrome', 'Hologram', 'Void', 'Secret', 'Rainbow', 'Onyx',
  'Sapphire', 'Pure', 'Sandy', 'Dirty', 'Swampy', 'Broken', 'Radioactive', 'Tiny', 'Firefly', 'Spotless', 'Woven',
  'Gravy', 'Exclusive', 'Limited', 'Wet', 'Shocked', 'Fossil', 'Jestered', 'Ruby', 'Whipped Cream', 'Cranberry Crush'
];

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Letters OCR confuses with digits inside numbers. */
const digitLike = (s: string) => s.replace(/[Il|]/g, '1').replace(/[Oo]/g, '0');

/** "(30 Nov 2026, 22:08 UTC)" with tolerated misreads of "UTC". Returns null unless every part is valid. */
export function parseUtcMinute(text: string): string | null {
  const m = /\((\d{1,2}) ([A-Z][a-z]{2}) (\d{4}), (\d{1,2}):(\d{2}) (?:UTC|uTC|LJTC|UTc|LITC|IJTC)\)/.exec(text);
  if (!m) return null;
  const [day, month, year, hour, minute] = [Number(m[1]), MONTHS.indexOf(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
  if (month < 0 || day < 1 || day > 31 || hour > 23 || minute > 59 || year < 2020) return null;
  const d = new Date(Date.UTC(year, month, day, hour, minute));
  if (d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 16) + 'Z';
}

/** "1h 15m 11s ago" → seconds. Each token must read cleanly after the known letter/digit confusions. */
export function parseAgo(text: string): number | undefined {
  const m = /^(.*?)\sago\b/.exec(squash(text));
  if (!m) return undefined;
  const units: Record<string, number> = { d: 86400, h: 3600, m: 60, s: 1 };
  let total = 0; const seen = new Set<string>();
  for (const raw of m[1].split(' ')) {
    let token = raw;
    // The seconds unit is often read as 5 or S ("495" for "49s", "SSS" for "55s").
    if (/^[\dIlOoSs]+[sS5]$/.test(token) && !/^\d+[dhm]$/.test(token)) token = token.slice(0, -1).replace(/[Ss]/g, '5') + 's';
    token = token.replace(/^l(?=\d*[dh]$)/, '1').replace(/^O(?=[dh]$)/, '0');
    const t = /^(\d{1,2})([dhms])$/.exec(digitLike(token.slice(0, -1)) + token.slice(-1));
    if (!t || seen.has(t[2])) return undefined;
    const value = Number(t[1]);
    if ((t[2] === 'm' || t[2] === 's') && value > 59) return undefined;
    if (t[2] === 'h' && value > 23) return undefined;
    seen.add(t[2]); total += value * units[t[2]];
  }
  return seen.size ? total : undefined;
}

/** "$4,089,275.26" → 4089275.26; null unless the grouping is exact. */
export function parseMoney(text: string): number | null {
  const m = /\$(\d{1,3}(?:,\d{3})*(?:\.\d{2})?)(?![\d,])/.exec(text);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

function parsePercentCondition(text: string): number | null {
  const m = /(?:^|\s)(\d{1,3})% condition/.exec(text);
  if (!m || /^0\d/.test(m[1])) return null; // "00%" is a clipped "100%"
  const v = Number(m[1]);
  return v >= 1 && v <= 100 ? v : null;
}

function normaliseTag(raw: string): { tag: string; known: boolean } {
  const inner = raw.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
  const compact = (s: string) => s.toLowerCase().replace(/[\s]/g, '').replace(/[il|1]/g, 'l').replace(/0/g, 'o');
  const hit = KNOWN_TAGS.find(t => compact(t) === compact(inner));
  return hit ? { tag: hit, known: true } : { tag: inner, known: false };
}

/** Splits leading "[Tag]" groups off a title. */
function splitTitle(title: string): { mutations: string[]; name: string; unknownTags: string[] } {
  const mutations: string[] = [], unknownTags: string[] = [];
  let rest = squash(title);
  for (let m = /^\[([^\]]+)\]\s*/.exec(rest); m; m = /^\[([^\]]+)\]\s*/.exec(rest)) {
    const { tag, known } = normaliseTag(m[1]);
    mutations.push(tag); if (!known) unknownTags.push(tag);
    rest = rest.slice(m[0].length);
  }
  return { mutations, name: rest.trim(), unknownTags };
}

/** Joins OCR lines that sit on one visual row (same baseline) in reading order. */
function joinRow(lines: OcrLine[]): string {
  return squash([...lines].sort((a, b) => a.X - b.X).map(l => l.Text).join(' '));
}

export function readItemHistory(lines: OcrLine[]): HistoryReading {
  const search = lines.find(l => /Search item or action/i.test(l.Text));
  const pageLine = lines.find(l => /Page \d+ of \d+/.test(l.Text));
  const reading: HistoryReading = { entries: [], partialRows: 0 };
  if (pageLine) { const m = /Page (\d+) of (\d+)/.exec(pageLine.Text)!; reading.page = Number(m[1]); reading.pages = Number(m[2]); }
  const actions = lines.find(l => /^\d{1,4} actions/.test(l.Text));
  if (actions) reading.totalActions = Number(/^(\d+)/.exec(actions.Text)![1]);
  if (!search || !pageLine) return reading;

  const left = search.X, splitX = left + 450;
  const top = (actions?.Y ?? search.Y + 40) + 20, bottom = pageLine.Y - 10;
  const body = lines.filter(l => l.Y > top && l.Y < bottom);
  const leftCol = body.filter(l => l.X < splitX), rightCol = body.filter(l => l.X >= splitX);
  const stamps = leftCol.filter(l => / ago\b|\(\d{1,2} [A-Z][a-z]{2} \d{4}/.test(l.Text)).sort((a, b) => a.Y - b.Y);

  let previousY = top;
  for (const stamp of stamps) {
    const spanLeft = leftCol.filter(l => l.Y > previousY + 4 && l.Y < stamp.Y - 4);
    const spanRight = rightCol.filter(l => l.Y > previousY + 4 && l.Y <= stamp.Y + 8);
    previousY = stamp.Y;
    const titleTop = spanLeft.filter(l => l.Height >= 20).sort((a, b) => a.Y - b.Y)[0];
    if (!titleTop) { reading.partialRows++; continue; }
    const titleRow = spanLeft.filter(l => Math.abs(l.Y - titleTop.Y) <= 8);
    const details = spanLeft.filter(l => !titleRow.includes(l)).sort((a, b) => a.Y - b.Y);
    const issues: string[] = [];

    const { mutations, name, unknownTags } = splitTitle(joinRow(titleRow));
    for (const t of unknownTags) issues.push(`unknown tag [${t}]`);
    const utcMinute = parseUtcMinute(stamp.Text);
    if (!utcMinute) { reading.partialRows++; continue; } // no reliable time: cannot be placed in the log
    const agoSeconds = parseAgo(stamp.Text);

    const detail = details[0] ? squash(details[0].Text) : '';
    const second = details[1] ? squash(details[1].Text) : '';
    const rightText = spanRight.map(l => squash(l.Text));
    const entry: HistoryEntry = { key: '', utcMinute, name, mutations, action: 'Updated', detail, issues };
    if (agoSeconds !== undefined) entry.agoSeconds = agoSeconds;

    if (/^Sold\b/.test(detail)) {
      entry.action = 'Sold';
      if (/Shelf Sale/.test(detail)) entry.channel = 'Shelf Sale';
      else if (/Quick Sell|Qu\w* ?Sell/.test(detail)) entry.channel = 'Quick Sell';
      else issues.push('sale channel unreadable');
      entry.detail = entry.channel ? `Sold - ${entry.channel}` : detail;
      const buyer = /Buyer: \[([^\]]+)\]/.exec(detail);
      if (buyer) entry.buyer = buyer[1];
      const priceLine = rightText.find(t => t.startsWith('$'));
      const price = priceLine ? parseMoney(priceLine) : null;
      if (price === null) issues.push('price unreadable'); else entry.price = price;
      if (/Listed at/.test(second)) {
        const listed = parseMoney(second);
        if (listed === null) issues.push('listed price unreadable'); else entry.listedAt = listed;
        const offer = /Final offer \[\+(\d{1,3})%\]/.exec(second);
        if (offer) entry.finalOfferPct = Number(offer[1]); else issues.push('final offer unreadable');
      }
    } else {
      const badge = STATUS_WORDS.find(w => rightText.some(t => t === w));
      if (badge) entry.action = badge;
      else issues.push('action unreadable');
      const copies = /• (\d+) copies$/.exec(detail);
      if (copies) entry.copies = Number(copies[1]);
    }

    const stampRight = spanRight.filter(l => Math.abs(l.Y - stamp.Y) <= 8).map(l => squash(l.Text)).join(' • ');
    const stars = /(?:^|\s)([123]) Star\b/.exec(stampRight);
    if (stars) entry.stars = Number(stars[1]);
    if (/condition/.test(stampRight)) {
      const condition = parsePercentCondition(stampRight.replace(/•/g, ' '));
      if (condition === null) issues.push('condition unreadable'); else entry.conditionPct = condition;
    }
    if (!name) issues.push('name unreadable');

    entry.key = historyKey(entry);
    reading.entries.push(entry);
  }
  return reading;
}

export function historyKey(e: Pick<HistoryEntry, 'utcMinute' | 'mutations' | 'name' | 'action' | 'detail' | 'price' | 'stars' | 'conditionPct' | 'copies'>): string {
  return [e.utcMinute, e.mutations.join('+'), e.name, e.action, e.detail, e.price ?? '', e.stars ?? '', e.conditionPct ?? '', e.copies ?? ''].join('|');
}

/** An entry is usable for sync only when every field it shows was read. */
export const isComplete = (e: HistoryEntry) => e.issues.length === 0 && Boolean(e.name);

export interface HistoryLog {
  /** key → the entry and how many identical actions share it. */
  entries: Record<string, { entry: HistoryEntry; count: number }>;
}

/**
 * Adds one reading to the log. Identical actions in the same minute are told apart only by
 * count: the log keeps the largest number seen together in one reading, so re-reading a page
 * never adds duplicates. Incomplete entries are not merged; they stay for review.
 */
export function mergeReading(log: HistoryLog, reading: HistoryReading): { added: HistoryEntry[]; review: HistoryEntry[] } {
  const counts = new Map<string, { entry: HistoryEntry; count: number }>();
  const review: HistoryEntry[] = [];
  for (const e of reading.entries) {
    if (!isComplete(e)) { review.push(e); continue; }
    const c = counts.get(e.key);
    if (c) c.count++; else counts.set(e.key, { entry: e, count: 1 });
  }
  const added: HistoryEntry[] = [];
  for (const [key, c] of counts) {
    const have = log.entries[key];
    if (!have) { log.entries[key] = { entry: c.entry, count: c.count }; for (let i = 0; i < c.count; i++) added.push(c.entry); }
    else if (c.count > have.count) { for (let i = have.count; i < c.count; i++) added.push(c.entry); have.count = c.count; }
  }
  return { added, review };
}

/**
 * True when actions may have been lost: the oldest entry the game still lists is newer than the
 * newest one already synced, so anything between them dropped out of the 600-action window.
 */
export function historyGap(lastSyncedUtcMinute: string | undefined, oldestListedUtcMinute: string): boolean {
  return lastSyncedUtcMinute !== undefined && oldestListedUtcMinute > lastSyncedUtcMinute;
}
