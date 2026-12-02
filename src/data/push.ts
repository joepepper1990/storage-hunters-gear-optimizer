/**
 * Notifications from the Ally companion on this phone (Web Push). The phone subscribes with the
 * VAPID key from the ally-push function and saves its subscription in sh_push_subscriptions
 * (own rows only). The companion then asks ally-push to notify when something needs the owner.
 * On an iPhone this works only in the app added to the Home Screen (iOS 16.4 or later).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type PushState = 'unsupported' | 'needs-home-screen' | 'blocked' | 'off' | 'on';

const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

export async function pushState(): Promise<PushState> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return 'unsupported';
  if (!('PushManager' in window) || !('Notification' in window)) return ios() && !standalone() ? 'needs-home-screen' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off';
}

function keyBytes(b64u: string): Uint8Array {
  const b = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - b64u.length % 4) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}

/** Asks permission (must run from a tap), subscribes and saves the subscription. */
export async function enablePush(client: SupabaseClient): Promise<PushState> {
  if (await Notification.requestPermission() !== 'granted') return 'blocked';
  const { data, error } = await client.functions.invoke<{ publicKey: string }>('ally-push', { body: { action: 'key' } });
  if (error || !data?.publicKey) throw new Error(`Could not get the notification key${error ? `: ${error.message}` : ''}`);
  const reg = await navigator.serviceWorker.ready;
  const old = await reg.pushManager.getSubscription();
  if (old) await old.unsubscribe(); // a subscription made with another key cannot be reused
  const sub = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(data.publicKey) as BufferSource })).toJSON();
  if (!sub.endpoint || !sub.keys?.p256dh || !sub.keys.auth) throw new Error('The phone did not give a usable subscription');
  const label = ios() ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'Browser';
  const saved = await client.from('sh_push_subscriptions').upsert({ endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, label });
  if (saved.error) throw new Error(`Could not save: ${saved.error.message}`);
  return 'on';
}

export async function disablePush(client: SupabaseClient): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await client.from('sh_push_subscriptions').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); }
  return 'off';
}

/** Sends a test notification to this account's phones; returns how many received it. */
export async function testPush(client: SupabaseClient): Promise<number> {
  const { data, error } = await client.functions.invoke<{ sent: number }>('ally-push',
    { body: { action: 'notify', title: 'Storage Hunters', body: 'Notifications from your Ally are on.', tag: 'test', url: './?tab=Settings' } });
  if (error) throw new Error(error.message);
  return data?.sent ?? 0;
}
