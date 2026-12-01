// Types shared between the API and the web client.

export const CATEGORIES = ['ELE', 'HW', 'OFF'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_INFO: Record<Category, { name: string; slug: string; prefix: string }> = {
  ELE: { name: 'Electronics Components', slug: 'electronics', prefix: 'ELE-' },
  HW: { name: 'Hardware Components', slug: 'hardware', prefix: 'HW-' },
  OFF: { name: 'Office Items', slug: 'office', prefix: 'OFF-' },
};

/** Roles an admin can assign in the app. */
export const ROLES = ['admin', 'editor', 'viewer'] as const;
/** 'dev' is the owner account: seeded only from the environment, never assignable in the app. */
export type Role = 'dev' | (typeof ROLES)[number];

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface Location {
  id: number;
  room: string;
  rack: string;
  shelf: string;
  bin: string;
  label: string;
  active: boolean;
  item_count: number;
}

export interface Person {
  id: number;
  name: string;
  email: string;
  active: boolean;
  open_assignments: number;
  total_assignments: number;
}

export interface Holder {
  person_id: number;
  name: string;
  qty: number;
}

export interface Item {
  id: number;
  item_code: string;
  category: Category;
  name: string;
  image_id: string | null;
  location_id: number | null;
  location_label: string | null;
  vendor_name: string;
  procurement_url: string | null;
  qty_total: number;
  qty_in_use: number;
  assigned_to: string;
  holders: Holder[];
  qty_not_working: number;
  qty_available: number;
  is_consumable: boolean;
  notes: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  /** Names of required fields that are empty (validation rule 7). */
  missing_fields: string[];
}

export interface Assignment {
  id: number;
  item_id: number;
  item_code: string;
  item_name: string;
  category: Category;
  person_id: number;
  person_name: string;
  qty: number;
  issued_at: string; // YYYY-MM-DD
  returned_at: string | null;
  returned_broken: number;
  note: string;
  return_note: string;
  issued_by_name: string | null;
  returned_by_name: string | null;
}

export interface StockEvent {
  id: number;
  kind: string;
  delta_total: number;
  delta_not_working: number;
  delta_in_use: number;
  qty_total_after: number;
  not_working_after: number;
  note: string;
  user_name: string | null;
  created_at: string;
}

export interface CategorySummary {
  category: Category;
  items: number;
  total: number;
  in_use: number;
  not_working: number;
  available: number;
}

export interface SummaryItem {
  id: number;
  item_code: string;
  category: Category;
  name: string;
  location_label: string | null;
  qty_total: number;
  qty_in_use: number;
  qty_not_working: number;
  qty_available: number;
}

export interface Summary {
  categories: CategorySummary[];
  totals: Omit<CategorySummary, 'category'>;
  zero_available: SummaryItem[];
  not_working: SummaryItem[];
  incomplete: number;
}

export const STOCK_ACTIONS = ['receive', 'mark_broken', 'repair', 'discard', 'consume', 'correct'] as const;
export type StockAction = (typeof STOCK_ACTIONS)[number];

export const STOCK_ACTION_INFO: Record<StockAction, { label: string; help: string }> = {
  receive: { label: 'New stock arrived', help: 'Total goes up' },
  mark_broken: { label: 'Mark units not working', help: 'Not working goes up, Available goes down' },
  repair: { label: 'Broken units repaired', help: 'Not working goes down, Available goes up' },
  discard: { label: 'Broken units thrown away', help: 'Not working and Total both go down' },
  consume: { label: 'Consumable used up', help: 'Total goes down' },
  correct: { label: 'Correct counts (stock-take)', help: 'Set Total and Not working directly' },
};
