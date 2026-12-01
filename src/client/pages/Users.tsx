import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ROLES, type Role, type User } from '../../shared/types';
import { del, formatDateTime, get, invalidateData, patch, post } from '../api';
import { useAuth } from '../auth';
import { ConfirmModal, ErrorBox, Field, fieldErrors, Modal, Spinner, useToast } from '../components/ui';

const ROLE_HELP: Record<(typeof ROLES)[number], string> = {
  admin: 'Everything, incl. stock changes, Lists, users and archiving',
  editor: 'Add items, edit details, record issues and returns',
  viewer: 'View, search and filter only',
};

function randomPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('');
}

export function UsersPage() {
  const { user: me } = useAuth();
  const toast = useToast();
  const users = useQuery({ queryKey: ['users'], queryFn: () => get<{ users: User[] }>('/api/users'), select: (d) => d.users });
  const [adding, setAdding] = useState(false);
  const [reset, setReset] = useState<{ user: User; password: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [removing, setRemoving] = useState<User | null>(null);

  const update = async (u: User, body: Partial<User> & { password?: string }, msg: string) => {
    setError(null);
    try {
      await patch(`/api/users/${u.id}`, body);
      toast('ok', msg);
      await invalidateData();
      return true;
    } catch (err) {
      setError(err);
      return false;
    }
  };

  const doReset = async (u: User) => {
    const password = randomPassword();
    if (await update(u, { password }, `Password reset for ${u.name}`)) setReset({ user: u, password });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Users</h1><p className="page-sub">Who can sign in, and what they can do</p></div>
        <button className="btn btn-cta" onClick={() => setAdding(true)}>+ Add user</button>
      </div>
      <dl className="roles-help">
        {ROLES.map((r) => (
          <div key={r}><dt className="cap">{r}</dt><dd>{ROLE_HELP[r]}</dd></div>
        ))}
      </dl>
      <ErrorBox error={error} />
      {users.isLoading ? <Spinner /> : (
        <div className="table-scroll card">
          <table className="data">
            <thead><tr><th>Name</th><th>Email</th><th>Access</th><th>Status</th><th>Last sign-in</th><th /></tr></thead>
            <tbody>
              {(users.data ?? []).map((u) => (
                <tr key={u.id} className={!u.active ? 'row-archived' : ''}>
                  <td>{u.name}{u.id === me?.id && <span className="tag">you</span>}</td>
                  <td>{u.email}</td>
                  <td>
                    {u.role === 'dev' ? (
                      <span className="role role-admin cap">owner</span>
                    ) : (
                      <select value={u.role} disabled={u.id === me?.id} aria-label={`Access for ${u.name}`}
                        onChange={(e) => update(u, { role: e.target.value as Role }, `${u.name} is now ${e.target.value}`)}>
                        {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>
                    )}
                  </td>
                  <td>{u.active ? (u.must_change_password ? 'Temporary password' : 'Active') : <span className="tag">deactivated</span>}</td>
                  <td className="nowrap">{u.last_login_at ? formatDateTime(u.last_login_at) : 'Never'}</td>
                  <td className="actions-col nowrap">
                    {u.id !== me?.id && u.role !== 'dev' && (
                      <>
                        <button className="btn btn-sm btn-ghost" onClick={() => doReset(u)}>Reset password</button>
                        <button className="btn btn-sm btn-ghost" onClick={() => update(u, { active: !u.active }, u.active ? `${u.name} deactivated` : `${u.name} reactivated`)}>
                          {u.active ? 'Deactivate' : 'Reactivate'}
                        </button>
                        <button className="btn btn-sm btn-danger-ghost" onClick={() => setRemoving(u)}>Delete</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmModal open={!!removing} title="Delete user?" onClose={() => setRemoving(null)} confirmLabel="Delete user"
        onConfirm={async () => {
          await del(`/api/users/${removing!.id}`);
          toast('ok', `${removing!.name} deleted`);
          await invalidateData();
        }}>
        <p><strong>{removing?.name}</strong> ({removing?.email}) will no longer be able to sign in. This cannot be undone.</p>
        <p>Items and records they added are kept. To block access temporarily instead, use <strong>Deactivate</strong>.</p>
      </ConfirmModal>
      <AddUserModal open={adding} onClose={() => setAdding(false)} onCreated={(user, password) => setReset({ user, password })} />
      <Modal open={!!reset} onClose={() => setReset(null)} title="Temporary password">
        {reset && (
          <div className="form">
            <p>Give this password to <strong>{reset.user.name}</strong> ({reset.user.email}). They must choose a new one when they sign in. It will not be shown again.</p>
            <code className="secret">{reset.password}</code>
            <div className="form-actions">
              <button className="btn" onClick={() => navigator.clipboard?.writeText(reset.password).then(() => toast('ok', 'Copied'))}>Copy</button>
              <button className="btn btn-primary" onClick={() => setReset(null)}>Done</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function AddUserModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (u: User, pw: string) => void }) {
  const [f, setF] = useState({ name: '', email: '', role: 'viewer' as (typeof ROLES)[number] });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const password = randomPassword();
    try {
      const r = await post<{ user: User }>('/api/users', { ...f, password });
      await invalidateData();
      setF({ name: '', email: '', role: 'viewer' });
      onClose();
      onCreated(r.user, password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const fe = fieldErrors(error);
  return (
    <Modal open={open} onClose={onClose} title="Add user">
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        <Field label="Name" error={fe.name} required><input required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Email" error={fe.email} required><input type="email" required maxLength={254} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Access" hint={ROLE_HELP[f.role]} required>
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as (typeof ROLES)[number] })}>
            {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </Field>
        <p className="muted small">A temporary password is generated and shown once after you save.</p>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Add user'}</button>
        </div>
      </form>
    </Modal>
  );
}
