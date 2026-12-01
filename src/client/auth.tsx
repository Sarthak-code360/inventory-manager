import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Role, User } from '../shared/types';
import { get, queryClient, setUnauthorizedHandler } from './api';

interface AuthState {
  user: User | null;
  loading: boolean;
  can: (role: Role) => boolean;
  refresh: () => Promise<unknown>;
}

const AuthContext = createContext<AuthState | null>(null);
const rank: Record<Role, number> = { viewer: 1, editor: 2, admin: 3, dev: 4 };

export function AuthProvider({ children }: { children: ReactNode }) {
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => get<{ user: User | null }>('/api/auth/me'),
    staleTime: 60_000,
  });

  useEffect(() => {
    setUnauthorizedHandler(() => {
      queryClient.setQueryData(['me'], { user: null });
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    });
  }, []);

  const user = me.data?.user ?? null;
  const value: AuthState = {
    user,
    loading: me.isLoading,
    can: (role) => !!user && rank[user.role] >= rank[role],
    refresh: () => me.refetch(),
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
