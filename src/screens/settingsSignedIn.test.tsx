// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { makeEmptyData } from '../defaults';
import { addToInbox } from '../companion/historyChanges';
import type { CompanionProposal } from '../companion/historyChanges';
import { ErrorBoundary } from '../components/ErrorBoundary';
import type { CloudSync } from '../hooks/useCloudSync';
import { cleanup, render } from '../test/dom';
import { Settings } from './Settings';

afterEach(cleanup);

/** Behaves like realtime-js: one channel per topic per client; listeners after subscribe() throw. */
function realtimeClient(companion?: Record<string, string>): SupabaseClient {
  const channels = new Map<string, { subscribed: boolean; sync?: () => void }>();
  return {
    channel(name: string) {
      const state = channels.get(name) ?? { subscribed: false };
      channels.set(name, state);
      const channel = {
        on(type: string, _f: unknown, handler: () => void) {
          if (state.subscribed) throw new Error(`cannot add \`${type}\` callbacks for realtime:${name} after \`subscribe()\`.`);
          if (type === 'presence') state.sync = handler;
          return channel;
        },
        subscribe(cb: (s: string) => void) { state.subscribed = true; cb('SUBSCRIBED'); return channel; },
        track() { state.sync?.(); return Promise.resolve('ok'); },
        presenceState: () => companion ? { 'ally-companion-1': [companion] } : {},
        send() { return Promise.resolve('ok'); }
      };
      return channel;
    },
    removeChannel() { return Promise.resolve('ok'); }
  } as unknown as SupabaseClient;
}

const signedIn = (client: SupabaseClient): CloudSync => ({
  status: 'synced', configured: true, email: 'owner@example.com', lastSynced: '2026-12-02T21:00:00Z',
  configure() {}, disconnect: async () => {}, signIn: async () => {}, signUp: async () => '', signOut: async () => {},
  syncNow() {}, useCloud() {}, keepDevice() {}, session: { client, userId: 'user-1' }
});

// The 12 items in the owner's inbox were all like this one (Item History, no matching copy).
const pending: CompanionProposal = { id: 'sale|tacticalvest|10139.23#0', kind: 'remove', target: 'gear', status: 'not-owned', candidateIds: [],
  summary: 'Tactical Vest: sold for $10,139.23. Remove it from your inventory?',
  entry: { key: 'k', utcMinute: '2026-11-30T22:11Z', name: 'Tactical Vest', mutations: [], action: 'Sold', detail: 'Sold - Quick Sell', channel: 'Quick Sell', price: 10139.23, issues: [] } };

describe('Settings when signed in (the phone case that went blank)', () => {
  it('shows the companion status and the review list together', async () => {
    const data = addToInbox(makeEmptyData(), [pending]);
    const root = await render(<Settings data={data} setData={() => {}} cloud={signedIn(realtimeClient({ label: 'Ally companion', role: 'companion', state: 'watching', detail: '42 actions logged' }))} />);
    expect(root.textContent).toContain('Ally companion: watching');
    expect(root.textContent).toContain('Tactical Vest: sold for $10,139.23');
    expect(root.textContent).toContain('Cloud sync');
  });
  it('says the companion is not running when it is not on the channel', async () => {
    const root = await render(<Settings data={makeEmptyData()} setData={() => {}} cloud={signedIn(realtimeClient())} />);
    expect(root.textContent).toContain('Ally companion: not running');
  });
});

describe('error boundary', () => {
  it('shows the error in place of the section instead of a blank app', async () => {
    const Broken = () => { throw new Error('boom'); };
    const root = await render(<><ErrorBoundary label="The test section"><Broken /></ErrorBoundary><p>rest of the app</p></>);
    expect(root.textContent).toContain('The test section hit an error.');
    expect(root.textContent).toContain('boom');
    expect(root.textContent).toContain('rest of the app');
  });
});
