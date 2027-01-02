'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { api, apiConfigured, AuthError, authService, compact, confirmError, newPasswordError } from '@gaf/auth';
import { AuthHeading, ErrorSummary, FormAlert, PasswordField } from '@gaf/ui';
import { LAST_WORKSPACE } from '@/components/PortalShell';
import { heldInvite } from '@/lib/live';

interface Invite { name: string; email: string; scheme: 'sea' | 'inland'; company: string }

/** The portal opens in this workspace after signing in. */
const openIn = (scheme: Invite['scheme']) => { try { localStorage.setItem(LAST_WORKSPACE, scheme); } catch { /* storage blocked */ } };

/** Opened from Green Award's invitation email: /invite/?token=… The person chooses a password, or signs in with the account they have. */
export function AcceptInvite() {
  const token = useSearchParams().get('token') ?? '';
  const [invite, setInvite] = useState<Invite | null | undefined>(token && apiConfigured ? undefined : null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !apiConfigured) return;
    let live = true;
    api<Invite>(`/portal/invites/${encodeURIComponent(token)}`).then((i) => { if (live) setInvite(i); }, () => { if (live) setInvite(null); });
    return () => { live = false; };
  }, [token]);

  const validate = () => compact({ password: newPasswordError(password), confirm: confirmError(password, confirm) });
  const errors = attempt ? validate() : {};

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!invite) return;
    if (Object.keys(validate()).length) { setAttempt((a) => a + 1); return; }
    setBusy(true);
    setServerError(null);
    try {
      const [firstName, ...rest] = invite.name.split(' ');
      await authService.signUp({
        // The company is already registered: the invitation links it, so no workspace is asked for here.
        organisation: { name: invite.company, type: '', country: '', website: '', schemes: [], fleetSize: '' },
        contact: { firstName: firstName ?? '', lastName: rest.join(' '), jobTitle: '', email: invite.email, phone: '' },
        password, acceptedTerms: false, inviteToken: token,
      });
      openIn(invite.scheme);
      setDone(true);
    } catch (err) {
      setServerError(err instanceof AuthError ? err.message : 'We could not create the account. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (invite === undefined) return <span className="spinner" aria-label="Loading" />;
  if (!invite) {
    return (
      <>
        <AuthHeading title="This link does not work" sub="The invitation is used already, has expired or is incomplete. If you have an account, sign in. Otherwise ask Green Award for a new invitation." />
        <Link className="btn primary" href="/sign-in/">Sign in</Link>
      </>
    );
  }
  if (done) {
    return (
      <>
        <AuthHeading title="Your account is made" sub={<>If you get an email to confirm <b>{invite.email}</b>, open the link in it first. Then sign in with your email and new password.</>} />
        <Link className="btn primary" href="/sign-in/">Sign in</Link>
      </>
    );
  }
  return (
    <>
      <AuthHeading title={`Welcome, ${invite.name}`} sub={<>Choose a password for <b>{invite.email}</b> to see the records of <b>{invite.company}</b>.</>} />
      <FormAlert message={serverError} />
      <ErrorSummary errors={errors} labels={{ password: 'Password', confirm: 'Confirm password' }} attempt={attempt} />
      <form className="auth-form" onSubmit={submit} noValidate>
        <PasswordField id="password" label="Password" autoComplete="new-password" showRules value={password} onChange={setPassword} error={errors.password} />
        <PasswordField id="confirm" label="Confirm password" autoComplete="new-password" value={confirm} onChange={setConfirm} error={errors.confirm} />
        <button type="submit" className="btn primary block" disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Create account'}</button>
      </form>
      <p className="auth-note">Already have an account with this email? <Link href="/sign-in/" onClick={() => { heldInvite.set(token); openIn(invite.scheme); }}>Sign in</Link></p>
    </>
  );
}
