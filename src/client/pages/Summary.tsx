import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { CATEGORY_INFO, type Assignment, type CategorySummary, type Summary } from '../../shared/types';
import { formatDate, get } from '../api';
import { useAuth } from '../auth';
import { ErrorBox, Spinner } from '../components/ui';
import { IssueModal } from '../components/forms';
import { Icon } from '../components/Icon';
import { Combobox, type ComboOption } from '../components/Combobox';
import { useItems } from '../hooks';

const SERIES = [
  { key: 'available', label: 'Available', cls: 's-available' },
  { key: 'in_use', label: 'In use', cls: 's-inuse' },
  { key: 'not_working', label: 'Not working', cls: 's-broken' },
] as const;

function Tile({ label, value, sub, tone, icon }: { label: string; value: number; sub: string; tone?: 'bad' | 'warn' | 'good'; icon: string }) {
  return (
    <div className="tile">
      <div className="tile-label">
        {label}
        <Icon name={icon} size={15} />
      </div>
      <div className="tile-value">{value.toLocaleString()}</div>
      <div className={`tile-sub${tone ? ' tone-' + tone : ''}`}>{sub}</div>
    </div>
  );
}

/** One stacked bar per category: Available | In use | Not working. */
function StockBars({ rows }: { rows: CategorySummary[] }) {
  const [tip, setTip] = useState<{ cat: string; text: string } | null>(null);
  return (
    <div className="bars">
      <div className="legend" aria-hidden="true">
        {SERIES.map((s) => (
          <span key={s.key}>
            <i className={`swatch ${s.cls}`} />
            {s.label}
          </span>
        ))}
      </div>
      {rows.map((c) => {
        const name = CATEGORY_INFO[c.category].name.split(' ')[0];
        const label = SERIES.map((s) => `${s.label} ${c[s.key]}`).join(', ');
        return (
          <div key={c.category} className="bar-row">
            <Link to={`/${CATEGORY_INFO[c.category].slug}`} className="bar-name">{name}</Link>
            <div className="bar" role="img" aria-label={`${name}: ${label} of ${c.total} units`} onMouseLeave={() => setTip(null)}>
              {c.total === 0 && <div className="bar-empty" />}
              {SERIES.map((s) =>
                c[s.key] > 0 ? (
                  <div key={s.key} className={`seg ${s.cls}`} style={{ flexGrow: c[s.key] }}
                    onMouseEnter={() => setTip({ cat: c.category, text: `${s.label}: ${c[s.key]} of ${c.total} (${Math.round((c[s.key] / c.total) * 100)}%)` })} />
                ) : null,
              )}
              {tip?.cat === c.category && <div className="bar-tip">{tip.text}</div>}
            </div>
            <span className="bar-total">{c.total.toLocaleString()}</span>
          </div>
        );
      })}
    </div>
  );
}

