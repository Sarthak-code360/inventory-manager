import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CATEGORY_INFO, type Category, type Item } from '../../shared/types';
import { imageUrl } from '../api';
import { useAuth } from '../auth';
import { useItems, useLocations, usePeople } from '../hooks';
import { Empty, ErrorBox, Lightbox, Spinner } from '../components/ui';
import { IssueModal, ItemFormModal } from '../components/forms';
import { ItemDetailModal } from '../components/ItemDetail';
import { Icon } from '../components/Icon';

type SortKey = 'name' | 'item_code' | 'location_label' | 'assigned_to' | 'qty_available' | 'qty_total';
type View = 'all' | 'out' | 'broken' | 'incomplete';

const VIEWS: { key: View; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'out', label: 'Out of stock' },
  { key: 'broken', label: 'Not working' },
  { key: 'incomplete', label: 'Missing info' },
];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function compare(a: Item, b: Item, key: SortKey): number {
  const x = a[key];
  const y = b[key];
  if (typeof x === 'number' && typeof y === 'number') return x - y;
  if (!x && y) return 1; // empty values sort last
  if (x && !y) return -1;
  return collator.compare(String(x ?? ''), String(y ?? ''));
}

function vendorLabel(i: Item) {
  if (!i.procurement_url) return '';
  try {
    return i.vendor_name || new URL(i.procurement_url).hostname.replace(/^www\./, '');
  } catch {
    return 'Link';
  }
}

/** Available is the number people care about; the rest is one quiet line under it. */
function Stock({ i }: { i: Item }) {
  return (
    <div className="stock">
      <span className={`stock-main${i.qty_available <= 0 ? ' pill pill-bad' : ''}`}>
        {i.qty_available}
        <small> / {i.qty_total}</small>
      </span>
      <span className="stock-sub">
        {i.qty_in_use > 0 && <span>{i.qty_in_use} in use</span>}
        {i.qty_not_working > 0 && <span className="pill pill-warn">{i.qty_not_working} not working</span>}
      </span>
    </div>
  );
}

function Thumb({ i, onZoom, onOpen }: { i: Item; onZoom: () => void; onOpen: () => void }) {
  return i.image_id ? (
    <button type="button" className="thumb" onClick={onZoom} aria-label={`Open photo of ${i.name}`}>
      <img src={imageUrl(i.image_id, 'thumb')} alt="" width={60} height={60} loading="lazy" />
    </button>
  ) : (
    <button type="button" className="thumb thumb-missing" onClick={onOpen}>
      <Icon name="camera" size={18} />
    </button>
  );
}

