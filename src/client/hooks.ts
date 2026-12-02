import { useQuery } from '@tanstack/react-query';
import type { Assignment, Category, Item, Location, Person } from '../shared/types';
import { get } from './api';

export const useLocations = () =>
  useQuery({ queryKey: ['locations'], queryFn: () => get<{ locations: Location[] }>('/api/locations'), select: (d) => d.locations });

export const usePeople = () =>
  useQuery({ queryKey: ['people'], queryFn: () => get<{ people: Person[] }>('/api/people'), select: (d) => d.people });

export const useItems = (category?: Category, includeArchived = false) =>
  useQuery({
    queryKey: ['items', category ?? 'all', includeArchived],
    queryFn: () => {
      const p = new URLSearchParams();
      if (category) p.set('category', category);
      if (includeArchived) p.set('include_archived', '1');
      return get<{ items: Item[] }>(`/api/items?${p}`);
    },
    select: (d) => d.items,
  });

export const useItemDetail = (id: number | null) =>
  useQuery({
    queryKey: ['item', id],
    queryFn: () => get<{ item: Item; assignments: Assignment[]; events: import('../shared/types').StockEvent[] }>(`/api/items/${id}`),
    enabled: id !== null,
  });

export interface Recipient { token: string; name: string; grp: string; detail: string }
export const useRecipients = () =>
  useQuery({ queryKey: ['recipients'], queryFn: () => get<{ recipients: Recipient[] }>('/api/assignments/recipients'), select: (d) => d.recipients });
