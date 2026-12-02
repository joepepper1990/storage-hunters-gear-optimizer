import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Live link between this account's devices, over Supabase Realtime. Phase 0 uses it only to
 * test that a phone gets a signal from another device within seconds: nothing is stored and
 * no inventory data is sent. Presence shows which devices are open; a "ping" is answered
 * with a "pong", so the delay is measured as a round trip on one device's own clock.
 */
/** role/state/detail are set by the Ally companion ("watching", "paused", "waiting for Roblox"). */
export interface LinkDevice { id: string; label: string; since: string; role?: string; state?: string; detail?: string }
export interface LinkEvents {
  devices(list: LinkDevice[]): void;
  /** Another device sent a test signal. */
  pinged(from: string): void;
  /** Our test signal was answered: `ms` is the round trip. */
  answered(by: string, ms: number): void;
  state(state: 'connecting' | 'live' | 'closed' | 'error'): void;
  /** The companion confirmed a pause/resume command. */
  acknowledged?(action: 'pause' | 'resume'): void;
}
export interface Link { ping(): void; close(): void; deviceId: string; command(action: 'pause' | 'resume'): void }

export function deviceLabel(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  if (/iPhone|iPad/.test(userAgent)) return 'iPhone';
  if (/Android/.test(userAgent)) return 'Android phone';
  if (/Windows/.test(userAgent)) return 'Windows PC';
  if (/Mac/.test(userAgent)) return 'Mac';
  return 'Browser';
}

interface SharedChannel {
  channel: ReturnType<SupabaseClient['channel']>;
  users: Set<{ deviceId: string; label: string; events: LinkEvents; sent: Map<string, number>; now: () => number }>;
  status: 'connecting' | 'live' | 'closed' | 'error';
  devices: LinkDevice[];
}

/**
 * One channel per client and account. realtime-js hands back the same, already subscribed channel
 * when a topic is asked for twice, and adding listeners after subscribe() throws: two parts of one
 * page (the companion status and a test) each opening the link crashed Settings. So the channel is
 * shared and every user's events are fanned out from one set of listeners.
 */
const shared = new WeakMap<SupabaseClient, Map<string, SharedChannel>>();

export function openLink(client: SupabaseClient, userId: string, events: LinkEvents, label = deviceLabel(), now: () => number = () => performance.now()): Link {
  const topic = `sh-link:${userId}`;
  const byTopic = shared.get(client) ?? new Map<string, SharedChannel>();
  shared.set(client, byTopic);
  let entry = byTopic.get(topic);
  const me = { deviceId: crypto.randomUUID(), label, events, sent: new Map<string, number>(), now };
  if (!entry) {
    // The first user's id is the channel's presence key: one presence per page, as before.
    const channel = client.channel(topic, { config: { broadcast: { self: false }, presence: { key: me.deviceId } } });
    const created: SharedChannel = { channel, users: new Set(), status: 'connecting', devices: [] };
    entry = created;
    byTopic.set(topic, created);
    const each = (fn: (u: SharedChannel['users'] extends Set<infer U> ? U : never) => void) => { for (const u of [...created.users]) fn(u); };
    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState() as Record<string, Array<{ label?: string; since?: string; role?: string; state?: string; detail?: string }>>;
        created.devices = Object.entries(state).map(([id, metas]) => {
          const m = metas.at(-1) ?? {};
          return { id, label: m.label ?? 'Device', since: m.since ?? '', ...(m.role ? { role: m.role } : {}), ...(m.state ? { state: m.state } : {}), ...(m.detail ? { detail: m.detail } : {}) };
        });
        each(u => u.events.devices(created.devices));
      })
      .on('broadcast', { event: 'ping' }, ({ payload }) => {
        each(u => u.events.pinged(String(payload.label ?? 'Another device')));
        const first = [...created.users][0];
        if (first) void channel.send({ type: 'broadcast', event: 'pong', payload: { id: payload.id, to: payload.from, label: first.label } });
      })
      .on('broadcast', { event: 'command-ack' }, ({ payload }) => {
        if (payload.action === 'pause' || payload.action === 'resume') each(u => u.events.acknowledged?.(payload.action));
      })
      .on('broadcast', { event: 'pong' }, ({ payload }) => {
        each(u => {
          const started = u.sent.get(String(payload.id));
          if (payload.to !== u.deviceId || started === undefined) return;
          u.sent.delete(String(payload.id));
          u.events.answered(String(payload.label ?? 'Another device'), Math.round(u.now() - started));
        });
      })
      .subscribe(status => {
        if (status === 'SUBSCRIBED') { created.status = 'live'; void channel.track({ label, since: new Date().toISOString() }); }
        else if (status === 'CLOSED') created.status = 'closed';
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') created.status = 'error';
        each(u => u.events.state(created.status));
      });
  }
  const link = entry;
  link.users.add(me);
  events.state(link.status === 'live' ? 'connecting' : link.status);
  if (link.status === 'live') events.state('live');
  if (link.devices.length) events.devices(link.devices);
  return {
    deviceId: me.deviceId,
    ping() { const id = crypto.randomUUID(); me.sent.set(id, me.now()); void link.channel.send({ type: 'broadcast', event: 'ping', payload: { id, from: me.deviceId, label: me.label } }); },
    command(action) { void link.channel.send({ type: 'broadcast', event: 'command', payload: { action, id: crypto.randomUUID(), from: me.deviceId } }); },
    close() {
      link.users.delete(me);
      if (link.users.size) return;
      byTopic.delete(topic);
      void client.removeChannel(link.channel);
    }
  };
}