export function ItemSheetPage({ category }: { category: Category }) {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const loc = params.get('loc') ?? '';
  const person = params.get('person') ?? '';
  const view = (params.get('view') as View) || (params.get('incomplete') === '1' ? 'incomplete' : 'all');
  const archived = params.get('archived') === '1';
  const sort = (params.get('sort') as SortKey) || 'name';
  const dir = params.get('dir') === 'desc' ? -1 : 1;

  const setParam = (k: string, v: string | boolean) => {
    const next = new URLSearchParams(params);
    next.delete('incomplete');
    if (v === '' || v === false || (k === 'view' && v === 'all')) next.delete(k);
    else next.set(k, v === true ? '1' : v);
    setParams(next, { replace: true });
  };

  const items = useItems(category, archived);
  const locations = useLocations();
  const people = usePeople();
  const [adding, setAdding] = useState(false);
  const [issueItem, setIssueItem] = useState<Item | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [zoom, setZoom] = useState<Item | null>(null);
  const [more, setMore] = useState(!!(loc || person || archived));

  const counts = useMemo(() => {
    const list = items.data ?? [];
    return {
      all: list.length,
      out: list.filter((i) => i.qty_available <= 0).length,
      broken: list.filter((i) => i.qty_not_working > 0).length,
      incomplete: list.filter((i) => i.missing_fields.length > 0).length,
    };
  }, [items.data]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (items.data ?? []).filter((i) => {
      if (needle && !i.name.toLowerCase().includes(needle) && !i.item_code.toLowerCase().includes(needle)) return false;
      if (loc && String(i.location_id) !== loc) return false;
      if (person && !i.holders.some((h) => String(h.person_id) === person)) return false;
      if (view === 'out' && i.qty_available > 0) return false;
      if (view === 'broken' && i.qty_not_working <= 0) return false;
      if (view === 'incomplete' && i.missing_fields.length === 0) return false;
      return true;
    });
    return list.sort((a, b) => compare(a, b, sort) * dir || collator.compare(a.item_code, b.item_code));
  }, [items.data, q, loc, person, view, sort, dir]);

  const toggleSort = (key: SortKey) => {
    const next = new URLSearchParams(params);
    if (sort === key) next.set('dir', dir === 1 ? 'desc' : 'asc');
    else {
      next.set('sort', key);
      next.set('dir', 'asc');
    }
    setParams(next, { replace: true });
  };

  const SortTh = ({ k, label, className = '' }: { k: SortKey; label: string; className?: string }) => (
    <th className={className} aria-sort={sort === k ? (dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="sort-btn" onClick={() => toggleSort(k)}>
        {label}
        <span className="sort-ind" aria-hidden="true">{sort === k ? (dir === 1 ? '\u25B4' : '\u25BE') : ''}</span>
      </button>
    </th>
  );

  const info = CATEGORY_INFO[category];
  const extra = [loc, person, archived].filter(Boolean).length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{info.name}</h1>
          <p className="page-sub">{items.data ? `${items.data.length} items` : ' '}</p>
        </div>
        <div className="toolbar">
          <a className="btn" href={`/api/export/${info.slug}.csv${archived ? '?include_archived=1' : ''}`} download>
            <Icon name="download" /> Export
          </a>
          {can('editor') && (
            <button className="btn btn-cta" onClick={() => setAdding(true)}>
              <Icon name="plus" /> Add item
            </button>
          )}
        </div>
      </div>

      <div className="filterbar">
        <label className="search">
          <Icon name="search" />
          <input type="search" placeholder="Search by name or ID" value={q} onChange={(e) => setParam('q', e.target.value)}
            aria-label="Search by item name" />
        </label>
        <div className="segmented" role="radiogroup" aria-label="Show">
          {VIEWS.map((v) => (
            <button key={v.key} type="button" role="radio" aria-checked={view === v.key} className={view === v.key ? 'on' : ''}
              onClick={() => setParam('view', v.key)}>
              {v.label}
              {v.key !== 'all' && counts[v.key] > 0 && <span className={`seg-count tone-${v.key === 'broken' ? 'warn' : 'bad'}`}>{counts[v.key]}</span>}
            </button>
          ))}
        </div>
        <button type="button" className={`btn btn-ghost${extra ? ' on' : ''}`} onClick={() => setMore((m) => !m)} aria-expanded={more}>
          <Icon name="filter" /> More{extra ? ` · ${extra}` : ''}
        </button>
      </div>
      {more && (
        <div className="filterbar filterbar-more">
          <select value={loc} onChange={(e) => setParam('loc', e.target.value)} aria-label="Filter by location">
            <option value="">Any location</option>
            {(locations.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
          <select value={person} onChange={(e) => setParam('person', e.target.value)} aria-label="Filter by Assigned to">
            <option value="">With anyone</option>
            {(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <label className="check"><input type="checkbox" checked={archived} onChange={(e) => setParam('archived', e.target.checked)} /> Show archived</label>
        </div>
      )}

      <ErrorBox error={items.error} />
      {items.isLoading ? (
        <Spinner />
      ) : (
        <div className="sheet-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <SortTh k="name" label="Item" className="sticky-col" />
                <SortTh k="location_label" label="Location" />
                <SortTh k="assigned_to" label="With" />
                <SortTh k="qty_available" label="Available" className="num" />
                <th className="actions-col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => {
                const missing = i.missing_fields.length > 0;
                return (
                  <tr key={i.id} className={`${missing ? 'row-bad' : ''}${i.archived_at ? ' row-archived' : ''}`}
                    title={missing ? `Missing: ${i.missing_fields.join(', ')}` : undefined}>
                    <td className="sticky-col">
                      <div className="item-cell">
                        <Thumb i={i} onZoom={() => setZoom(i)} onOpen={() => setDetailId(i.id)} />
                        <div className="item-cell-text">
                          <button type="button" className="link-btn item-name" onClick={() => setDetailId(i.id)}>{i.name}</button>
                          <span className="item-meta">
                            <span className="mono">{i.item_code}</span>
                            {i.procurement_url ? (
                              <a href={i.procurement_url} target="_blank" rel="noopener noreferrer" title={i.procurement_url}>{vendorLabel(i)} <Icon name="external" size={12} /></a>
                            ) : (
                              <span className="text-danger">no link</span>
                            )}
                            {i.is_consumable && <span className="tag">consumable</span>}
                            {i.archived_at && <span className="tag">archived</span>}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className={`loc${!i.location_label ? ' cell-missing' : ''}`}>{i.location_label ?? 'Missing'}</td>
                    <td className="assigned">{i.is_consumable ? <span className="muted">—</span> : i.assigned_to || <span className="muted">—</span>}</td>
                    <td className="num"><Stock i={i} /></td>
                    <td className="actions-col">
                      {can('editor') && !i.is_consumable && !i.archived_at && (
                        <button className="btn btn-sm" onClick={() => setIssueItem(i)} disabled={i.qty_available <= 0}>Issue</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <ul className="cards" aria-label={`${info.name} items`}>
            {rows.map((i) => (
              <li key={i.id} className={`item-card${i.missing_fields.length ? ' row-bad' : ''}${i.archived_at ? ' row-archived' : ''}`}>
                <Thumb i={i} onZoom={() => setZoom(i)} onOpen={() => setDetailId(i.id)} />
                <div className="item-card-body">
                  <button type="button" className="link-btn item-name" onClick={() => setDetailId(i.id)}>{i.name}</button>
                  <span className="item-meta">
                    <span className="mono">{i.item_code}</span>
                    <span>{i.location_label ?? <span className="text-danger">No location</span>}</span>
                  </span>
                  {i.assigned_to && <span className="item-meta">With {i.assigned_to}</span>}
                </div>
                <div className="item-card-side">
                  <Stock i={i} />
                  {can('editor') && !i.is_consumable && !i.archived_at && (
                    <button className="btn btn-sm" onClick={() => setIssueItem(i)} disabled={i.qty_available <= 0}>Issue</button>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {rows.length === 0 && (
            <Empty>
              {items.data?.length ? 'Nothing matches.' : can('editor') ? 'No items yet — use “Add item” to create the first one.' : 'No items yet.'}
            </Empty>
          )}
        </div>
      )}

      <ItemFormModal open={adding} onClose={() => setAdding(false)} category={category} />
      <IssueModal open={!!issueItem} onClose={() => setIssueItem(null)} item={issueItem} />
      <ItemDetailModal itemId={detailId} onClose={() => setDetailId(null)} />
      <Lightbox src={zoom?.image_id ? imageUrl(zoom.image_id, 'full') : null} alt={zoom?.name ?? ''} onClose={() => setZoom(null)} />
    </div>
  );
}
