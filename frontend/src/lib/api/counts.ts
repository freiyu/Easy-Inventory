// Stock counts (v1.3): named lists that are counted and saved again and again. Admin only.
import { clean, del, get, getFile, post, put } from "./client";
import type { Query } from "./types";

export type CountScope = "all" | "category" | "subcategory" | "location" | "items";

export interface CountFigures {
  itemId: number;
  name: string;
  code: string;
  unit: string;
}

export interface CountLineDto extends CountFigures {
  itemActive: boolean;
  /** Storage location, may be empty. */
  location: string;
  /** What was typed since the last save, with the stock at that moment; null until then. */
  systemStock: number | null;
  counted: number | null;
  difference: number | null;
  /** Tracked by serial number: shown, but skipped on Save (requirement 6.4). */
  serialized: boolean;
}

export interface CountSaveDto {
  id: number;
  savedAt: string;
  savedByName: string;
  transactionId: number | null;
  transactionNumber: string | null;
  lines: (CountFigures & { systemStock: number; counted: number; difference: number })[];
}

export interface CountHead {
  id: number;
  number: string;
  name: string;
  createdAt: string;
  createdByName: string;
  lastSavedAt: string | null;
  saveCount: number;
  totals: { items: number; counted: number; differences: number; notCounted: number };
}
export type CountDto = CountHead & { lines: CountLineDto[]; saves: CountSaveDto[] };

export interface CountInput {
  name: string;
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
  rename: (id: number, name: string) => put<CountDto>(`/stock-counts/${id}`, { name }),
  remove: (id: number) => del<null>(`/stock-counts/${id}`),
  addItems: (id: number, itemIds: number[]) => post<CountDto>(`/stock-counts/${id}/items`, { itemIds }),
  removeItem: (id: number, itemId: number) => del<CountDto>(`/stock-counts/${id}/items/${itemId}`),
  type: (id: number, itemId: number, counted: number | null) => put<CountDto>(`/stock-counts/${id}/items/${itemId}`, { counted }),
  save: (id: number) => post<CountDto>(`/stock-counts/${id}/save`),
  export: (id: number) => getFile(`/stock-counts/${id}/export`, {}),
};
