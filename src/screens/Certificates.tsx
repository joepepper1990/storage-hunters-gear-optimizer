import { useState, type ReactNode } from 'react';
import { certificateAdvisable } from '../authentication';
import { applyRecordedCertificateRoll, correctRecordedCertificateRoll, deleteRecordedCertificateRoll } from '../engine/certificateRolls';
import type { CertificateQueue, CertificateQueueRow } from '../engine/certificateQueue';
import { addCertificateBatch, certificateLabel, setCertificateQuantity, updateCertificateGroup } from '../engine/certificateInventory';
import type { CertificateTargetDecision, OwnedCertificateDecision } from '../engine/certificateDecision';
import type { useCertificateAnalysis } from '../hooks/useAnalysis';
import { CertificateBatchEditor, HistoryEditor, RecordResultEditor } from '../components/CertificateEditors';
import type { AppData, CertificateRollLog, OwnedCertificate } from '../types';
import { Empty, itemTitle, Notice, num, type SetData } from '../ui';

function pct(value: number, bound?: 'lower' | 'upper'): string {
  if (value <= 0) return '0%';
  if (value >= 100 - 1e-8) return '100%';
  // Round ranges outwards so presentation never narrows the engine's bounds.
  if(bound==='lower')return `${Math.floor(value*10+1e-8)/10}%`;
  if(bound==='upper')return `${Math.ceil(value*10-1e-8)/10}%`;
  return `${Math.round(value * 10) / 10}%`;
}

/**
 * Chance of improving the current Neutral best set after re-optimising all gear.
 * Strength distributions are unknown; equal effect chances alone only justify bounds.
 */
export function chanceText(target: CertificateTargetDecision): { value: string; detail: string } {
  const lower=target.selectedNeutralChanceLowerPct,upper=target.selectedNeutralChanceUpperPct;
  if(!Number.isFinite(lower)||!Number.isFinite(upper))return {value:'Unknown',detail:'Equal mod chances; unknown strength gives range.'};
  return {
    value:Math.abs(upper-lower)<1e-8?pct(lower):`${pct(lower,'lower')}–${pct(upper,'upper')}`,
    detail:'Equal mod chances; unknown strength gives range. Neutral set, fixed bonuses; all gear re-optimised.'
  };
}

function arrowText(target: CertificateTargetDecision): string {
  return `Arrow ${Math.round(target.currentArrow)}%${target.currentArrowInBand ? '' : target.arrowNeeded ? ' · below band' : ' · above band'}`;
}

function TargetDetails({ target }: { target: CertificateTargetDecision }) {
  const best = target.bestRoll;
  return <details className="compactDetails">
    <summary>Details &amp; risk</summary>
    <ul className="plainList">
      {target.currentAuthentication && <li>Now: {target.currentAuthentication.effect}{target.currentAuthentication.rank ? ` (#${target.currentAuthentication.rank.rank} of ${target.currentAuthentication.rank.of} wanted${target.currentAuthentication.rank.higher.length ? `; higher: ${target.currentAuthentication.rank.higher.join(', ')}` : ''})` : target.currentAuthentication.calculated ? ' (value calculated from the trio)' : ' (not a wanted result for this certificate)'}</li>}
      {best && <li>Best roll: {best.label} → {best.loadout.context === 'Neutral' ? 'main' : best.loadout.context} set {itemTitle(best.loadout.head)} / {itemTitle(best.loadout.back)} / {itemTitle(best.loadout.wrist)} · Arrow {num(best.loadout.arrow)}%{best.loadout.inBand ? '' : ' (below minimum)'} · Modelled Luck {num(best.loadout.luck)} · Zone {num(best.loadout.zone)} · Energy {num(best.loadout.energy)}{best.state === 'central' ? ' (with active effects at the central sensitivity setting)' : ''}</li>}
      <li>{target.safeInCautious?'*Checked scenarios only; unknown roll strengths may change the result.':'Replacing this bonus may worsen your setup.'}</li>
      <li>Possible outcomes are compared against keeping your current bonus. Improvement chance uses equal mod chances; unknown strengths widen the range.</li>
    </ul>
  </details>;
}

