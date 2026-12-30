import {useEffect, useState} from 'react';
import {AuthPanel} from './auth';
import type {BackendActions, BackendState} from '@/lib/types';

export function isMobileLoginPage() {
  const query = new URLSearchParams(window.location.search);
  return query.has('mobileLogin') || ['google', 'mobile'].includes(query.get('mobileSignin') || '');
}
interface Props {state: BackendState; actions: BackendActions; loading: boolean; busy: boolean; error: string}
interface RequestStatus {status: string; expiresAt: string; displayCode: string; provider?: string}

export function MobileLoginPage({state, actions, loading, busy, error: connectionError}: Props) {
  const [requestId] = useState(() => new URLSearchParams(window.location.search).get('mobileLogin'));
  const [request, setRequest] = useState<RequestStatus | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [approved, setApproved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const validId = requestId !== null && /^[a-zA-Z0-9_-]{16,128}$/.test(requestId);
  useEffect(() => {
    if (!requestId || !validId || loading) return;
    const controller = new AbortController();
    setError('');
    void fetch(`/api/mobile/auth/requests/${encodeURIComponent(requestId)}`, {credentials: 'same-origin', signal: controller.signal})
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'This mobile sign-in request is unavailable.');
        if (!controller.signal.aborted) setRequest(body);
      }).catch(cause => {if (!controller.signal.aborted) setError(cause.message);});
    return () => controller.abort();
  }, [requestId, validId, loading, attempt]);
  async function approve() {
    if (!requestId || !request || !state.auth.user || pending || busy) return;
    setPending(true); setError('');
    try {
      const response = await fetch('/api/mobile/auth/approve', {method: 'POST', credentials: 'same-origin',
        headers: {'Content-Type': 'application/json', 'X-Account-Id': state.auth.user.id}, body: JSON.stringify({requestId})});
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Mobile sign-in could not be approved.');
      setApproved(true);
    } catch (cause) {setError(cause instanceof Error ? cause.message : 'Please try again.');}
    finally {setPending(false);}
  }
  const expired = request && Date.parse(request.expiresAt) <= Date.now();
  return <div className="storefront" style={{minHeight: '100vh', background: '#f3f6fb', padding: '40px 16px', display: 'grid', placeItems: 'center'}}>
    <main className="store-modal" style={{position: 'relative', width: 'min(100%, 480px)', padding: 28, background: 'white', borderRadius: 16, border: '1px solid #dfe7f2'}}>
      <img src="/osudh24-logo.png" alt="Osudh24" style={{height: 48, objectFit: 'contain', marginBottom: 20}} />
      <h1 style={{fontSize: 25, color: '#0f2952', marginBottom: 12}}>Sign in to Osudh24 mobile</h1>
      {(error || connectionError) && <p role="alert" style={{color: '#b91c1c', margin: '16px 0'}}>{error || connectionError}</p>}
      {loading ? <p role="status">Connecting to your account…</p> : requestId && !validId ? <p>This sign-in link is invalid. Start again from the mobile app.</p>
      : approved || request?.status === 'claimed' || request?.status === 'consumed' ? <><h2>Approved</h2><p>Return to the mobile app to finish signing in. Your products, cart and orders use this same account.</p></>
      : requestId && (expired || (request && request.status !== 'pending')) ? <p>This sign-in request has closed. Start again from the mobile app.</p>
      : requestId && !request ? <><p role="status">Checking the mobile request…</p><button type="button" className="primary" onClick={() => setAttempt(value => value + 1)}>Retry</button></>
      : state.auth.user ? <>
        <p style={{margin: '12px 0'}}>Signed in as <strong>{state.auth.user.name || state.auth.user.email || state.auth.user.phone}</strong></p>
        {requestId && request ? <>
          <p>Only continue if this code matches the mobile app:</p>
          <div aria-label="Mobile confirmation code" style={{fontSize: 32, letterSpacing: 5, fontWeight: 700, color: '#1e40af', margin: '16px 0'}}>{request.displayCode}</div>
          <button type="button" className="primary w-full" disabled={busy || pending} onClick={() => void approve()}>{pending ? 'Connecting…' : 'Connect this mobile app'}</button>
        </> : <p>You can return to the mobile preview. It will refresh your signed-in account automatically.</p>}
        <button type="button" disabled={busy || pending} onClick={() => void actions.signOut()} style={{marginTop: 16, color: '#1e40af', textDecoration: 'underline'}}>Use another account</button>
      </> : <>
        {request && <p style={{margin: '12px 0'}}>Mobile code: <strong>{request.displayCode}</strong>. Sign in, then confirm the matching code.</p>}
        <AuthPanel state={state} actions={actions} busy={busy} onSuccess={() => {}} />
      </>}
      <p style={{fontSize: 12, color: '#5a6a84', marginTop: 24}}>Approve only a request you started. The app never receives your Google password or SMS code.</p>
    </main>
  </div>;
}
