import { useEffect, useState } from 'react';
import { words } from '../app';
import type { Config, Session } from '../session';

type Mode = 'in' | 'invite' | 'link';
export function SignIn({ session, cfg, path, onIn }: { session: Session; cfg: Config; path: string; onIn(): Promise<void> }) {
  const invite = new URLSearchParams(path.split('?')[1] ?? '').get('code');
  const [mode, setMode] = useState<Mode>(invite ? 'invite' : 'in'), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [code, setCode] = useState(invite ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [sent, setSent] = useState(false);
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError(words(e)); } finally { setBusy(false); } };
  useEffect(() => { const t = path.match(/^\/link\/([\w-]+)/)?.[1]; if (t) void run(async () => { await session.signIn('use_link', { token: t }); await onIn(); }); }, []);
  const submit = (e: React.FormEvent) => { e.preventDefault(); void run(async () => {
    if (mode === 'link') { await session.requestLink(email); setSent(true); return; }
    await session.signIn(mode === 'in' ? 'sign_in' : 'accept_invite', mode === 'in' ? { email, password } : { code, email, password }); await onIn();
  }); };
  const pick = (m: Mode) => { setMode(m); setError(''); setSent(false); };
  return <div className="signin"><div className="signin-in">
    <img src="/icons/mark.svg" alt="" width="56" height="56" /><h1>Rackd Staff</h1>
    <p>{mode === 'invite' ? 'Use the code your manager gave you and choose a password.' : mode === 'link' ? 'We will email you a link that signs you in once.' : 'Your time, schedule and team in one place.'}</p>
    {sent ? <p className="note" role="status">If that email has an account, a link is on its way. Open it on this phone.</p> :
      <form onSubmit={submit}>
        {mode === 'invite' && <label className="field"><span>Invite code</span><input value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoComplete="one-time-code" required /></label>}
        <label className="field"><span>Email</span><input type="email" inputMode="email" autoComplete="username" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        {mode !== 'link' && <label className="field"><span>{mode === 'invite' ? 'New password' : 'Password'}</span><input type="password" autoComplete={mode === 'invite' ? 'new-password' : 'current-password'} minLength={mode === 'invite' ? 10 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} required />{mode === 'invite' && <small>At least 10 characters.</small>}</label>}
        {error && <p className="note bad" role="alert">{error}</p>}
        <button className="btn" disabled={busy} aria-busy={busy}>{mode === 'in' ? 'Sign in' : mode === 'invite' ? 'Set up my account' : 'Email me a link'}</button>
      </form>}
    <div className="signin-more">{mode !== 'in' && <button className="link" onClick={() => pick('in')}>Sign in with a password</button>}{mode !== 'link' && <button className="link" onClick={() => pick('link')}>Email me a sign-in link</button>}{mode !== 'invite' && <button className="link" onClick={() => pick('invite')}>I have an invite code</button>}</div>
    <p className="small">Accounts are set up by your employer. <a href={cfg.privacyUrl} target="_blank" rel="noreferrer">Privacy</a> <a href={cfg.termsUrl} target="_blank" rel="noreferrer">Terms</a> <a href={`mailto:${cfg.supportEmail}`}>Get help</a></p>
  </div></div>;
}
