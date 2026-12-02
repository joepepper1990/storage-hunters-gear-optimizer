/**
 * The authentication result screen: "AUTHENTICATED!", the wheel of outcomes, and the result in
 * large text, e.g. "-17% Bid Arrow Speed". It does not name the item; Item History does ("Used to
 * authenticate Military Bullet Wristband"), so the two are paired by time when proposing.
 *
 * A reading is used only when its sign is shown: the gamepad cursor can cover the minus sign and a
 * digit ("7% Bid Arrow Speed" for "-17%" in probe run 2), and the next frame reads it whole.
 */
import { CERTIFICATE_CATALOGUE, canonicalEffect } from '../authentication';
import { AUTH_EFFECTS } from '../scanner/panel';
import type { OwnedCertificate } from '../types';
import type { OcrLine } from './itemHistory';

export interface AuthResult { source: 'auth-result'; effect: string; value: number; key: string }

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const compact = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');

export function readAuthResult(lines: OcrLine[], utcMinute: string): AuthResult | undefined {
  const banner = lines.find(l => /^AUTHENTICATED!?$/.test(squash(l.Text)));
  if (!banner) return undefined;
  for (const l of lines.filter(l => l.Y > banner.Y + 200 && l.Y < banner.Y + 600 && l.Height >= 40)) {
    const m = /^([+\-−])\s?(\d{1,3}(?:[.,]\d+)?)%\s+(.+)$/.exec(squash(l.Text));
    if (!m) continue;
    const effect = AUTH_EFFECTS.find(e => compact(e) === compact(m[3]));
    if (!effect) continue;
    const value = Number(`${m[1] === '+' ? '' : '-'}${m[2].replace(',', '.')}`);
    const name = canonicalEffect(effect);
    return { source: 'auth-result', effect: name, value, key: `auth|${utcMinute}|${name}|${value}` };
  }
  return undefined;
}

/** False when the value is outside the range this certificate type is known to roll for the effect. */
export function plausibleRoll(type: OwnedCertificate['type'] | undefined, effect: string, value: number): boolean {
  const outcome = CERTIFICATE_CATALOGUE.find(o => o.type === type && canonicalEffect(o.effect) === canonicalEffect(effect));
  if (!outcome || outcome.min === undefined || outcome.max === undefined) return true;
  return value >= Math.min(outcome.min, outcome.max) && value <= Math.max(outcome.min, outcome.max);
}
