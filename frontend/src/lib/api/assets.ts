// Serialized assets (requirement 6.4). Admin only.
import { del, get, post, put } from "./client";

export type AssetStatus = "Available" | "Borrowed" | "Damaged" | "Lost" | "Retired";

export interface AssetDto {
  id: number;
  serial: string;
  status: AssetStatus;
  purchaseDate: string | null;
  warrantyEnd: string | null;
  /** Set by the server: the warranty ended, or ends within 30 days. */
  warranty: "expired" | "soon" | null;
  notes: string;
  loanId: number | null;
  loanNumber: string;
  holderName: string;
  /** Something happened to this unit after it was registered. */
  moved: boolean;
}

export const assets = {
  serialize: (itemId: number, serials: string[]) => post<AssetDto[]>(`/items/${itemId}/serialize`, { serials }),
  unserialize: (itemId: number) => del<null>(`/items/${itemId}/serialize`),
  add: (itemId: number, v: { serials: string[]; reason: string; warrantyEnd: string | null }) => post<AssetDto[]>(`/items/${itemId}/assets`, v),
  update: (id: number, v: { serial: string; purchaseDate: string | null; warrantyEnd: string | null; notes: string }) => put<AssetDto[]>(`/assets/${id}`, v),
  setStatus: (id: number, status: Exclude<AssetStatus, "Borrowed">, reason: string) => post<AssetDto[]>(`/assets/${id}/status`, { status, reason }),
  list: (itemId: number) => get<AssetDto[]>(`/items/${itemId}/assets`),
};
