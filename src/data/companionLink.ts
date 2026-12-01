import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Live link between this account's devices, over Supabase Realtime. Phase 0 uses it only to
 * test that a phone gets a signal from another device within seconds: nothing is stored and
 * no inventory data is sent. Presence shows which devices are open; a "ping" is answered
 * with a "pong", so the delay is measured as a round trip on one device's own clock.
 */
export interface LinkDevice { id: string; label: string; since: string }
export interface LinkEvents {
  devices(list: LinkDevice[]): void;
  /** Another device sent a test signal. */
  pinged(from: string): void;
  /** Our test signal was answered: `ms` is the round trip. */
  answered(by: string, ms: number): void;
  state(state: 'connecting' | 'live' | 'closed' | 'error'): void;
}
export interface Link { ping(): void; close(): void; deviceId: string }

export function deviceLabel(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  if (/iPhone|iPad/.test(userAgent)) return 'iPhone';
  if (/Android/.test(userAgent)) return 'Android phone';
  if (/Windows/.test(userAgent)) return 'Windows PC';
  if (/Mac/.test(userAgent)) return 'Mac';
  return 'Browser';
}

export function openLink(client: SupabaseClient, userId: string, events: LinkEvents, label = deviceLabel(), now: () => number = () => performance.now()): Link {
  const deviceId = crypto.randomUUID();
  const sent = new Map<string, number>();
  const channel = client.channel(`sh-link:${userId}`, { config: { broadcast: { self: false }, presence: { key: deviceId } } });
  events.state('connecting');
  channel
    .on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState() as Record<string, Array<{ label?: string; since?: string }>>;
      events.devices(Object.entries(state).map(([id, metas]) => ({ id, label: metas[0]?.label ?? 'Device', since: metas[0]?.since ?? '' })));
    })
    .on('broadcast', { event: 'ping' }, ({ payload }) => {
      events.pinged(String(payload.label ?? 'Another device'));
      void channel.send({ type: 'broadcast', event: 'pong', payload: { id: payload.id, to: payload.from, label } });
    })
    .on('broadcast', { event: 'pong' }, ({ payload }) => {
      const started = sent.get(String(payload.id));
      if (payload.to !== deviceId || started === undefined) return;
      sent.delete(String(payload.id));
      events.answered(String(payload.label ?? 'Another device'), Math.round(now() - started));
    })
    .subscribe(status => {
      if (status === 'SUBSCRIBED') { events.state('live'); void channel.track({ label, since: new Date().toISOString() }); }
      else if (status === 'CLOSED') events.state('closed');
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') events.state('error');
    });
  return {
    deviceId,
    ping() { const id = crypto.randomUUID(); sent.set(id, now()); void channel.send({ type: 'broadcast', event: 'ping', payload: { id, from: deviceId, label } }); },
    close() { void client.removeChannel(channel); }
  };
}
