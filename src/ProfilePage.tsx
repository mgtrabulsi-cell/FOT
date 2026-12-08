import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import { ArrowLeft, Bell, CalendarDays, CheckCircle2, KeyRound, Mail, Trash2 } from 'lucide-react';
import { supabase } from './services/supabaseClient';
import { deleteAccount } from './services/deleteAccount';
import OwnerUserActivity from './OwnerUserActivity';
import AdminAccessSettings from './AdminAccessSettings';
import { useSwipeBack } from './useSwipeBack';
import { disablePushNotifications, enablePushNotifications, getPushSettings, hasPushConfiguration, sendTestPushNotification, supportsPushNotifications, updatePushPreference } from './services/pushNotifications';

function PushNotificationSettings({ user }: { user: User }) {
  const [supported, setSupported] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [checking, setChecking] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [notifyScores, setNotifyScores] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [settingsRetry, setSettingsRetry] = useState(0);
  const settingsRequest = useRef(0);
  const updating = useRef(false);

  useEffect(() => {
    let active = true;
    const pushSupported = supportsPushNotifications();
    setSupported(pushSupported);
    setConfigured(hasPushConfiguration());
    if (!pushSupported || !hasPushConfiguration()) {
      setChecking(false);
      return () => { active = false; };
    }

    const checkSettings = () => {
      if (updating.current) return;
      const currentRequest = ++settingsRequest.current;
      setChecking(true);
      let timer: number | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('Notification settings check timed out.')), 10_000);
      });
      void Promise.race([getPushSettings(user.id), timeout]).then((settings) => {
        if (!active || currentRequest !== settingsRequest.current) return;
        setEnabled(settings.enabled);
        setNotifyScores(settings.notifyScores);
        setSettingsError('');
      }).catch((cause: unknown) => {
        console.error('Could not confirm device notification settings', cause);
        if (active && currentRequest === settingsRequest.current) {
          setSettingsError('Could not confirm this device’s notification status.');
        }
      }).finally(() => {
        window.clearTimeout(timer);
        if (active && currentRequest === settingsRequest.current) setChecking(false);
      });
    };
    const onVisible = () => { if (document.visibilityState === 'visible') checkSettings(); };
    checkSettings();
    window.addEventListener('focus', checkSettings);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.removeEventListener('focus', checkSettings);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user.id, settingsRetry]);

  const beginUpdate = () => {
    updating.current = true;
    settingsRequest.current++;
    setBusy(true); setChecking(false);
  };
  const finishUpdate = () => { updating.current = false; setBusy(false); };
  const enable = async () => {
    if (updating.current) return;
    beginUpdate();
    setError('');
    setMessage('');
    try {
      await enablePushNotifications(user.id, notifyScores);
      setEnabled(true);
      setSettingsError('');
      setMessage('Notifications are enabled on this device.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not enable notifications.');
    } finally {
      finishUpdate();
    }
  };

  const disable = async () => {
    if (updating.current) return;
    beginUpdate();
    setError('');
    setMessage('');
    try {
      await disablePushNotifications(user.id);
      setEnabled(false);
      setSettingsError('');
      setMessage('Notifications are turned off on this device.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not turn off notifications.');
    } finally {
      finishUpdate();
    }
  };

  const updatePreference = async (nextValue: boolean) => {
    if (updating.current) return;
    beginUpdate();
    const previousValue = notifyScores;
    setNotifyScores(nextValue);
    setError('');
    try {
      await updatePushPreference(user.id, nextValue);
      setSettingsError('');
    } catch (cause) {
      setNotifyScores(previousValue);
      setError(cause instanceof Error ? cause.message : 'Could not save this preference.');
    } finally { finishUpdate(); }
  };

  const sendTest = async () => {
    setTestBusy(true);
    setError('');
    setMessage('');
    try {
      await sendTestPushNotification();
      setMessage('A test notification was sent to this device.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send a test notification.');
    } finally {
      setTestBusy(false);
    }
  };

  return <section className="account-setting push-notifications-setting"><header><Bell size={16} /><div><b>Mobile notifications</b><small>Angle updates, favorite NFL updates, favorite NBA team quarter scores, and league-wide NBA scoring milestones and buzzer-beaters.</small></div></header><div className="account-setting-form push-settings-form">
    {!supported ? <p className="nfl-empty-note">This browser does not support push notifications.</p> : !configured ? <p className="auth-config-note">Push is not configured for this site yet.</p> : checking ? <p className="nfl-empty-note">Checking this device…</p> : settingsError ? <p className="auth-error" role="alert">{settingsError} <button type="button" onClick={() => setSettingsRetry((value) => value + 1)}>Retry</button></p> : enabled ? <>
      <p className="push-enabled-status" role="status"><CheckCircle2 size={17} aria-hidden="true" /><span><b>Notifications enabled</b><small>Active on this device · Angle alerts are on.</small></span></p>
      <label className="push-preference"><input type="checkbox" checked={notifyScores} disabled={busy} onChange={(event) => void updatePreference(event.target.checked)} />Game updates: favorite NFL games, favorite NBA team quarters, and NBA highlights</label>
      <p className="owner-users-note">NBA highlights cover any player: 35, 40, 50 and 60 points, a final PTS / REB / AST line for 35+ points, halftime buzzer-beaters, and confirmed game-winning buzzer-beaters.</p>
      <div className="push-actions"><button type="button" onClick={() => void sendTest()} disabled={testBusy}>{testBusy ? 'Sending…' : 'Send test notification'}</button><button type="button" className="push-disable-button" onClick={() => void disable()} disabled={busy}>{busy ? 'Updating…' : 'Turn off on this device'}</button></div>
    </> : <button type="button" onClick={() => void enable()} disabled={busy}>{busy ? 'Enabling…' : 'Enable on this device'}</button>}
    {supported && configured && !checking && settingsError && <button type="button" disabled={busy} onClick={() => void enable()}>{busy ? 'Enabling…' : 'Enable on this device'}</button>}
    {error && <p className="auth-error" role="alert">{error}</p>}{message && <p className="auth-notice" role="status">{message}</p>}
  </div></section>;
}

