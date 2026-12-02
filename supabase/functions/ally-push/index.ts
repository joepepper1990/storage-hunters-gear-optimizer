/**
 * Notifications from the Ally companion to the owner's phone.
 *
 * POST, signed in (the caller's own Supabase session):
 *   {action:"key"}                      → {publicKey}: the VAPID key the phone subscribes with
 *   {action:"notify", title, body, tag?, url?} → {sent, removed}: sends to the caller's own phones
 *
 * Subscriptions are rows the phone writes itself in sh_push_subscriptions (row-level security:
 * own rows only), so this function reads them with the caller's token. The VAPID key pair is made
 * on first use and kept in sh_push_config, which only the service role can read: no secret is
 * in the app, the companion or the repository.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import { generateVapidKeys, sendPush, type VapidKeys } from './webpush.ts';

const SUBJECT = 'https://joepepper1990.github.io/storage-hunters-gear-optimizer/';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const url = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

async function vapid(): Promise<VapidKeys> {
  const { data } = await admin.from('sh_push_config').select('public_key, private_jwk').eq('id', 1).maybeSingle();
  if (data) return { publicKey: data.public_key, privateJwk: data.private_jwk };
  const keys = await generateVapidKeys();
  // Two first calls at once: the insert that loses reads the winner's keys.
  const { error } = await admin.from('sh_push_config').insert({ id: 1, public_key: keys.publicKey, private_jwk: keys.privateJwk });
  if (error) { const again = await admin.from('sh_push_config').select('public_key, private_jwk').eq('id', 1).single(); return { publicKey: again.data!.public_key, privateJwk: again.data!.private_jwk }; }
  return keys;
}

const clip = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : undefined;

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const authorization = req.headers.get('Authorization') ?? '';
  const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? 'sb_publishable_YijehDgtxomSKIYAK3VvKA_47sp24ej', { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const { data: who } = await user.auth.getUser(authorization.replace(/^Bearer /, ''));
  if (!who?.user) return json({ error: 'Sign in first' }, 401);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;

  if (body.action === 'key') return json({ publicKey: (await vapid()).publicKey });
  if (body.action !== 'notify') return json({ error: 'Unknown action' }, 400);

  const message = { title: clip(body.title, 80) ?? 'Storage Hunters', body: clip(body.body, 300) ?? '', tag: clip(body.tag, 64), url: clip(body.url, 200) };
  const { data: subs, error } = await user.from('sh_push_subscriptions').select('endpoint, p256dh, auth');
  if (error) return json({ error: error.message }, 500);
  const keys = await vapid();
  let sent = 0, removed = 0;
  for (const s of subs ?? []) {
    // Push services are fixed HTTPS hosts; refuse anything else so a stored row cannot aim this function elsewhere.
    if (!/^https:\/\/([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//.test(s.endpoint)) continue;
    const status = await sendPush(s, message, keys, SUBJECT).catch(() => 0);
    if (status >= 200 && status < 300) { sent++; await user.from('sh_push_subscriptions').update({ last_ok_at: new Date().toISOString() }).eq('endpoint', s.endpoint); }
    else if (status === 404 || status === 410) { removed++; await user.from('sh_push_subscriptions').delete().eq('endpoint', s.endpoint); }
  }
  return json({ sent, removed });
});
