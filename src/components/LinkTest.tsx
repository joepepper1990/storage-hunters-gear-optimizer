import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { openLink, type Link, type LinkDevice } from '../data/companionLink';

/** Phase 0 check: does this device get a live signal from another device on the same account? */
export function LinkTest({ client, userId }: { client: SupabaseClient; userId: string }) {
  const [state, setState] = useState('connecting');
  const [devices, setDevices] = useState<LinkDevice[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const link = useRef<Link | undefined>(undefined);
  useEffect(() => {
    const add = (line: string) => setLog(current => [`${new Date().toLocaleTimeString()} ${line}`, ...current].slice(0, 8));
    const opened = openLink(client, userId, {
      devices: setDevices, state: setState,
      pinged: from => add(`Signal received from ${from}`),
      answered: (by, ms) => add(`${by} answered in ${ms} ms`)
    });
    link.current = opened;
    return () => opened.close();
  }, [client, userId]);
  const others = devices.filter(d => d.id !== link.current?.deviceId);
  return <div className="linkTest">
    <p className="cloudStatus"><strong>{state === 'live' ? 'Live' : state === 'connecting' ? 'Connecting…' : 'Not connected'}</strong>
      <span className="muted"> · {others.length ? `also open: ${others.map(d => d.label).join(', ')}` : 'no other device open'}</span></p>
    <button className="secondary" disabled={state !== 'live' || !others.length} onClick={() => link.current?.ping()}>Send test signal</button>
    {log.length > 0 && <ul className="plainList" aria-live="polite">{log.map((line, i) => <li key={i}>{line}</li>)}</ul>}
  </div>;
}