export function SummaryPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [issuing, setIssuing] = useState(false);
  const allItems = useItems(undefined, false);
  const searchOptions: ComboOption[] = (allItems.data ?? []).map((i) => ({
    id: String(i.id),
    label: i.name,
    sub: `${i.item_code} · ${CATEGORY_INFO[i.category].name.split(' ')[0]} · ${i.qty_available} available`,
  }));
  const goToItem = (id: string) => {
    const it = (allItems.data ?? []).find((x) => String(x.id) === id);
    if (it) navigate(`/${CATEGORY_INFO[it.category].slug}?q=${encodeURIComponent(it.item_code)}`);
  };
  const s = useQuery({ queryKey: ['summary'], queryFn: () => get<Summary>('/api/summary') });
  const open = useQuery({
    queryKey: ['assignments', 'open', ''],
    queryFn: () => get<{ assignments: Assignment[] }>('/api/assignments?status=open'),
    select: (d) => d.assignments,
  });
  const holders = new Set((open.data ?? []).map((a) => a.person_id)).size;

  const attention = s.data
    ? [
        ...s.data.zero_available.map((i) => ({ i, tone: 'bad' as const, meta: 'none available' })),
        ...s.data.not_working.map((i) => ({ i, tone: 'warn' as const, meta: `${i.qty_not_working} not working` })),
      ]
    : [];

  return (
    <div className="page">
      <h1 className="sr-only">Overview</h1>
      <div className="page-head">
        <div className="toolbar">
          <a className="btn" href="/api/export/summary.csv" download>
            <Icon name="download" /> Export
          </a>
          <Link className="btn" to="/assignments">
            <Icon name="swap" /> Assignments
          </Link>
        </div>
        <div className="head-right">
          <div className="global-search">
            <Combobox value="" onChange={goToItem} options={searchOptions} inputId="overview-search"
              placeholder="Search all items…" emptyText="No matching item" />
          </div>
          {can('editor') && (
            <button className="btn btn-cta" onClick={() => setIssuing(true)}>
              <Icon name="send" /> Issue an item
            </button>
          )}
        </div>
      </div>

      <ErrorBox error={s.error} />
      {s.isLoading && <Spinner />}
      {s.data && (
        <>
          <div className="tiles">
            <Tile label="Available" icon="trend" value={s.data.totals.available}
              sub={`of ${s.data.totals.total.toLocaleString()} units · ${s.data.totals.items} items`} tone="good" />
            <Tile label="In use" icon="users" value={s.data.totals.in_use} sub={`with ${holders} ${holders === 1 ? 'person' : 'people'}`} />
            <Tile label="Need attention" icon="alert" value={attention.length}
              sub={`${s.data.zero_available.length} out of stock · ${s.data.not_working.length} broken`}
              tone={attention.length ? 'bad' : 'good'} />
          </div>

          <section className="panel">
            <div className="panel-head">
              <h2>Stock by category</h2>
              <span className="panel-meta">units</span>
            </div>
            <StockBars rows={s.data.categories} />
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>Needs attention <span className="badge">{attention.length + (s.data.incomplete ? 1 : 0)}</span></h2>
            </div>
            {attention.length === 0 && !s.data.incomplete ? (
              <p className="muted">All good — everything is in stock and working.</p>
            ) : (
              <ul className="action-list">
                {attention.map(({ i, tone, meta }) => (
                  <li key={`${tone}-${i.id}`}>
                    <Link to={`/${CATEGORY_INFO[i.category].slug}?q=${encodeURIComponent(i.item_code)}`}>
                      <span className={`dot dot-${tone}`} aria-hidden="true" />
                      <span className="action-text">{i.name}</span>
                      <span className={`action-meta tone-${tone}`}>{meta}</span>
                    </Link>
                  </li>
                ))}
                {s.data.incomplete > 0 && (
                  <li>
                    <Link to={`/${CATEGORY_INFO.ELE.slug}?view=incomplete`}>
                      <span className="dot dot-bad" aria-hidden="true" />
                      <span className="action-text">Add missing photos, locations or links</span>
                      <span className="action-meta">{s.data.incomplete} items</span>
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </section>

          <div className="quick">
            {can('editor') && (
              <button className="btn btn-ghost" onClick={() => setIssuing(true)}><Icon name="send" /> Issue item</button>
            )}
            <Link className="btn btn-ghost" to="/assignments"><Icon name="undo" /> Record a return</Link>
            <button type="button" className="btn btn-ghost" onClick={() => {
              const el = document.getElementById('overview-search');
              el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
              (el as HTMLInputElement | null)?.focus();
            }}><Icon name="search" /> Find an item</button>
            <Link className="btn btn-ghost" to="/lists"><Icon name="list" /> Lists</Link>
          </div>

          <details className="panel fold">
            <summary>
              <Icon name="chevron" className="chev" /> Currently issued <span className="panel-meta">{open.data?.length ?? 0} records</span>
            </summary>
            <ul className="action-list">
              {(open.data ?? []).slice(0, 10).map((a) => (
                <li key={a.id}>
                  <span className="row-line">
                    <span className="action-text">{a.qty} × {a.item_name}</span>
                    <span className="action-meta">{a.person_name} · {formatDate(a.issued_at)}</span>
                  </span>
                </li>
              ))}
              {(open.data?.length ?? 0) > 10 && (
                <li><Link to="/assignments" className="row-line muted">See all {open.data!.length}</Link></li>
              )}
              {open.data?.length === 0 && <li className="muted row-line">Nothing is issued right now.</li>}
            </ul>
          </details>

          <details className="panel fold">
            <summary>
              <Icon name="chevron" className="chev" /> Totals table <span className="panel-meta">per category</span>
            </summary>
            <div className="table-scroll">
              <table className="data">
                <thead>
                  <tr>
                    <th>Category</th><th className="num">Items</th><th className="num">Total</th>
                    <th className="num">In use</th><th className="num">Not working</th><th className="num">Available</th>
                  </tr>
                </thead>
                <tbody>
                  {s.data.categories.map((c) => (
                    <tr key={c.category}>
                      <td><Link to={`/${CATEGORY_INFO[c.category].slug}`}>{CATEGORY_INFO[c.category].name}</Link></td>
                      <td className="num">{c.items}</td>
                      <td className="num">{c.total}</td>
                      <td className="num">{c.in_use}</td>
                      <td className="num">{c.not_working}</td>
                      <td className="num">{c.available}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>All</th><th className="num">{s.data.totals.items}</th><th className="num">{s.data.totals.total}</th>
                    <th className="num">{s.data.totals.in_use}</th><th className="num">{s.data.totals.not_working}</th>
                    <th className="num">{s.data.totals.available}</th>
                  </tr>
                </tfoot>
              </table>
            </div>
          </details>
        </>
      )}
      <IssueModal open={issuing} onClose={() => setIssuing(false)} />
    </div>
  );
}
