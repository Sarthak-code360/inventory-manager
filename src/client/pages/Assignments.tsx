import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { CATEGORY_INFO, type Assignment } from '../../shared/types';
import { del, formatDate, get, invalidateData } from '../api';
import { useAuth } from '../auth';
import { usePeople } from '../hooks';
import { ConfirmModal, Empty, ErrorBox, Spinner, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { IssueModal, ReturnModal } from '../components/forms';

export function AssignmentsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'open';
  const person = params.get('person') ?? '';
  const itemQ = params.get('item') ?? '';
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const people = usePeople();
  const list = useQuery({
    queryKey: ['assignments', status, person],
    queryFn: () => {
      const p = new URLSearchParams({ status });
      if (person) p.set('person_id', person);
      return get<{ assignments: Assignment[] }>(`/api/assignments?${p}`);
    },
    select: (d) => d.assignments,
  });
  // Person lookup always shows what they hold *now*, whatever the status filter is.
  const holding = useQuery({
    queryKey: ['assignments', 'open', person],
    queryFn: () => get<{ assignments: Assignment[] }>(`/api/assignments?status=open&person_id=${person}`),
    select: (d) => d.assignments,
    enabled: !!person,
  });

  const [issuing, setIssuing] = useState(false);
  const [ret, setRet] = useState<Assignment | null>(null);
  const [remove, setRemove] = useState<Assignment | null>(null);
  const toast = useToast();

  const rows = useMemo(() => {
    const n = itemQ.trim().toLowerCase();
    return (list.data ?? []).filter((a) => !n || a.item_name.toLowerCase().includes(n) || a.item_code.toLowerCase().includes(n));
  }, [list.data, itemQ]);

  const personName = people.data?.find((p) => String(p.id) === person)?.name;
  const totalUnits = (holding.data ?? []).reduce((s, a) => s + a.qty, 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Assignments</h1>
          <p className="page-sub">Who has what</p>
        </div>
        <div className="toolbar">
          <a className="btn" href="/api/export/assignments.csv" download><Icon name="download" /> Export</a>
          {can('editor') && (
            <button className="btn btn-cta" onClick={() => setIssuing(true)}>
              <Icon name="send" /> Issue item
            </button>
          )}
        </div>
      </div>

      <div className="filterbar">
        <select value={person} onChange={(e) => setParam('person', e.target.value)} aria-label="Person">
          <option value="">All people</option>
          {(people.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {!p.active ? ' (inactive)' : ''}
            </option>
          ))}
        </select>
        <label className="search">
          <Icon name="search" />
          <input type="search" placeholder="Search item" value={itemQ} onChange={(e) => setParam('item', e.target.value)}
            aria-label="Filter by item" />
        </label>
        <div className="segmented" role="radiogroup" aria-label="Status">
          {(['open', 'returned', 'all'] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={status === s} className={status === s ? 'on' : ''}
              onClick={() => setParam('status', s === 'open' ? '' : s)}>
              {s === 'open' ? 'Open' : s === 'returned' ? 'Returned' : 'All'}
            </button>
          ))}
        </div>
      </div>

      {person && (
        <section className="card lookup">
          <h2>
            {personName} has {holding.data ? `${totalUnits} unit${totalUnits === 1 ? '' : 's'} of ${holding.data.length} item${holding.data.length === 1 ? '' : 's'}` : '…'}
          </h2>
          {holding.data && holding.data.length === 0 && <p className="muted">Holds nothing right now.</p>}
          {holding.data && holding.data.length > 0 && (
            <ul className="holding">
              {holding.data.map((a) => (
                <li key={a.id}>
                  <span className="mono">{a.item_code}</span> {a.item_name} — <strong>{a.qty}</strong> · since {formatDate(a.issued_at)}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ErrorBox error={list.error} />
      {list.isLoading ? (
        <Spinner />
      ) : (
        <div className="sheet-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>Item</th>
                <th>Person</th>
                <th className="num">Qty</th>
                <th>Issued</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} title={[a.note, a.return_note].filter(Boolean).join(' / ') || undefined}>
                  <td>
                    <Link className="item-name-link" to={`/${CATEGORY_INFO[a.category].slug}?q=${encodeURIComponent(a.item_code)}`}>{a.item_name}</Link>
                    <span className="item-meta"><span className="mono">{a.item_code}</span></span>
                  </td>
                  <td>
                    <button type="button" className="link-btn" onClick={() => setParam('person', String(a.person_id))}>
                      {a.person_name}
                    </button>
                  </td>
                  <td className="num">{a.qty}</td>
                  <td className="nowrap">{formatDate(a.issued_at)}</td>
                  <td className="nowrap">
                    {a.returned_at ? (
                      <span className="tag">Returned {formatDate(a.returned_at)}{a.returned_broken ? ` · ${a.returned_broken} broken` : ''}</span>
                    ) : (
                      <span className="tag tag-open">With them</span>
                    )}
                  </td>
                  <td className="actions-col">
                    {!a.returned_at && can('editor') && (
                      <button className="btn btn-sm" onClick={() => setRet(a)}>
                        Return
                      </button>
                    )}
                    {!a.returned_at && can('admin') && (
                      <button className="btn btn-sm btn-danger-ghost" onClick={() => setRemove(a)} aria-label="Delete this record" title="Delete (entered by mistake)">
                        <Icon name="trash" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="cards">
            {rows.map((a) => (
              <li key={a.id} className="item-card">
                <div className="item-card-title">
                  <strong>{a.qty} × {a.item_name}</strong>
                  <span className="muted small">
                    <span className="mono">{a.item_code}</span> ·{' '}
                    <button type="button" className="link-btn" onClick={() => setParam('person', String(a.person_id))}>{a.person_name}</button>
                  </span>
                  <span className="small muted">
                    Issued {formatDate(a.issued_at)}
                    {a.returned_at ? ` · returned ${formatDate(a.returned_at)}${a.returned_broken ? ` (${a.returned_broken} not working)` : ''}` : ''}
                  </span>
                </div>
                <div className="item-card-actions">
                  {a.returned_at ? <span className="tag">Returned</span> : <span className="tag tag-open">Open</span>}
                  {!a.returned_at && can('editor') && <button className="btn btn-sm" onClick={() => setRet(a)}>Return</button>}
                  {!a.returned_at && can('admin') && (
                    <button className="btn btn-sm btn-danger-ghost" onClick={() => setRemove(a)} aria-label="Delete this record"><Icon name="trash" /></button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {rows.length === 0 && <Empty>No assignments match.</Empty>}
        </div>
      )}

      <IssueModal open={issuing} onClose={() => setIssuing(false)} />
      <ReturnModal assignment={ret} onClose={() => setRet(null)} />
      <ConfirmModal open={!!remove} title="Delete this record?" onClose={() => setRemove(null)} confirmLabel="Delete record"
        onConfirm={async () => {
          await del(`/api/assignments/${remove!.id}`);
          toast('ok', 'Record deleted');
          await invalidateData();
        }}>
        {remove && (
          <>
            <p>Use this only if <strong>{remove.qty} × {remove.item_name}</strong> to <strong>{remove.person_name}</strong> was entered by mistake. The units go back to Available.</p>
            <p>If they gave it back, use <strong>Return</strong> instead so the history is kept.</p>
          </>
        )}
      </ConfirmModal>
    </div>
  );
}
