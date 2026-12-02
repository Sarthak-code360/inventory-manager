import { useState } from 'react';
import type { Assignment, Item } from '../../shared/types';
import { del, formatDate, formatDateTime, imageUrl, invalidateData, post } from '../api';
import { useAuth } from '../auth';
import { useItemDetail } from '../hooks';
import { ConfirmModal, ErrorBox, Lightbox, Modal, Spinner, useToast } from './ui';
import { Icon } from './Icon';
import { IssueModal, ItemFormModal, ReturnModal, StockModal } from './forms';

const EVENT_LABEL: Record<string, string> = {
  create: 'Added',
  receive: 'Stock arrived',
  mark_broken: 'Marked not working',
  repair: 'Repaired',
  discard: 'Thrown away',
  consume: 'Used up',
  correct: 'Counts corrected',
  issue: 'Issued',
  issue_deleted: 'Issue deleted',
  return: 'Returned',
  return_broken: 'Returned (not working)',
  archive: 'Archived',
  restore: 'Restored',
};

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? String(n) : '');

export function ItemDetailModal({ itemId, onClose }: { itemId: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const q = useItemDetail(itemId);
  const [edit, setEdit] = useState(false);
  const [issue, setIssue] = useState(false);
  const [stock, setStock] = useState<Item | null>(null);
  const [ret, setRet] = useState<Assignment | null>(null);
  const [zoom, setZoom] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteAssignment, setDeleteAssignment] = useState<Assignment | null>(null);
  const [error, setError] = useState<unknown>(null);
  const item = q.data?.item;

  const archive = async (restore: boolean) => {
    if (!item) return;
    setError(null);
    try {
      await post(`/api/items/${item.id}/${restore ? 'restore' : 'archive'}`);
      toast('ok', `${item.item_code} ${restore ? 'restored' : 'archived'}`);
      await invalidateData();
    } catch (err) {
      setError(err);
    }
  };

  const open = q.data?.assignments.filter((a) => !a.returned_at) ?? [];
  const past = q.data?.assignments.filter((a) => a.returned_at) ?? [];

  return (
    <>
      <Modal open={itemId !== null && !edit && !issue && !stock && !ret && !zoom && !confirmDelete && !deleteAssignment} onClose={onClose}
        title={item ? `${item.item_code} · ${item.name}` : 'Item'} wide>
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error ?? error} />
        {item && (
          <div className="detail">
            <div className="detail-top">
              <button type="button" className="detail-photo" onClick={() => item.image_id && setZoom(true)} disabled={!item.image_id}
                aria-label="Open full photo">
                {item.image_id ? <img src={imageUrl(item.image_id, 'thumb')} alt={item.name} /> : <span>No photo</span>}
              </button>
              <dl className="kv">
                <dt>Location</dt>
                <dd>{item.location_label ?? <span className="text-danger">Missing</span>}</dd>
                <dt>Procurement</dt>
                <dd>
                  {item.procurement_url ? (
                    <a href={item.procurement_url} target="_blank" rel="noopener noreferrer">
                      {item.vendor_name || new URL(item.procurement_url).hostname} <Icon name="external" size={13} />
                    </a>
                  ) : (
                    <span className="text-danger">Missing</span>
                  )}
                </dd>
                <dt>Type</dt>
                <dd>{item.is_consumable ? 'Consumable' : 'Issued and returned'}</dd>
                {item.notes && (
                  <>
                    <dt>Description</dt>
                    <dd className="pre">{item.notes}</dd>
                  </>
                )}
                {item.archived_at && (
                  <>
                    <dt>Archived</dt>
                    <dd>{formatDateTime(item.archived_at)}</dd>
                  </>
                )}
              </dl>
            </div>

            <div className="qty-strip">
              <div><span>Total</span><strong>{item.qty_total}</strong></div>
              <div><span>In use</span><strong>{item.qty_in_use}</strong></div>
              <div className={item.qty_not_working > 0 ? 'warn' : ''}><span>Not working</span><strong>{item.qty_not_working}</strong></div>
              <div className={item.qty_available <= 0 ? 'bad' : ''}><span>Available</span><strong>{item.qty_available}</strong></div>
            </div>

            {item.missing_fields.length > 0 && (
              <p className="notice notice-danger">Missing required: {item.missing_fields.join(', ')}</p>
            )}

            {!item.archived_at && (
              <div className="toolbar">
                {can('editor') && !item.is_consumable && (
                  <button className="btn btn-primary" onClick={() => setIssue(true)} disabled={item.qty_available <= 0}>
                    Issue to a person
                  </button>
                )}
                {can('editor') && <button className="btn" onClick={() => setEdit(true)}>Edit details / photo</button>}
                {can('editor') && <button className="btn" onClick={() => setStock(item)}>Change stock</button>}
                {can('editor') && (
                  <button className="btn btn-ghost" onClick={() => archive(false)} disabled={item.qty_in_use > 0}
                    title={item.qty_in_use > 0 ? 'Record all returns first' : 'Hide this item; its history is kept'}>
                    Archive
                  </button>
                )}
                {can('editor') && (
                  <button className="btn btn-danger-ghost" onClick={() => setConfirmDelete(true)} disabled={item.qty_in_use > 0}
                    title={item.qty_in_use > 0 ? 'Record all returns first' : 'Delete this item permanently'}>
                    <Icon name="trash" /> Delete
                  </button>
                )}
              </div>
            )}
            {item.archived_at && can('editor') && (
              <div className="toolbar">
                <button className="btn" onClick={() => archive(true)}>Restore item</button>
                <button className="btn btn-danger-ghost" onClick={() => setConfirmDelete(true)}>
                  <Icon name="trash" /> Delete permanently
                </button>
              </div>
            )}

            <h3>Held now</h3>
            {open.length === 0 ? (
              <p className="muted">Nobody holds this item.</p>
            ) : (
              <table className="mini-table">
                <thead><tr><th>Person</th><th>Qty</th><th>Issued</th><th>Note</th><th /></tr></thead>
                <tbody>
                  {open.map((a) => (
                    <tr key={a.id}>
                      <td>{a.person_name}</td>
                      <td>{a.qty}</td>
                      <td>{formatDate(a.issued_at)}</td>
                      <td>{a.note}</td>
                      <td className="actions-col">
                        {can('editor') && <button className="btn btn-sm" onClick={() => setRet(a)}>Return</button>}
                        {can('admin') && (
                          <button className="btn btn-sm btn-danger-ghost" onClick={() => setDeleteAssignment(a)} aria-label="Delete this record" title="Delete (entered by mistake)">
                            <Icon name="trash" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {past.length > 0 && (
              <details>
                <summary>Past assignments ({past.length})</summary>
                <table className="mini-table">
                  <thead><tr><th>Person</th><th>Qty</th><th>Issued</th><th>Returned</th><th>Not working</th></tr></thead>
                  <tbody>
                    {past.map((a) => (
                      <tr key={a.id}>
                        <td>{a.person_name}</td>
                        <td>{a.qty}</td>
                        <td>{formatDate(a.issued_at)}</td>
                        <td>{formatDate(a.returned_at)}</td>
                        <td>{a.returned_broken || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            )}

            <details>
              <summary>Stock history ({q.data!.events.length})</summary>
              <table className="mini-table">
                <thead><tr><th>When</th><th>What</th><th>Total</th><th>Not working</th><th>In use</th><th>By</th><th>Note</th></tr></thead>
                <tbody>
                  {q.data!.events.map((e) => (
                    <tr key={e.id}>
                      <td className="nowrap">{formatDateTime(e.created_at)}</td>
                      <td>{EVENT_LABEL[e.kind] ?? e.kind}</td>
                      <td>{signed(e.delta_total)}</td>
                      <td>{signed(e.delta_not_working)}</td>
                      <td>{signed(e.delta_in_use)}</td>
                      <td>{e.user_name}</td>
                      <td>{e.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>
        )}
      </Modal>
      {item && <ItemFormModal open={edit} onClose={() => setEdit(false)} category={item.category} item={item} />}
      {item && <IssueModal open={issue} onClose={() => setIssue(false)} item={item} />}
      <StockModal item={stock} onClose={() => setStock(null)} />
      {item && (
        <ConfirmModal open={confirmDelete} title={`Delete ${item.item_code}?`} onClose={() => setConfirmDelete(false)}
          confirmLabel="Delete item"
          onConfirm={async () => {
            await del(`/api/items/${item.id}`);
            toast('ok', `${item.item_code} deleted`);
            onClose();
            await invalidateData();
          }}>
          <p><strong>{item.name}</strong> will be removed permanently, with its photo. This cannot be undone.</p>
          {(q.data?.assignments.length ?? 0) > 0 ? (
            <p className="text-danger">Its {q.data!.assignments.length} assignment record(s) and stock history will be deleted too. To keep the history, use <strong>Archive</strong> instead.</p>
          ) : (
            <p>It has never been issued, so no history is lost.</p>
          )}
        </ConfirmModal>
      )}
      <ConfirmModal open={!!deleteAssignment} title="Delete this record?" onClose={() => setDeleteAssignment(null)}
        confirmLabel="Delete record"
        onConfirm={async () => {
          await del(`/api/assignments/${deleteAssignment!.id}`);
          toast('ok', 'Record deleted');
          await invalidateData();
        }}>
        {deleteAssignment && (
          <>
            <p>Use this only if <strong>{deleteAssignment.qty} × {deleteAssignment.item_name}</strong> to <strong>{deleteAssignment.person_name}</strong> was entered by mistake. The units go back to Available.</p>
            <p>If they gave it back, use <strong>Return</strong> instead so the history is kept.</p>
          </>
        )}
      </ConfirmModal>
      <ReturnModal assignment={ret} onClose={() => setRet(null)} />
      {item?.image_id && <Lightbox src={zoom ? imageUrl(item.image_id, 'full') : null} alt={item.name} onClose={() => setZoom(false)} />}
    </>
  );
}
