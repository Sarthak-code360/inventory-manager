import { useState, type FormEvent } from 'react';
import { post } from '../api';
import { useAuth } from '../auth';
import { ErrorBox, Field, fieldErrors, useToast } from '../components/ui';

export function AccountPage({ forced }: { forced?: boolean }) {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next !== confirm) return setError(new Error('The new passwords do not match'));
    setBusy(true);
    try {
      await post('/api/auth/password', { current_password: current, new_password: next });
      toast('ok', 'Password changed');
      setCurrent('');
      setNext('');
      setConfirm('');
      await refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const fe = fieldErrors(error);

  return (
    <div className="page narrow">
      <h1>{forced ? 'Choose a new password' : 'Your account'}</h1>
      {forced ? (
        <p className="notice">You signed in with a temporary password. Choose your own password to continue.</p>
      ) : (
        <dl className="kv">
          <dt>Name</dt>
          <dd>{user?.name}</dd>
          <dt>Email</dt>
          <dd>{user?.email}</dd>
          <dt>Access</dt>
          <dd className="cap">{user?.role}</dd>
        </dl>
      )}
      <form className="card form" onSubmit={submit}>
        <h2>Change password</h2>
        <ErrorBox error={error} />
        <Field label="Current password" error={fe.current_password} required>
          <input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" error={fe.new_password} hint="At least 10 characters" required>
          <input type="password" autoComplete="new-password" minLength={10} required value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Repeat new password" required>
          <input type="password" autoComplete="new-password" minLength={10} required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Change password'}
        </button>
      </form>
    </div>
  );
}
