import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { CATEGORY_INFO } from '../../shared/types';
import { post, queryClient } from '../api';
import { useAuth } from '../auth';
import { Icon } from './Icon';
import { Logo } from './Logo';

const NAV = [
  { group: null, items: [{ to: '/', label: 'Overview', icon: 'overview', end: true }] },
  {
    group: 'Inventory',
    items: [
      { to: `/${CATEGORY_INFO.ELE.slug}`, label: 'Electronics', icon: 'chip' },
      { to: `/${CATEGORY_INFO.HW.slug}`, label: 'Hardware', icon: 'wrench' },
      { to: `/${CATEGORY_INFO.OFF.slug}`, label: 'Office', icon: 'box' },
    ],
  },
  { group: 'Tracking', items: [{ to: '/assignments', label: 'Assignments', icon: 'swap' }] },
  { group: 'Setup', items: [{ to: '/lists', label: 'Lists', icon: 'list' }, { to: '/users', label: 'Users', icon: 'users', admin: true }] },
] as const;

export function Layout({ children, minimal }: { children: ReactNode; minimal?: boolean }) {
  const { user, can } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);

  const logout = async () => {
    // Switch to the login screen immediately, then tell the server in the background.
    queryClient.setQueryData(['me'], { user: null });
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    await post('/api/auth/logout').catch(() => undefined);
    queryClient.setQueryData(['me'], { user: null });
  };

  return (
    <div className="shell">
      <aside className={`sidebar${open ? ' open' : ''}`}>
        <div className="brand">
          <Logo />
          <span className="brand-text">Inventory</span>
        </div>
        {!minimal && (
          <nav className="nav" aria-label="Main">
            {NAV.map((sec) => (
              <div key={sec.group ?? 'top'} className="nav-group">
                {sec.group && <div className="nav-label">{sec.group}</div>}
                {sec.items
                  .filter((i) => !('admin' in i) || can('admin'))
                  .map((i) => (
                    <NavLink key={i.to} to={i.to} end={'end' in i}>
                      <Icon name={i.icon} />
                      {i.label}
                    </NavLink>
                  ))}
              </div>
            ))}
          </nav>
        )}
        <div className="nav nav-bottom">
          {!minimal && (
            <NavLink to="/account">
              <Icon name="user" />
              <span className="nav-user">
                {user?.name}
                <small>{user?.role}</small>
              </span>
            </NavLink>
          )}
          <button type="button" onClick={logout}>
            <Icon name="logout" />
            Sign out
          </button>
        </div>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <div className="main">
        <header className="mobilebar">
          <button type="button" className="icon-btn" onClick={() => setOpen(true)} aria-label="Open menu">
            <Icon name="menu" size={20} />
          </button>
          <div className="brand">
            <Logo size={26} />
            <span className="brand-text">Inventory</span>
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