/** Certificates that look the same in the app (type, grade, mutation) are shown as one line. */
function groupByLabel(certificates: OwnedCertificate[]): Array<{ label: string; batches: OwnedCertificate[]; quantity: number }> {
  const groups = new Map<string, OwnedCertificate[]>();
  for (const cert of certificates) groups.set(certificateLabel(cert), [...(groups.get(certificateLabel(cert)) ?? []), cert]);
  return [...groups].map(([label, batches]) => ({ label, batches, quantity: batches.reduce((n, b) => n + b.quantity, 0) }));
}

const VERDICT_WORD: Record<CertificateTargetDecision['verdict'], string> = { USE: 'Use', CONSIDER: 'Consider', HOLD: 'Hold', 'DO NOT USE': "Don't use" };

/** The one next certificate action: use this certificate on this item, or hold them all. */
export function NextCertificate({ row, computing, hasCertificates, onRecord, details = false, more }: {
  row?: CertificateQueueRow; computing: boolean; hasCertificates: boolean; onRecord?: (row: CertificateQueueRow) => void; details?: boolean; more?: ReactNode;
}) {
  if (computing && !row) return <article className="answerCard"><span className="eyebrow">Next certificate</span><p className="updating" role="status">Working it out…</p>{more}</article>;
  if (!row) return <article className="answerCard">
    <span className="eyebrow">Next certificate</span>
    <strong className="verdict hold">{hasCertificates ? 'Hold certificates' : 'No certificates'}</strong>
    <small>{hasCertificates ? 'No sufficiently supported improvement right now.' : 'Add certificates to get a recommendation.'}</small>
    {more}
  </article>;
  const t = row.target;
  const chance = chanceText(t);
  return <article className="answerCard">
    <span className="eyebrow">Next certificate</span>
    <strong className={`verdict ${t.verdict === 'USE' ? 'use' : 'consider'}`}>{VERDICT_WORD[t.verdict]} {certificateLabel(row.certificate)}</strong>
    <p className="target">→ {itemTitle(t.item)} · {t.item.slot}</p>
    <ul className="facts">
      <li><span>Upgrade potential</span><b>{t.selectedNeutralChanceLowerPct>0?'Can improve your best set':t.selectedNeutralChanceUpperPct>0?'Depends on roll strength':'No Neutral improvement'}</b></li>
      <li><span>Improves best set</span><b>{chance.value}</b></li>
      <li><span>Replacement risk</span><b>{t.safeInCautious?'No downside found*':'Current bonus at risk'}</b></li>
      {t.bestRoll && <li><span>Best result</span><b>{t.bestRoll.effect}</b></li>}
      {t.bestRoll&&<li><span>Possible set</span><b>{num(t.bestRoll.loadout.luck)}% Luck · {num(t.bestRoll.loadout.arrow)}% Arrow</b></li>}
    </ul>
    <small>{chance.detail}</small>
    {details && <TargetDetails target={t} />}
    {onRecord && <button className="primary" onClick={() => onRecord(row)}>Record result</button>}
    {more}
  </article>;
}

function statusOf(decisions: OwnedCertificateDecision[], batches: OwnedCertificate[], next?: CertificateQueueRow): string {
  if (next && batches.some(b => b.id === next.certificate.id)) return 'Next';
  const verdicts = decisions.filter(d => batches.some(b => b.id === d.certificate.id)).map(d => d.verdict);
  if (verdicts.includes('USE')) return 'Use later';
  if (verdicts.includes('CONSIDER')) return 'Consider';
  if (verdicts.length && verdicts.every(v => v === 'DO NOT USE')) return "Don't use";
  return 'Hold';
}

