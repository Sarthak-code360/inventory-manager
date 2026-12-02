import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CATEGORY_INFO,
  STOCK_ACTIONS,
  STOCK_ACTION_INFO,
  type Assignment,
  type Category,
  type Item,
  type StockAction,
} from '../../shared/types';
import { api, compressImage, formatDate, imageUrl, invalidateData, patch, post, todayLocal } from '../api';
import { useItems, useLocations, usePeople, useRecipients } from '../hooks';
import { ErrorBox, Field, fieldErrors, Modal, useToast } from './ui';
import { Icon } from './Icon';
import { Combobox, type ComboOption } from './Combobox';
import { useAuth } from '../auth';

// ---------- Live camera (getUserMedia): works on laptops and phones ----------
const cameraSupported = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;

function cameraError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Camera access was blocked. Click the camera icon in the address bar, allow access, then try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device.';
  if (name === 'NotReadableError') return 'The camera is being used by another app. Close it and try again.';
  return 'Could not start the camera.';
}

export function CameraModal({ open, onClose, onCapture }: { open: boolean; onClose: () => void; onCapture: (f: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [canSwitch, setCanSwitch] = useState(false);

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let cancelled = false;
    setReady(false);
    setError(null);
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } },
          audio: false,
        });
        if (cancelled || !video.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.current.srcObject = stream;
        await video.current.play().catch(() => undefined);
        setReady(true);
        const devices = await navigator.mediaDevices.enumerateDevices();
        setCanSwitch(devices.filter((d) => d.kind === 'videoinput').length > 1);
      } catch (e) {
        if (!cancelled) setError(cameraError(e));
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop()); // always release the camera light
    };
  }, [open, facing]);

  const capture = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')!.drawImage(v, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return setError('Could not capture the photo. Try again.');
        onCapture(new File([blob], 'camera.jpg', { type: 'image/jpeg' }));
        onClose();
      },
      'image/jpeg',
      0.9,
    );
  };

  return (
    <Modal open={open} onClose={onClose} title="Take photo">
      <div className="camera">
        <div className="camera-view">
          <video ref={video} playsInline muted autoPlay className={facing === 'user' ? 'mirror' : ''} />
          {!ready && !error && <span className="camera-msg">Starting camera…</span>}
          {error && <span className="camera-msg camera-err">{error}</span>}
        </div>
        <div className="form-actions">
          {canSwitch && (
            <button type="button" className="btn btn-ghost" onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}>
              Switch camera
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary btn-shutter" onClick={capture} disabled={!ready}>
            Capture
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Photo picker: live camera, or a file ----------
export function PhotoInput({
  value,
  onChange,
  existing,
}: {
  value: File | null;
  onChange: (f: File | null) => void;
  existing?: string | null;
}) {
  const cam = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (value ? URL.createObjectURL(value) : null), [value]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const shown = preview ?? (existing ? imageUrl(existing, 'thumb') : null);
  const [camera, setCamera] = useState(false);
  const pick = (f: File | undefined) => f && onChange(f);
  // Live camera where the browser allows it; otherwise (e.g. a phone on plain http) the OS camera via capture=.
  const takePhoto = () => (cameraSupported() ? setCamera(true) : cam.current?.click());
  return (
    <div className="photo-input">
      <div className="photo-preview">{shown ? <img src={shown} alt="Item photo preview" /> : <span>No photo</span>}</div>
      <div className="photo-actions">
        <button type="button" className="btn" onClick={takePhoto}>
          <Icon name="camera" /> Take photo
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => file.current?.click()}>
          Choose file
        </button>
        {value && (
          <button type="button" className="btn btn-link" onClick={() => onChange(null)}>
            Remove
          </button>
        )}
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target.files?.[0])} />
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
      <CameraModal open={camera} onClose={() => setCamera(false)} onCapture={onChange} />
    </div>
  );
}

