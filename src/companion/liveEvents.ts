/**
 * Events the companion reads while Joe plays, without opening any menu.
 *
 * Sale toasts appear at the bottom right after a shelf sale: "Sold Kevlar Shield for
 * $123,249.09 (+65%)!", often wrapped over two lines. They give the name and exact price but
 * not the mutation or condition, so the entry is marked `mutationsUnknown` and matched by name
 * only; the later Item History entry for the same sale has the same proposal id (name + price)
 * and replaces it with a precise match while it is still pending.
 */
import { historyKey, type HistoryEntry, type OcrLine } from './itemHistory';

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Large toast lines in reading order, grouped into toasts by vertical gaps. */
function toastTexts(lines: OcrLine[]): string[] {
  const big = lines.filter(l => l.Height >= 26).sort((a, b) => a.Y - b.Y);
  const groups: OcrLine[][] = [];
  for (const l of big) {
    const last = groups.at(-1);
    if (last && l.Y - last.at(-1)!.Y <= 60 && Math.abs(l.X - last[0].X) <= 40) last.push(l); else groups.push([l]);
  }
  return groups.map(g => squash(g.map(l => l.Text).join(' ')));
}

/**
 * Reads named sale toasts from the toast region's OCR lines. Nameless toasts ("Sold 1 item for…",
 * Quick Sell) and any toast without a cleanly readable price are skipped.
 */
export function readSaleToasts(lines: OcrLine[], utcMinute: string): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (const text of toastTexts(lines)) {
    const m = /^Sold (.+?) for \$(\d{1,3}(?:,\d{3})*\.\d{2}) \(\+(\d{1,3})%\)!?$/.exec(text);
    if (!m) continue;
    const name = m[1].trim();
    if (/^\d+ items?$|^items?$/i.test(name) || name.length < 3) continue;
    const entry: HistoryEntry = {
      key: '', utcMinute, name, mutations: [], mutationsUnknown: true, action: 'Sold', detail: 'Sold - Shelf Sale', channel: 'Shelf Sale',
      price: Number(m[2].replace(/,/g, '')), finalOfferPct: Number(m[3]), issues: [], source: 'toast'
    };
    // A toast stays on screen for several frames and may cross a minute boundary: its identity is name and price only.
    entry.key = `toast|${historyKey({ ...entry, utcMinute: '' })}`;
    out.push(entry);
  }
  return out;
}
