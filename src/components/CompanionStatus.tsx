import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { openLink, type Link, type LinkDevice } from '../data/companionLink';

/** Whether the Ally companion is running and what it is doing, with Pause / Resume from the phone. */
export function CompanionStatus({ client, userId }: { client: SupabaseClient; userId: string }) {
  const [devices, setDevices] = useState<LinkDevice[]>([]);
  const [link, setLink] = useState<'connecting' | 'live' | 'closed' | 'error'>('connecting');
  const [sent, setSent] = useState<string>();
  const ref = useRef<Link | undefined>(undefined);
  useEffect(() => {
    let opened: Link | undefined;
    try {
      opened = openLink(client, userId, { devices: setDevices, state: setLink, pinged: () => {}, answered: () => {},
        acknowledged: action => setSent(action === 'pause' ? 'Paused.' : 'Watching again.') });
    } catch { setLink('error'); return; } // live status is optional: never take the page down
    ref.current = opened;
    return () => opened?.close();
  }, [client, userId]);
  const companion = devices.find(d => d.role === 'companion');
  if (link !== 'live') return <p className="muted">{link === 'connecting' ? 'Checking the Ally companion…' : 'Live status unavailable right now.'}</p>;
  if (!companion) return <p className="muted">Ally companion: not running. It starts with Windows on the Ally once you have opened it there.</p>;
  const paused = companion.state === 'paused';
  return <div className="companionStatus">
    <p><strong>Ally companion: {companion.state ?? 'running'}</strong>{companion.detail ? <span className="muted"> · {companion.detail}</span> : null}</p>
    <div className="buttonGrid">
      <button className="secondary" onClick={() => { setSent(undefined); ref.current?.command(paused ? 'resume' : 'pause'); }}>{paused ? 'Resume watching' : 'Pause watching'}</button>
    </div>
    {sent && <p className="muted" role="status">{sent}</p>}
  </div>;
}
