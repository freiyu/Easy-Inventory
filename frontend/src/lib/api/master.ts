// Categories, suppliers and items (PRD 4.2 to 4.4, 6.6).
import type { CategoryInput, ItemInput, SupplierInput } from "../schemas";
import type { ActiveStatus, Category, StockStatus, Supplier } from "../types";
import { clean, del, get, getFile, post, put, putFile } from "./client";
import type { Query } from "./types";

/** Admin sees every field; Staff get only id and name of active categories (PRD 3.2). */
export interface CategoryDto extends Category {
  itemCount: number;
}
export type CategoryOption = Pick<Category, "id" | "name">;

export interface SupplierDto extends Supplier {
  itemCount: number;
}

export interface Movement {
  id: number;
  number: string;
  type: import("../types").StockTxType;
  date: string;
  quantityChange: number;
  balanceAfter: number;
  userName: string;
}

/**
 * What every role may see. `stockStatus` is computed by the server (BR-25) and `availableForLoan`
 * is stock minus loan reservations (BR-07); the client only displays them.
 */
export interface ItemDto {
  id: number;
  name: string;
  categoryId: number;
  categoryName: string;
  /** v12: null (shown as "-") only for items created before subcategories existed. */
  subcategoryId: number | null;
  subcategoryName: string;
  unit: string;
  status: ActiveStatus;
  stockStatus: StockStatus;
  availableForLoan: number;
  /** v1.2: name of the stored photo file, null when there is none. Use it as the cache key of /items/:id/photo. */
  photoVersion: string | null;
  /** Item detail for Staff only (v1.2): the value to encode as a QR code (the field keeps its API name `barcode`). Never shown as text. */
  barcode?: string;
  // Admin only (the server leaves these out for Staff, PRD 3.2):
  code?: string;
  currentStock?: number;
  minimumStock?: number;
  lastPurchasePrice?: number;
  supplierId?: number | null;
  supplierName?: string;
  location?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
  /** Admin only: tracked per unit by serial number (requirement 6.4). */
  serialized?: boolean;
  /** Detail only: units held back by approved loans, and the last 10 stock movements (Admin). */
  reserved?: number;
  movements?: Movement[];
}

/** Categories (areas) and subcategories (kinds of item, v12) have the same endpoints and shapes. */
const group = (path: "/categories" | "/subcategories") => ({
  list: (q: Query) => get<CategoryDto[]>(path, clean(q)),
  /** Active entries for pickers (Admin and Staff). */
  options: () => get<CategoryOption[]>(path, { status: "Active", pageSize: 500, sort: "name:asc" }),
  create: (v: CategoryInput) => post<CategoryDto>(path, v),
  update: (id: number, v: CategoryInput) => put<CategoryDto>(`${path}/${id}`, v),
  remove: (id: number) => del<null>(`${path}/${id}`),
  setStatus: (id: number, kind: "deactivate" | "activate") => post<null>(`${path}/${id}/${kind}`),
});
export type LookupDto = Pick<ItemDto, "id" | "name" | "categoryName" | "subcategoryName" | "unit" | "status" | "stockStatus" | "photoVersion">
  & { lendable: boolean }
  & Partial<{ code: string; currentStock: number; reserved: number; availableForLoan: number }>;

export const categories = group("/categories");
export const subcategories = group("/subcategories");

export const suppliers = {
  list: (q: Query) => get<SupplierDto[]>("/suppliers", clean(q)),
  create: (v: SupplierInput) => post<SupplierDto>("/suppliers", v),
  update: (id: number, v: SupplierInput) => put<SupplierDto>(`/suppliers/${id}`, v),
  remove: (id: number) => del<null>(`/suppliers/${id}`),
  setStatus: (id: number, kind: "deactivate" | "activate") => post<null>(`/suppliers/${id}/${kind}`),
};

/** One row of the import preview (PRD 4.10). */
export interface ImportRowDto {
  line: number;
  status: "ready" | "skipped" | "error" | "imported";
  message: string;
  name: string;
  category: string;
  subcategory: string;
  unit: string;
  openingStock: number;
  minimumStock: number;
  price: number;
  supplier: string;
  location: string;
  notes: string;
}
export interface ImportReportDto {
  rows: ImportRowDto[];
  total: number;
  ready: number;
  skipped: number;
  errors: number;
  /** Items created by a confirmed import; 0 in a preview. */
  created: number;
  /** Categories and subcategories the import adds (v13), with their generated codes. */
  newCategories: { name: string; code: string }[];
  newSubcategories: { name: string; code: string }[];
}

export const items = {
  /** The item behind a QR label; Staff get no code and no stock numbers. */
  lookup: (code: string) => get<LookupDto>("/items/lookup", { code }),
  /** Validates a CSV file and returns one result per row. Saves nothing. */
  importPreview: (csv: string) => post<ImportReportDto>("/items/import/preview", { csv }),
  /** Confirms the import: re-validates, takes a backup, creates the ready rows in one transaction. */
  importConfirm: (csv: string) => post<ImportReportDto>("/items/import", { csv }),
  list: (q: Query) => get<ItemDto[]>("/items", clean(q)),
  one: (id: number) => get<ItemDto>(`/items/${id}`),
  locations: () => get<string[]>("/items/locations"),
  /** Excel export of the items list with its active filters (PRD 4.9). */
  export: (q: Query) => getFile("/export/items", clean(q)),
  create: (v: ItemInput) => post<ItemDto>("/items", v),
  update: (id: number, v: ItemInput) => put<ItemDto>(`/items/${id}`, v),
  remove: (id: number) => del<null>(`/items/${id}`),
  /** Admin only: sets or replaces the item's photo (JPEG, PNG or WebP, up to 2 MB). */
  uploadPhoto: (id: number, file: Blob) => putFile<{ photoVersion: string }>(`/items/${id}/photo`, file),
  removePhoto: (id: number) => del<null>(`/items/${id}/photo`),
  setStatus: (id: number, kind: "deactivate" | "activate") => post<null>(`/items/${id}/${kind}`),
};
