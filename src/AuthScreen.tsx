import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, LogIn, UserPlus } from 'lucide-react';
import { supabase } from './services/supabaseClient';
import { getRememberDevice, setRememberDevice } from './services/authStorage';
import { withAuthDeadline } from './services/authRequest';

export function ResetPasswordScreen({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    try {
      const { error: updateError } = await withAuthDeadline(supabase.auth.updateUser({ password }));
      if (updateError) setError(updateError.message);
      else onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Password update failed. Please retry.');
    } finally { setBusy(false); }
  };

  return <main className="auth-page">
    <section className="auth-panel">
      <div className="auth-brand"><img className="brand-logo" src={`${import.meta.env.BASE_URL}gamewire-mark.png`} alt="" /><span>GAMEWIRE</span></div>
      <span className="eyebrow">NFL · GAMEWIRE</span>
      <h1>Choose a new password</h1>
      <p className="auth-description">Enter a new password for your account.</p>
      <form className="auth-form" onSubmit={submit}>
        <label>New password
          <span className="password-field">
            <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} />
            <button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((value) => !value)}>
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </span>
        </label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Save new password'}</button>
      </form>
    </section>
  </main>;
}

export default function AuthScreen({ onContinueGuest, connectionError }: { onContinueGuest?: () => void; connectionError?: string } = {}) {
  const [mode, setMode] = useState<'login' | 'signup'>(() => localStorage.getItem('gamewire-simulation-resume') ? 'signup' : 'login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [remember, setRemember] = useState(getRememberDevice);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    setNotice('');
    setRememberDevice(remember);
    try {
      if (mode === 'signup') {
        const { data, error: authError } = await withAuthDeadline(supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { display_name: displayName.trim(), notification_onboarding_pending: true } },
        }));
        if (authError) throw authError;
        if (!data.session) setNotice('Check your email to confirm your account, then sign in.');
      } else {
        const { error: authError } = await withAuthDeadline(supabase.auth.signInWithPassword({ email: email.trim(), password }));
        if (authError) throw authError;
      }
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Authentication failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const forgotPassword = async () => {
    if (!supabase) return;
    setError('');
    setNotice('');
    if (!email.trim()) {
      setError('Enter your email above, then tap Forgot my password.');
      return;
    }
    setBusy(true);
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    try {
      const { error: resetError } = await withAuthDeadline(supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo }));
      if (resetError) setError(resetError.message);
      else setNotice('If an account exists for that email, a reset link is on its way. Check your inbox.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Password reset could not connect. Please retry.');
    } finally { setBusy(false); }
  };

  return <main className="auth-page">
    <section className="auth-panel">
      <div className="auth-brand"><img className="brand-logo" src={`${import.meta.env.BASE_URL}gamewire-mark.png`} alt="" /><span>GAMEWIRE</span></div>
      {!supabase ? <>
        <span className="eyebrow">ACCOUNT SETUP</span>
        <h1>Connect your Supabase project</h1>
        <p className="auth-description">Add your project URL and publishable key to <code>.env.local</code>, then run <code>supabase/schema.sql</code> in the Supabase SQL editor to enable accounts and private favorites.</p>
        <div className="auth-config-note">Only a publishable or legacy anon key belongs in the browser. Never use a secret or service-role key here.</div>
      </> : <>
        <span className="eyebrow">NFL · GAMEWIRE</span>
        <h1>{mode === 'signup' ? 'Create your account' : 'Welcome back'}</h1>
        <p className="auth-description">{mode === 'signup' ? 'Create your account and start saving favorites immediately. No confirmation email is required.' : 'Sign in to access your saved favorites.'}</p>
        <form className="auth-form" onSubmit={submit}>
          {mode === 'signup' && <label>Display name<input autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required maxLength={60} /></label>}
          <label>Email<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <label>Password
            <span className="password-field">
              <input type={showPassword ? 'text' : 'password'} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} />
              <button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((value) => !value)}>
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </span>
          </label>
          <label className="auth-remember"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /><span>Remember this device</span></label>
          {(error || connectionError) && <p className="auth-error" role="alert">{error || connectionError}</p>}
          {(error || connectionError) && <button type="button" className="auth-mode-toggle" disabled={busy} onClick={() => {
            const url = new URL(window.location.href);
            url.searchParams.set('gw-recover', String(Date.now()));
            window.location.replace(url.href);
          }}>Reload sign-in connection</button>}
          {notice && <p className="auth-notice" role="status">{notice}</p>}
          <button className="auth-submit" type="submit" disabled={busy}>{mode === 'signup' ? <UserPlus size={16} /> : <LogIn size={16} />}{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}</button>
          {mode === 'login' && <button className="auth-mode-toggle" type="button" disabled={busy} onClick={forgotPassword}>Forgot my password</button>}
        </form>
        <button className="auth-mode-toggle" type="button" onClick={() => { setMode(mode === 'signup' ? 'login' : 'signup'); setError(''); setNotice(''); }}>{mode === 'signup' ? 'Already have an account? Sign in' : 'New to GameWire? Create an account'}</button>
        {onContinueGuest && (
          <button className="auth-guest-button" type="button" onClick={onContinueGuest}>
            Continue as guest
          </button>
        )}
      </>}
      <nav className="account-policy-links" aria-label="Privacy and support">
        <a href="https://gamewire.us/privacy.html" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
        <a href="https://gamewire.us/support.html" target="_blank" rel="noopener noreferrer">Support</a>
      </nav>
    </section>
  </main>;
}
