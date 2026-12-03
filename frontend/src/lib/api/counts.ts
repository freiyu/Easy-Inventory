// Stock count (v1.3). Admin only.
import { clean, get, getFile, post, put } from "./client";
import type { Query } from "./types";

export type CountScope = "all" | "category" | "subcategory" | "location" | "items";
export type CountStatus = "Open" | "Approved" | "Cancelled";

export interface CountLineDto {
  itemId: number;
  name: string;
  code: string;
  unit: string;
  itemActive: boolean;
  /** Storage location, may be empty. */
  location: string;
  /** Stock at the moment the count was saved; null until counted. */
  systemStock: number | null;
  counted: number | null;
  difference: number | null;
}

export interface CountHead {
  id: number;
  number: string;
  status: CountStatus;
  scope: CountScope;
  /** Area, type or place name; empty for "all". */
  scopeLabel: string;
  createdAt: string;
  createdByName: string;
  closedAt: string | null;
  closedByName: string;
  transactionId: number | null;
  transactionNumber: string | null;
  totals: { items: number; counted: number; differences: number; matching: number; notCounted: number };
}
export type CountDto = CountHead & { lines: CountLineDto[] };

export interface CountInput {
  scope: CountScope;
  categoryId?: number;
  subcategoryId?: number;
  location?: string;
  itemIds?: number[];
}

export const counts = {
  list: (q: Query) => get<CountHead[]>("/stock-counts", clean(q)),
  one: (id: number) => get<CountDto>(`/stock-counts/${id}`),
  create: (v: CountInput) => post<CountDto>("/stock-counts", v),
  save: (id: number, itemId: number, counted: number | null) => put<CountDto>(`/stock-counts/${id}/items/${itemId}`, { counted }),
  approve: (id: number) => post<CountDto>(`/stock-counts/${id}/approve`),
  cancel: (id: number) => post<CountDto>(`/stock-counts/${id}/cancel`),
  export: (id: number) => getFile(`/stock-counts/${id}/export`, {}),
};
