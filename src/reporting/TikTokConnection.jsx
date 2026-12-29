import React, { useEffect, useRef, useState } from 'react';
import { authorizeTikTok } from './tiktok.mjs';

const progress = {
  status: 'Checking connection…',
  start: 'Opening TikTok…',
  finish: 'Connecting TikTok…',
  disconnect: 'Disconnecting…',
};

export function TikTokStatus({ status, busy, run }) {
  const { connected, accountId, expiresAt, mode } = status;
  const expired = connected && expiresAt <= Date.now();
  return (
    <>
      <p role="status"><strong>{expired ? 'Authorization expired' : connected ? 'Connected' : 'Disconnected'}</strong>
        {accountId && <> · Account (open_id) <code>{accountId}</code></>}
        {connected && !expired && expiresAt != null && <> · Refresh access expires {new Date(expiresAt).toLocaleDateString('en-US')}</>}
      </p>
      <p>{expired ? 'Disconnect TikTok, then connect again to renew access.'
        : mode === 'off' ? 'TikTok imports are off. The Scoreboard uses the Creative tracker.'
        : mode === 'check' ? 'Check mode uses the Creative tracker until approved TikTok fields are enabled.'
        : 'Live mode imports approved TikTok metrics for completed months.'}</p>
      {connected
        ? <button type="button" className="rp-history-action" disabled={!!busy} onClick={() => run('disconnect')}>Disconnect</button>
        : <button type="button" className="reporting-primary" disabled={!!busy} onClick={() => run('start')}>Connect TikTok</button>}
    </>
  );
}

export default function TikTokConnection({ tiktok, takeCallback }) {
  const [open, setOpen] = useState(!!takeCallback);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const panel = useRef(null);
  const initialized = useRef(false);

  async function run(operation, callback) {
    if (operation === 'disconnect' && !window.confirm('Disconnect TikTok for everyone using Central Reporting?')) return;
    setBusy(operation);
    setError(callback?.error || '');
    try {
      const result = await tiktok(operation, callback);
      if (!panel.current) return;
      if (operation === 'start') {
        authorizeTikTok(result);
      } else {
        setStatus(result);
        if (result.revokeFailed) setError('Central stopped imports. Remove CrossPointe Scoreboard in TikTok settings before connecting again.');
      }
    } catch {
      // Provider errors may contain confidential query parameters.
      setError(operation === 'finish'
        ? 'Central could not confirm authorization. Check the account and permissions, then check the connection status before trying again.'
        : 'Central could not confirm the TikTok connection. Check the status and try again.');
    } finally {
      setBusy('');
    }
  }

  useEffect(() => {
    if (!open || initialized.current) return;
    initialized.current = true;
    const callback = takeCallback?.();
    if (callback) panel.current.scrollIntoView({ block: 'start' });
    run(callback?.code ? 'finish' : 'status', callback);
  }, [open, takeCallback]);

  return (
    <details className="rp-panel scoreboard-tiktok" ref={panel} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>TikTok connection</summary>
      {busy && <p role="status">{progress[busy]}</p>}
      {error && <p role="alert">{error}</p>}
      {status && <TikTokStatus status={status} busy={busy} run={run} />}
      {error && <button type="button" className="rp-history-action" disabled={!!busy}
        onClick={() => run('status')}>Check status</button>}
    </details>
  );
}
