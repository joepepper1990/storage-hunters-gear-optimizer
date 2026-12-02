import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deviceLabel, openLink, type LinkDevice } from './companionLink';

/** Two fake clients joined to one in-memory channel, behaving like Realtime broadcast + presence. */
function hub() {
  type Handler = (message: { payload: Record<string, unknown> }) => void;
  const members: Array<{ key: string; handlers: Map<string, Handler>; sync?: () => void; meta?: Record<string, unknown> }> = [];
  const client = () => ({
    channel(_name: string, options: { config: { presence: { key: string } } }) {
      const me = { key: options.config.presence.key, handlers: new Map<string, Handler>(), sync: undefined as undefined | (() => void), meta: undefined as Record<string, unknown> | undefined };
      const channel = {
        on(type: string, filter: { event: string }, handler: Handler) { if (type === 'presence') me.sync = handler as unknown as () => void; else me.handlers.set(filter.event, handler); return channel; },
        subscribe(callback: (status: string) => void) { members.push(me); callback('SUBSCRIBED'); return channel; },
        track(meta: Record<string, unknown>) { me.meta = meta; members.forEach(m => m.sync?.()); return Promise.resolve('ok'); },
        presenceState: () => Object.fromEntries(members.filter(m => m.meta).map(m => [m.key, [m.meta]])),
        send(message: { event: string; payload: Record<string, unknown> }) { members.filter(m => m !== me).forEach(m => m.handlers.get(message.event)?.({ payload: message.payload })); return Promise.resolve('ok'); }
      };
      return channel;
    },
    removeChannel() { return Promise.resolve('ok'); }
  }) as unknown as SupabaseClient;
  return { client };
}

describe('companion link', () => {
  it('shows the other device and measures a test signal as a round trip', () => {
    const { client } = hub();
    const phone = { devices: [] as LinkDevice[], pinged: [] as string[], answered: [] as Array<[string, number]>, states: [] as string[] };
    const ally = { devices: [] as LinkDevice[], pinged: [] as string[], answered: [] as Array<[string, number]>, states: [] as string[] };
    const events = (log: typeof phone) => ({ devices: (list: LinkDevice[]) => { log.devices = list; }, pinged: (from: string) => { log.pinged.push(from); },
      answered: (by: string, ms: number) => { log.answered.push([by, ms]); }, state: (s: string) => { log.states.push(s); } });
    let clock = 1000;
    const a = openLink(client(), 'user-1', events(phone), 'iPhone', () => clock);
    const b = openLink(client(), 'user-1', events(ally), 'Windows PC', () => clock);
    expect(phone.states).toEqual(['connecting', 'live']);
    expect(phone.devices.map(d => d.label).sort()).toEqual(['Windows PC', 'iPhone']);
    b.ping();
    expect(phone.pinged).toEqual(['Windows PC']);
    expect(ally.answered).toEqual([['iPhone', 0]]);
    // A pong addressed to another device is ignored.
    expect(phone.answered).toEqual([]);
    clock = 1250; a.ping();
    expect(ally.pinged).toEqual(['iPhone']);
    expect(a.deviceId).not.toBe(b.deviceId);
  });
  it('shows what the Ally companion is doing and sends it pause / resume', () => {
    const { client } = hub();
    let devices: LinkDevice[] = []; const acks: string[] = [];
    const phone = openLink(client(), 'user-1', { devices: list => { devices = list; }, pinged: () => {}, answered: () => {}, state: () => {}, acknowledged: a => acks.push(a) }, 'iPhone');
    // The companion (C#) joins the same channel with role/state in its presence and answers commands.
    const received: Array<Record<string, unknown>> = [];
    const companion = (client() as unknown as { channel: (n: string, o: unknown) => {
      on: (t: string, f: { event: string }, h: (m: { payload: Record<string, unknown> }) => void) => unknown; subscribe: (c: (s: string) => void) => unknown;
      track: (m: Record<string, unknown>) => Promise<unknown>; send: (m: { type: string; event: string; payload: Record<string, unknown> }) => Promise<unknown> } })
      .channel('sh-link:user-1', { config: { presence: { key: 'ally-companion-1' } } });
    companion.on('broadcast', { event: 'command' }, ({ payload }) => { received.push(payload); void companion.send({ type: 'broadcast', event: 'command-ack', payload: { id: payload.id, action: payload.action } }); });
    companion.subscribe(() => {});
    void companion.track({ label: 'Ally companion', role: 'companion', state: 'watching', detail: '42 actions logged' });
    expect(devices.find(d => d.role === 'companion')).toMatchObject({ label: 'Ally companion', state: 'watching', detail: '42 actions logged' });
    phone.command('pause');
    expect(received).toMatchObject([{ action: 'pause' }]);
    expect(acks).toEqual(['pause']);
  });
  it('names the device from its browser', () => {
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('iPhone');
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows PC');
  });
});