// ---------- Create / edit item ----------
export function ItemFormModal({
  open,
  onClose,
  category,
  item,
}: {
  open: boolean;
  onClose: () => void;
  category: Category;
  item?: Item | null;
}) {
  const toast = useToast();
  const locations = useLocations();
  const editing = !!item;
  const [f, setF] = useState({
    name: '',
    location: '',
    vendor_name: '',
    procurement_url: 'https://',
    qty_total: '1',
    qty_not_working: '0',
    is_consumable: false,
    notes: '',
  });
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPhoto(null);
    setF({
      name: item?.name ?? '',
      location: item?.location_label ?? '',
      vendor_name: item?.vendor_name ?? '',
      procurement_url: item?.procurement_url ?? 'https://',
      qty_total: String(item?.qty_total ?? 1),
      qty_not_working: String(item?.qty_not_working ?? 0),
      is_consumable: item?.is_consumable ?? false,
      notes: item?.notes ?? '',
    });
  }, [open, item]);

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await patch(`/api/items/${item!.id}`, {
          name: f.name,
          location: f.location,
          vendor_name: f.vendor_name,
          procurement_url: f.procurement_url,
          is_consumable: f.is_consumable,
          notes: f.notes,
        });
        if (photo) {
          const fd = new FormData();
          fd.append('image', await compressImage(photo), 'photo.jpg');
          await api('PUT', `/api/items/${item!.id}/image`, fd);
        }
        toast('ok', `${item!.item_code} updated`);
      } else {
        const fd = new FormData();
        fd.append('category', category);
        for (const [k, v] of Object.entries(f)) fd.append(k, String(v));
        if (photo) fd.append('image', await compressImage(photo), 'photo.jpg');
        const r = await post<{ item: Item }>('/api/items', fd);
        toast('ok', `${r.item.item_code} added`);
      }
      await invalidateData();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const fe = fieldErrors(error);
  const suggestions = (locations.data ?? []).filter((l) => l.active);

  return (
    <Modal open={open} onClose={onClose} title={editing ? `Edit ${item!.item_code}` : `Add item · ${CATEGORY_INFO[category].name}`}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        <Field label="Item name" error={fe.name} hint="Include size or model where it matters, e.g. “M3 × 10 mm screw”" required>
          <input required maxLength={200} value={f.name} onChange={set('name')} autoFocus />
        </Field>
        <Field label="Image" hint={!editing ? 'Required. You can add it later, but the row stays highlighted until you do.' : undefined} required>
          <PhotoInput value={photo} onChange={setPhoto} existing={item?.image_id} />
        </Field>
        <Field label="Location in office" error={fe.location} required hint="Write it as Room / Rack / Shelf / Bin — e.g. Lab / Rack B / Shelf 2 / Bin 4">
          <input required maxLength={330} value={f.location} onChange={set('location')} list="location-suggestions"
            placeholder="Lab / Rack B / Shelf 2 / Bin 4" autoComplete="off" />
          <datalist id="location-suggestions">
            {suggestions.map((l) => <option key={l.id} value={l.label} />)}
          </datalist>
        </Field>
        <div className="grid-2">
          <Field label="Vendor name" error={fe.vendor_name}>
            <input maxLength={200} value={f.vendor_name} onChange={set('vendor_name')} placeholder="e.g. Robu.in" />
          </Field>
          <Field label="Procurement link" error={fe.procurement_url} required>
            <input type="url" required pattern="https://.+" maxLength={2000} value={f.procurement_url} onChange={set('procurement_url')}
              title="Must start with https://" />
          </Field>
        </div>
        {!editing && (
          <div className="grid-2">
            <Field label="Qty: Total" error={fe.qty_total} hint="Every unit the office owns, working or not" required>
              <input type="number" inputMode="numeric" min={0} step={1} required value={f.qty_total} onChange={set('qty_total')} />
            </Field>
            <Field label="Qty: Not working" error={fe.qty_not_working} required>
              <input type="number" inputMode="numeric" min={0} max={Number(f.qty_total) || 0} step={1} required
                value={f.qty_not_working} onChange={set('qty_not_working')} />
            </Field>
          </div>
        )}
        {editing && <p className="muted small">Quantities are changed with “Change stock” (inventory owner) and by issuing / returning.</p>}
        <label className="check">
          <input type="checkbox" checked={f.is_consumable} onChange={(e) => setF((s) => ({ ...s, is_consumable: e.target.checked }))} />
          Consumable (used up, not issued and returned — e.g. screws, filament, paper)
        </label>
        <Field label="Description" error={fe.notes}>
          <textarea rows={2} maxLength={2000} value={f.notes} onChange={set('notes')} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add item'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Issue to a person ----------
export function IssueModal({ open, onClose, item }: { open: boolean; onClose: () => void; item?: Item | null }) {
  const toast = useToast();
  const recipients = useRecipients();
  const allItems = useItems(undefined, false);
  const [itemId, setItemId] = useState('');
  const [recipient, setRecipient] = useState('');
  const [qty, setQty] = useState('1');
  const [date, setDate] = useState(todayLocal());
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const { can } = useAuth();
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addBusy, setAddBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setItemId(item ? String(item.id) : '');
    setRecipient('');
    setQty('1');
    setDate(todayLocal());
    setNote('');
    setError(null);
    setAddOpen(false);
    setAddName('');
  }, [open, item]);

  const addPerson = async () => {
    if (!addName.trim()) return;
    setAddBusy(true);
    setError(null);
    try {
      const r = await post<{ person: { id: number } }>('/api/people', { name: addName.trim() });
      await invalidateData();
      setRecipient(`p:${r.person.id}`);
      setAddName('');
      setAddOpen(false);
    } catch (err) {
      setError(err);
    } finally {
      setAddBusy(false);
    }
  };

  const itemOptions: ComboOption[] = (allItems.data ?? [])
    .filter((i) => !i.archived_at)
    .map((i) => ({
      id: String(i.id),
      label: i.name,
      sub: `${i.item_code} · ${CATEGORY_INFO[i.category].name.split(' ')[0]} · ${
        i.is_consumable ? 'consumable (used up, not issued)' : i.qty_available + ' available'
      }`,
      disabled: i.is_consumable || i.qty_available <= 0,
    }));
  const personOptions: ComboOption[] = (recipients.data ?? []).map((r) => ({
    id: r.token,
    label: r.name,
    group: r.grp,
    sub: r.grp === 'Users' ? `sign-in user${r.detail ? ' · ' + r.detail : ''}` : undefined,
  }));
  const selected = item ?? (allItems.data ?? []).find((i) => String(i.id) === itemId) ?? null;
  const available = selected?.qty_available ?? 0;
  const over = Number(qty) > available;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/api/assignments', { item_id: Number(selected?.id), recipient, qty: Number(qty), issued_at: date, note });
      const who = personOptions.find((o) => o.id === recipient)?.label;
      toast('ok', `Issued ${qty} × ${selected?.name} to ${who}`);
      await invalidateData();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const fe = fieldErrors(error);

  return (
    <Modal open={open} onClose={onClose} title="Issue item to a person">
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        {item ? (
          <p className="issue-item">
            <strong>{item.item_code}</strong> {item.name} · <span className={item.qty_available === 0 ? 'text-danger' : ''}>{item.qty_available} available</span>
          </p>
        ) : (
          <Field label="Item" required>
            <Combobox value={itemId} onChange={setItemId} options={itemOptions} autoFocus
              placeholder="Search any item by name, ID or description" emptyText="No matching item" />
          </Field>
        )}
        <Field label="Person" error={fe.person_id} required
          hint="Shows your People list and your sign-in Users together. Issuing to a user adds them as a person automatically.">
          <Combobox value={recipient} onChange={setRecipient} options={personOptions}
            placeholder="Search people or users" emptyText="No match — add a new person below" />
          {can('editor') &&
            (addOpen ? (
              <div className="inline-add">
                <input value={addName} onChange={(e) => setAddName(e.target.value)} placeholder="New person's name" maxLength={120}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addPerson(); } }} autoFocus />
                <button type="button" className="btn btn-sm btn-primary" onClick={() => void addPerson()} disabled={addBusy}>Add</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAddOpen(false)}>Cancel</button>
              </div>
            ) : (
              <button type="button" className="btn-link" onClick={() => setAddOpen(true)}>+ Add a new person</button>
            ))}
        </Field>
        <div className="grid-2">
          <Field label="Qty" error={fe.qty ?? (over && selected ? `Only ${available} available` : undefined)} required>
            <input type="number" inputMode="numeric" min={1} step={1} max={Math.max(available, 1)} required value={qty}
              onChange={(e) => setQty(e.target.value)} className={over ? 'invalid' : ''} />
          </Field>
          <Field label="Date issued" error={fe.issued_at} required>
            <input type="date" required max={todayLocal()} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Note">
          <input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional, e.g. project name" />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || over || !selected || available <= 0}>
            {busy ? 'Saving…' : 'Issue'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Record a return ----------
export function ReturnModal({ assignment, onClose }: { assignment: Assignment | null; onClose: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(todayLocal());
  const [broken, setBroken] = useState('0');
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!assignment) return;
    setDate(todayLocal());
    setBroken('0');
    setNote('');
    setError(null);
  }, [assignment]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!assignment) return;
    setBusy(true);
    setError(null);
    try {
      await post(`/api/assignments/${assignment.id}/return`, { returned_at: date, broken_qty: Number(broken), note });
      toast('ok', `Return recorded for ${assignment.item_name}`);
      await invalidateData();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const fe = fieldErrors(error);
  const beforeIssue = assignment && date < assignment.issued_at;

  return (
    <Modal open={!!assignment} onClose={onClose} title="Record a return">
      {assignment && (
        <form className="form" onSubmit={submit}>
          <ErrorBox error={error} />
          <p>
            <strong>{assignment.person_name}</strong> returns <strong>{assignment.qty} × {assignment.item_name}</strong>{' '}
            <span className="muted">({assignment.item_code}, issued {formatDate(assignment.issued_at)})</span>
          </p>
          <div className="grid-2">
            <Field label="Date returned" error={fe.returned_at ?? (beforeIssue ? 'Must be on or after the date issued' : undefined)} required>
              <input type="date" required min={assignment.issued_at} max={todayLocal()} value={date}
                onChange={(e) => setDate(e.target.value)} className={beforeIssue ? 'invalid' : ''} />
            </Field>
            <Field label="How many are not working?" error={fe.broken_qty} hint="These go to Not working" required>
              <input type="number" inputMode="numeric" min={0} max={assignment.qty} step={1} required value={broken}
                onChange={(e) => setBroken(e.target.value)} />
            </Field>
          </div>
          <Field label="Note">
            <input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional, e.g. what is broken" />
          </Field>
          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy || !!beforeIssue}>
              {busy ? 'Saving…' : 'Record return'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// ---------- Stock changes (inventory owner) ----------
export function StockModal({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const toast = useToast();
  const [action, setAction] = useState<StockAction>('receive');
  const [qty, setQty] = useState('1');
  const [total, setTotal] = useState('0');
  const [nw, setNw] = useState('0');
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!item) return;
    setAction('receive');
    setQty('1');
    setTotal(String(item.qty_total));
    setNw(String(item.qty_not_working));
    setNote('');
    setError(null);
  }, [item]);

  if (!item) return <Modal open={false} onClose={onClose} title="">{null}</Modal>;

  const n = Number(qty) || 0;
  const limit: Partial<Record<StockAction, number>> = {
    mark_broken: item.qty_available,
    repair: item.qty_not_working,
    discard: item.qty_not_working,
    consume: item.qty_available,
  };
  const max = limit[action];
  const preview = (() => {
    if (action === 'correct') {
      const t = Number(total) || 0;
      const w = Number(nw) || 0;
      return { total: t, nw: w, available: t - item.qty_in_use - w };
    }
    const d = { receive: [n, 0], mark_broken: [0, n], repair: [0, -n], discard: [-n, -n], consume: [-n, 0] }[action];
    const t = item.qty_total + d[0];
    const w = item.qty_not_working + d[1];
    return { total: t, nw: w, available: t - item.qty_in_use - w };
  })();
  const invalid = preview.available < 0 || preview.nw < 0 || (max !== undefined && n > max);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body =
        action === 'correct'
          ? { action, qty_total: Number(total), qty_not_working: Number(nw), note }
          : { action, qty: Number(qty), note };
      await post(`/api/items/${item.id}/stock`, body);
      toast('ok', `${item.item_code}: ${STOCK_ACTION_INFO[action].label.toLowerCase()}`);
      await invalidateData();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const options = STOCK_ACTIONS.filter((a) => a !== 'consume' || item.is_consumable);
  return (
    <Modal open={!!item} onClose={onClose} title={`Change stock · ${item.item_code}`}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        <p className="muted">{item.name}</p>
        <div className="radio-list" role="radiogroup">
          {options.map((a) => (
            <label key={a} className={`radio${action === a ? ' on' : ''}`}>
              <input type="radio" name="action" value={a} checked={action === a} onChange={() => setAction(a)} />
              <span>
                <strong>{STOCK_ACTION_INFO[a].label}</strong>
                <small>{STOCK_ACTION_INFO[a].help}</small>
              </span>
            </label>
          ))}
        </div>
        {action === 'correct' ? (
          <div className="grid-2">
            <Field label="Qty: Total" required>
              <input type="number" min={0} step={1} required value={total} onChange={(e) => setTotal(e.target.value)} />
            </Field>
            <Field label="Qty: Not working" required>
              <input type="number" min={0} step={1} required value={nw} onChange={(e) => setNw(e.target.value)} />
            </Field>
          </div>
        ) : (
          <Field label="Quantity" hint={max !== undefined ? `Up to ${max}` : undefined} required>
            <input type="number" inputMode="numeric" min={1} max={max} step={1} required value={qty} onChange={(e) => setQty(e.target.value)} />
          </Field>
        )}
        <Field label={action === 'correct' ? 'Reason' : 'Note'} required={action === 'correct'}>
          <input maxLength={500} required={action === 'correct'} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <table className="mini-table">
          <thead>
            <tr>
              <th />
              <th>Total</th>
              <th>In use</th>
              <th>Not working</th>
              <th>Available</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>Now</th>
              <td>{item.qty_total}</td>
              <td>{item.qty_in_use}</td>
              <td>{item.qty_not_working}</td>
              <td>{item.qty_available}</td>
            </tr>
            <tr className={invalid ? 'row-bad' : ''}>
              <th>After</th>
              <td>{preview.total}</td>
              <td>{item.qty_in_use}</td>
              <td>{preview.nw}</td>
              <td>{preview.available}</td>
            </tr>
          </tbody>
        </table>
        {invalid && <p className="text-danger small">In use + Not working cannot be more than Total.</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || invalid}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
