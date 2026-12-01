import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { CATEGORIES, CATEGORY_INFO } from '../shared/types';
import { queryClient } from './api';
import { AuthProvider, useAuth } from './auth';
import { Spinner, ToastProvider } from './components/ui';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/Login';
import { AccountPage } from './pages/Account';
import { SummaryPage } from './pages/Summary';
import { ItemSheetPage } from './pages/ItemSheet';
import { AssignmentsPage } from './pages/Assignments';
import { ListsPage } from './pages/Lists';
import { UsersPage } from './pages/Users';
import './styles.css';

function App() {
  const { user, loading, can } = useAuth();
  if (loading) return <Spinner />;
  if (!user) return <LoginPage />;
  if (user.must_change_password) {
    return (
      <Layout minimal>
        <AccountPage forced />
      </Layout>
    );
  }
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<SummaryPage />} />
        {CATEGORIES.map((c) => (
          <Route key={c} path={`/${CATEGORY_INFO[c].slug}`} element={<ItemSheetPage key={c} category={c} />} />
        ))}
        <Route path="/assignments" element={<AssignmentsPage />} />
        <Route path="/lists" element={<ListsPage />} />
        {can('admin') && <Route path="/users" element={<UsersPage />} />}
        <Route path="/account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
