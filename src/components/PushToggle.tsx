import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { disablePush, enablePush, pushState, testPush, type PushState } from '../data/push';

/** "Notify me on this phone" for changes the Ally companion needs the owner for. */
export function PushToggle({ client }: { client: SupabaseClient }) {
  const [state, setState] = useState<PushState | 'checking'>('checking');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushState().then(setState, () => setState('unsupported')); }, []);
  const run = async (task: () => Promise<PushState | void>, done?: string) => {
    setBusy(true); setMessage('');
    try { const next = await task(); if (next) setState(next); if (done) setMessage(done); }
    catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  if (state === 'checking') return null;
  return <div className="pushToggle">
    {state === 'on' && <p className="note">Notifications are on for this phone: you hear when the Ally needs you.</p>}
    {state === 'off' && <p className="muted">Get a notification when the Ally finds something it needs you to check.</p>}
    {state === 'needs-home-screen' && <p className="muted">To get notifications on an iPhone, open this site in Safari, tap Share → Add to Home Screen, then open it from the Home Screen and come back here.</p>}
    {state === 'blocked' && <p className="muted">Notifications are blocked for this app. Turn them on in the phone's Settings → Notifications → SH Optimiser.</p>}
    {state === 'unsupported' && <p className="muted">This browser cannot show notifications.</p>}
    <div className="buttonGrid">
      {state === 'off' && <button className="primary" disabled={busy} onClick={() => run(() => enablePush(client), 'Turned on.')}>Notify me on this phone</button>}
      {state === 'on' && <>
        <button className="secondary" disabled={busy} onClick={() => run(async () => { const n = await testPush(client); setMessage(n ? 'Test sent.' : 'No phone received it. Turn notifications off and on again.'); })}>Send a test</button>
        <button className="secondary" disabled={busy} onClick={() => run(() => disablePush(client), 'Turned off.')}>Turn off</button>
      </>}
    </div>
    {message && <p className="muted" role="status">{message}</p>}
  </div>;
}