function DeleteAccountSettings({ onDeleted }: { onDeleted: (warnings: string[]) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { onDeleted(await deleteAccount(password, confirmation)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Account deletion failed. Please retry.'); }
    finally { setBusy(false); setPassword(''); }
  }
  return <section className="account-setting account-delete-setting">
    <header><Trash2 size={16} /><div><b>Delete my account</b><small>Permanently delete your account and its saved personal data.</small></div></header>
    <div className="account-setting-form">
      {!confirming ? <button className="account-delete-button" onClick={() => setConfirming(true)}>Delete my account</button> : <>
      <p>This cannot be undone. Your login, favorites, Locker Room history, notification subscriptions, admin access, and any posts and photos you uploaded (including archived LIVEWIRE content) will be deleted. Shared matchup boards remain without your account attribution.</p>
      <p>Previously downloaded public copies on other devices cannot be remotely erased. Provider backups may remain until their retention period expires.</p>
      <form onSubmit={(event) => void remove(event)}>
        <label>Current password<input type="password" autoComplete="current-password" required value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} /></label>
        <label>Type DELETE to confirm<input autoComplete="off" spellCheck={false} required pattern="DELETE" value={confirmation} disabled={busy} onChange={(event) => setConfirmation(event.target.value)} /></label>
        <div className="account-delete-actions">
          <button className="account-delete-button" disabled={busy || confirmation !== 'DELETE' || !password}>{busy ? 'Deleting account...' : 'Permanently delete my account'}</button>
          <button type="button" disabled={busy} onClick={() => { setConfirming(false); setPassword(''); setConfirmation(''); setError(''); }}>Cancel</button>
        </div>
      </form></>}
      {error && <p className="auth-error" role="alert">{error}</p>}
    </div>
  </section>;
}

export default function ProfilePage({ user, onBack, onDeleted }: { user: User; onBack: () => void; onDeleted: (warnings: string[]) => void }) {
  const profileRef = useSwipeBack<HTMLElement>(onBack);
  const currentEmail = user.email ?? '';
  const displayName = typeof user.user_metadata.display_name === 'string' && user.user_metadata.display_name.trim()
    ? user.user_metadata.display_name.trim()
    : currentEmail || 'GameWire member';
  const [email, setEmail] = useState(currentEmail);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [emailMessage, setEmailMessage] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordError, setPasswordError] = useState('');

  const joinedAt = user.created_at && !Number.isNaN(Date.parse(user.created_at))
    ? new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(user.created_at))
    : 'Unavailable';

  const updateEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) return;
    const nextEmail = email.trim();
    if (nextEmail.toLowerCase() === currentEmail.toLowerCase()) {
      setEmailError('Enter a different email address.');
      setEmailMessage('');
      return;
    }
    setEmailBusy(true);
    setEmailError('');
    setEmailMessage('');
    const { error } = await supabase.auth.updateUser({ email: nextEmail });
    if (error) setEmailError(error.message);
    else setEmailMessage('Check your inbox to confirm the email change.');
    setEmailBusy(false);
  };

  const updatePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) return;
    if (newPassword !== confirmPassword) {
      setPasswordError('The passwords do not match.');
      setPasswordMessage('');
      return;
    }
    setPasswordBusy(true);
    setPasswordError('');
    setPasswordMessage('');
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) setPasswordError(error.message);
    else {
      setPasswordMessage('Your password has been updated.');
      setNewPassword('');
      setConfirmPassword('');
    }
    setPasswordBusy(false);
  };

  return <section className="account-profile" ref={profileRef}>
    <header className="account-profile-heading"><div><span className="eyebrow">ACCOUNT</span><h2>Profile</h2></div><button className="account-back-button" onClick={onBack}><ArrowLeft size={15} />Back to GameWire</button></header>
    <section className="account-profile-summary"><span className="account-profile-avatar">{displayName.slice(0, 1).toUpperCase()}</span><span className="account-profile-identity"><b>{displayName}</b><small>{currentEmail}</small></span><span className="account-joined"><CalendarDays size={15} /><span><small>JOINED</small><b>{joinedAt}</b></span></span></section>
    <div className="account-settings-grid">
      <PushNotificationSettings key={user.id} user={user} />
      <section className="account-setting"><header><Mail size={16} /><div><b>Email address</b><small>Update the address used to sign in.</small></div></header><form className="account-setting-form" onSubmit={updateEmail}><label>New email<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>{emailError && <p className="auth-error" role="alert">{emailError}</p>}{emailMessage && <p className="auth-notice" role="status">{emailMessage}</p>}<button type="submit" disabled={emailBusy}>{emailBusy ? 'Sending confirmation…' : 'Change email'}</button></form></section>
      <section className="account-setting"><header><KeyRound size={16} /><div><b>Password</b><small>Choose a new password for your account.</small></div></header><form className="account-setting-form" onSubmit={updatePassword}><label>New password<input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required minLength={8} /></label><label>Confirm new password<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={8} /></label>{passwordError && <p className="auth-error" role="alert">{passwordError}</p>}{passwordMessage && <p className="auth-notice" role="status">{passwordMessage}</p>}<button type="submit" disabled={passwordBusy}>{passwordBusy ? 'Updating…' : 'Change password'}</button></form></section>
    </div>
    <AdminAccessSettings key={user.id} userId={user.id} />
    <OwnerUserActivity user={user} />
    <DeleteAccountSettings onDeleted={onDeleted} />
    <nav className="account-policy-links" aria-label="Privacy and support">
      <a href="https://gamewire.us/privacy.html" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
      <a href="https://gamewire.us/support.html" target="_blank" rel="noopener noreferrer">Support</a>
    </nav>
  </section>;
}
