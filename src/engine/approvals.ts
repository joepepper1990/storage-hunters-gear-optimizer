/**
 * Using research findings (Settings → Research). The owner chooses when a finding strong enough
 * to use (see canUse) changes the optimiser; each approval records what it changed, so "Stop
 * using" puts it back. Certificate odds always stay equal (the owner's rule), so only a star's
 * value and certificate ranges can be used.
 */
import type { AppData, ApprovedFinding } from '../types';
import { canUse, type Finding } from './findings';

export function approvedFinding(data: AppData, id: string): ApprovedFinding | undefined {
  return data.approvedFindings?.find(a => a.id === id);
}

/** The star value the owner chose to use, if any. */
export function approvedPerStar(data: AppData): number | undefined {
  return data.approvedFindings?.find(a => a.perStar !== undefined)?.perStar;
}

export function applyFinding(data: AppData, finding: Finding, now: string): AppData {
  if (!canUse(finding) || !finding.value) return data;
  const others = (data.approvedFindings ?? []).filter(a => a.id !== finding.id);
  if ('perStar' in finding.value) {
    return { ...data, approvedFindings: [...others, { id: finding.id, approvedAt: now, samples: finding.samples, perStar: finding.value.perStar }] };
  }
  const rows = finding.value.rows.flatMap(w => {
    const row = data.authModel.find(m => m.id === w.id);
    return row ? [{ ...w, before: { ...(row.min !== undefined ? { min: row.min } : {}), ...(row.max !== undefined ? { max: row.max } : {}) } }] : [];
  });
  if (!rows.length) return data;
  const widened = new Map(rows.map(r => [r.id, r]));
  return { ...data,
    authModel: data.authModel.map(m => widened.has(m.id) ? { ...m, min: widened.get(m.id)!.min, max: widened.get(m.id)!.max } : m),
    approvedFindings: [...others, { id: finding.id, approvedAt: now, samples: finding.samples, rows }] };
}

/** Stops using a finding: a star value is no longer used, and widened rows get back their earlier range (unless changed since). */
export function stopUsing(data: AppData, id: string): AppData {
  const approval = approvedFinding(data, id);
  if (!approval) return data;
  const rest = (data.approvedFindings ?? []).filter(a => a.id !== id);
  const rows = new Map((approval.rows ?? []).map(r => [r.id, r]));
  return { ...data,
    authModel: rows.size ? data.authModel.map(m => {
      const r = rows.get(m.id);
      if (!r || m.min !== r.min || m.max !== r.max) return m;
      const { min: _min, max: _max, ...row } = m;
      return { ...row, ...r.before };
    }) : data.authModel,
    approvedFindings: rest.length ? rest : undefined };
}
