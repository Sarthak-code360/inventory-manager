import { useState, type FormEvent } from 'react';
import type { Location, Person } from '../../shared/types';
import { del, invalidateData, patch, post } from '../api';
import { useAuth } from '../auth';
import { useLocations, usePeople } from '../hooks';
import { ConfirmModal, DownloadCsv, Empty, ErrorBox, Field, Modal, Spinner, useToast } from '../components/ui';

function LocationsPanel() {
  const { can } = useAuth();
  const editor = can('editor');
  const admin = can('admin');
  const toast = useToast();
  const locations = useLocations();
  const [editing, setEditing] = useState<Location | 'new' | null>(null);
  const [removing, setRemoving] = useState<Location | null>(null);
  const [error, setError] = useState<unknown>(null);

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    try {
      await fn();
      toast('ok', msg);
      await invalidateData();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>Locations</h2>
        <div className="toolbar">
          <DownloadCsv sheet="locations" label="CSV" />
          {editor && <button className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>+ Add location</button>}
        </div>
      </div>
      <p className="muted small">Written as Room / Rack / Shelf / Bin. New locations typed on an item are added here automatically.</p>
      <ErrorBox error={error} />
      {locations.isLoading ? <Spinner /> : (
        <div className="table-scroll">
          <table className="data">
            <thead><tr><th>Location</th><th className="num">Items</th><th>Status</th>{editor && <th />}</tr></thead>
            <tbody>
              {(locations.data ?? []).map((l) => (
                <tr key={l.id} className={!l.active ? 'row-archived' : ''}>
                  <td>{l.label}</td>
                  <td className="num">{l.item_count}</td>
                  <td>{l.active ? 'Active' : <span className="tag">inactive</span>}</td>
                  {editor && (
                    <td className="actions-col nowrap">
                      <button className="btn btn-sm btn-ghost" onClick={() => setEditing(l)}>Edit</button>
                      <button className="btn btn-sm btn-ghost" onClick={() => act(() => patch(`/api/locations/${l.id}`, { active: !l.active }), l.active ? 'Location deactivated' : 'Location activated')}>
                        {l.active ? 'Deactivate' : 'Activate'}
                      </button>
                      {admin && l.item_count === 0 && (
                        <button className="btn btn-sm btn-danger-ghost" onClick={() => setRemoving(l)}>Delete</button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {locations.data?.length === 0 && <Empty>No locations yet.</Empty>}
        </div>
      )}
      <LocationModal value={editing} onClose={() => setEditing(null)} />
      <ConfirmModal open={!!removing} title="Delete location?" onClose={() => setRemoving(null)}
        onConfirm={async () => {
          await del(`/api/locations/${removing!.id}`);
          toast('ok', 'Location deleted');
          await invalidateData();
        }}>
        <p><strong>{removing?.label}</strong> will be removed from the list.</p>
      </ConfirmModal>
    </section>
  );
}

function LocationModal({ value, onClose }: { value: Location | 'new' | null; onClose: () => void }) {
  const toast = useToast();
  const cur = value && value !== 'new' ? value : null;
  const [f, setF] = useState({ room: '', rack: '', shelf: '', bin: '' });
  const [key, setKey] = useState<unknown>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (value !== key) {
    setKey(value);
    setF({ room: cur?.room ?? '', rack: cur?.rack ?? '', shelf: cur?.shelf ?? '', bin: cur?.bin ?? '' });
    setError(null);
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (cur) await patch(`/api/locations/${cur.id}`, f);
      else await post('/api/locations', f);
      toast('ok', cur ? 'Location updated' : 'Location added');
      await invalidateData();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Modal open={!!value} onClose={onClose} title={cur ? 'Edit location' : 'Add location'}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="grid-2">
          <Field label="Room" required><input required maxLength={80} value={f.room} onChange={set('room')} placeholder="Lab" autoFocus /></Field>
          <Field label="Rack"><input maxLength={80} value={f.rack} onChange={set('rack')} placeholder="Rack B" /></Field>
          <Field label="Shelf"><input maxLength={80} value={f.shelf} onChange={set('shelf')} placeholder="Shelf 2" /></Field>
          <Field label="Bin"><input maxLength={80} value={f.bin} onChange={set('bin')} placeholder="Bin 4" /></Field>
        </div>
        <p className="muted small">Preview: {[f.room, f.rack, f.shelf, f.bin].map((s) => s.trim()).filter(Boolean).join(' / ') || '—'}</p>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

function PeoplePanel() {
  const { can } = useAuth();
  const editor = can('editor');
  const admin = can('admin');
  const toast = useToast();
  const people = usePeople();
  const [editing, setEditing] = useState<Person | 'new' | null>(null);
  const [removingP, setRemovingP] = useState<Person | null>(null);
  const [error, setError] = useState<unknown>(null);

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    try {
      await fn();
      toast('ok', msg);
      await invalidateData();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>People</h2>
        <div className="toolbar">
          <DownloadCsv sheet="people" label="CSV" />
          {editor && <button className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>+ Add person</button>}
        </div>
      </div>
      <p className="muted small">Everyone items can be issued to. People with history can be deactivated; people never issued anything can be deleted.</p>
      <ErrorBox error={error} />
      {people.isLoading ? <Spinner /> : (
        <div className="table-scroll">
          <table className="data">
            <thead><tr><th>Name</th><th>Email</th><th className="num">Holding</th><th>Status</th>{editor && <th />}</tr></thead>
            <tbody>
              {(people.data ?? []).map((p) => (
                <tr key={p.id} className={!p.active ? 'row-archived' : ''}>
                  <td>{p.name}</td>
                  <td>{p.email}</td>
                  <td className="num">{p.open_assignments}</td>
                  <td>{p.active ? 'Active' : <span className="tag">inactive</span>}</td>
                  {editor && (
                    <td className="actions-col nowrap">
                      <button className="btn btn-sm btn-ghost" onClick={() => setEditing(p)}>Edit</button>
                      <button className="btn btn-sm btn-ghost" disabled={p.active && p.open_assignments > 0}
                        title={p.active && p.open_assignments > 0 ? 'Record their returns first' : undefined}
                        onClick={() => act(() => patch(`/api/people/${p.id}`, { active: !p.active }), p.active ? 'Person deactivated' : 'Person activated')}>
                        {p.active ? 'Deactivate' : 'Activate'}
                      </button>
                      {admin && p.total_assignments === 0 && (
                        <button className="btn btn-sm btn-danger-ghost" onClick={() => setRemovingP(p)}>Delete</button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {people.data?.length === 0 && <Empty>No people yet.</Empty>}
        </div>
      )}
      <PersonModal value={editing} onClose={() => setEditing(null)} />
      <ConfirmModal open={!!removingP} title="Delete person?" onClose={() => setRemovingP(null)}
        onConfirm={async () => {
          await del(`/api/people/${removingP!.id}`);
          toast('ok', 'Person deleted');
          await invalidateData();
        }}>
        <p><strong>{removingP?.name}</strong> will be removed from the people list.</p>
      </ConfirmModal>
    </section>
  );
}

function PersonModal({ value, onClose }: { value: Person | 'new' | null; onClose: () => void }) {
  const toast = useToast();
  const cur = value && value !== 'new' ? value : null;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [key, setKey] = useState<unknown>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (value !== key) {
    setKey(value);
    setName(cur?.name ?? '');
    setEmail(cur?.email ?? '');
    setError(null);
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (cur) await patch(`/api/people/${cur.id}`, { name, email });
      else await post('/api/people', { name, email });
      toast('ok', cur ? 'Person updated' : 'Person added');
      await invalidateData();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={!!value} onClose={onClose} title={cur ? 'Edit person' : 'Add person'}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        <Field label="Name" required><input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label="Email"><input type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function ListsPage() {
  const { can } = useAuth();
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Lists</h1><p className="page-sub">Locations and people</p></div>
        {!can('editor') && <span className="muted">Only staff can change these lists.</span>}
      </div>
      <div className="grid-lists">
        <LocationsPanel />
        <PeoplePanel />
      </div>
    </div>
  );
}