export function Certificates({ data, setData, analysis, queue, onRecorded }: {
  data: AppData; setData: SetData; analysis: ReturnType<typeof useCertificateAnalysis>; queue?: CertificateQueue;
  /** Opens (id) or closes (undefined) the session-only Authenticator prompt. */
  onRecorded: (rollId: string | undefined) => void;
}) {
  const [recording, setRecording] = useState<{ certificate: OwnedCertificate; itemId?: string } | null>(null);
  const [fixing, setFixing] = useState<CertificateRollLog | null>(null);
  const [editing, setEditing] = useState<OwnedCertificate[] | 'new' | null>(null);
  const [error, setError] = useState('');
  const available = data.ownedCertificates.filter(c => c.quantity > 0 && certificateAdvisable(c.type));

  const next = queue?.rows[0];
  const run = (change: () => AppData) => { try { setData(change()); setEditing(null); setError(''); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };

  const record = (certificate: OwnedCertificate, roll: CertificateRollLog, updated: Parameters<typeof applyRecordedCertificateRoll>[3]) => {
    try { setData(applyRecordedCertificateRoll(data, certificate.id, roll, updated)); onRecorded(roll.id); setRecording(null); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not record result.'); }
  };

  return <section aria-labelledby="cert-heading">
    <h1 id="cert-heading">Certificates</h1>
    {error && <Notice tone="danger">{error}</Notice>}
    {analysis.error && <Notice tone="danger">{analysis.error}</Notice>}


    <NextCertificate row={next} computing={!queue} hasCertificates={available.length > 0} details
      onRecord={row => setRecording({ certificate: row.certificate, itemId: row.target.item.id })} />

    <h2>Owned</h2>
    <div className="rowList">{groupByLabel(data.ownedCertificates).map(({ label, batches, quantity }) => {
      const last = [...batches].reverse().find(b => b.quantity > 0) ?? batches[batches.length - 1];
      const bestForType=analysis.decisions.find(d=>batches.some(b=>b.id===d.certificate.id))?.recommendedTarget;
      const opportunity=bestForType?chanceText(bestForType):undefined;
      return <div className="certRow" key={label}>
        <button className="link rowName" onClick={() => setEditing(batches)}><strong>{label}</strong><small>{!certificateAdvisable(batches[0].type) ? 'Outcomes not known yet: not used for advice' : queue ? statusOf(analysis.decisions, batches, next) : '…'}{queue&&opportunity?` · Improves best set ${opportunity.value}`:''}</small></button>
        <div className="stepper" role="group" aria-label={`${label} quantity`}>
          <button onClick={() => run(() => setCertificateQuantity(data, last.id, last.quantity - 1))} disabled={quantity < 1} aria-label="Remove one">−</button>
          <output aria-live="polite">{quantity}</output>
          <button onClick={() => run(() => setCertificateQuantity(data, batches[0].id, batches[0].quantity + 1))} aria-label="Add one">＋</button>
        </div>
      </div>;
    })}</div>
    {!data.ownedCertificates.length && <Empty>No certificates</Empty>}
    <div className="toolbar">
      <button className="secondary" onClick={() => setEditing('new')}>＋ Add certificates</button>
      {available.length > 0 && <select aria-label="Record another result" value="" onChange={e => { const c = available.find(x => x.id === e.target.value); if (c) setRecording({ certificate: c }); }}>
        <option value="">Record another result…</option>{groupByLabel(available).map(g => <option key={g.label} value={g.batches[0].id}>{g.label}</option>)}</select>}
    </div>

    <details className="drawer"><summary>History ({data.rollLog.length})</summary>
      {data.rollLog.length ? <div className="rowList">{data.rollLog.slice().reverse().map(r => <button className="itemRow" key={r.id} onClick={() => setFixing(r)}>
        <strong>{r.itemName}</strong><small>{r.newAuthentication} {num(r.newValue)}% · {new Date(r.date).toLocaleDateString()}</small>
      </button>)}</div> : <Empty>No results recorded</Empty>}
    </details>

    {editing && <CertificateBatchEditor batch={editing === 'new' ? undefined : { ...editing[0], quantity: editing.reduce((n, b) => n + b.quantity, 0) }} onClose={() => setEditing(null)}
      onSave={input => run(() => editing === 'new' ? addCertificateBatch(data, input) : updateCertificateGroup(data, editing.map(b => b.id), input))} />}
    {recording && <RecordResultEditor data={data} certificate={recording.certificate} initialItemId={recording.itemId} onClose={() => setRecording(null)}
      onSave={(roll, updated) => record(recording.certificate, roll, updated)} />}
    {fixing && <HistoryEditor data={data} roll={fixing} onClose={() => setFixing(null)}
      onSave={(effect, value) => { try { onRecorded(undefined); setData(correctRecordedCertificateRoll(data, fixing.id, { newAuthentication: effect, newValue: value })); setFixing(null); } catch (e) { setError(e instanceof Error ? e.message : 'Could not fix entry.'); } }}
      onDelete={() => { if (confirm('Delete this history entry? Certificates and gear are not changed.')) { onRecorded(undefined); setData(deleteRecordedCertificateRoll(data, fixing.id)); setFixing(null); } }} />}
  </section>;
}
