// Dashboard, expenses, reports, users, activity log and backup (PRD 4.1, 4.7 to 4.12, 6.6).
import type { UserInput } from "../schemas";
import type { ActivityEntry, BackupFile, LoanDisplayStatus, StockStatus, StockTxType, User } from "../types";
import { clean, get, getFile, post, put } from "./client";
import type { ItemDto } from "./master";
import type { Query } from "./types";

/** Sidebar badges for Admin (PRD 5.7): items needing attention, overdue loans, purchase requests waiting for this Admin. */
export interface Badges {
  items: number;
  loans: number;
  purchases: number;
}

// ---------------------------------------------------------------- dashboard

export interface AttentionItem {
  id: number;
  name: string;
  categoryName: string;
  currentStock: number;
  minimumStock: number;
  stockStatus: StockStatus;
}

export interface LoanBrief {
  id: number;
  number: string;
  /** "Item xQty, Item xQty" */
  summary: string;
  expectedReturnDate: string;
  status: LoanDisplayStatus;
  daysOverdue: number;
  borrowerName: string;
  /** 0 to 3 for a Borrowed loan due soon, otherwise null. */
  dueInDays: number | null;
}

export interface AdminDashboard {
  /** Loan requests plus purchase requests waiting for this Admin (never their own). */
  pendingApprovals: number;
  stock: Record<StockStatus, number>;
  /** Low plus Out. */
  attention: number;
  loans: { pending: number; approved: number; borrowed: number; overdue: number; active: number };
  needsAttention: AttentionItem[];
  overdueLoans: LoanBrief[];
  dueSoonLoans: LoanBrief[];
}

/** Staff see only their own loans and counts: no stock numbers and no money (PRD 3.2). */
export interface StaffDashboard {
  activeLoans: LoanBrief[];
  overdueCount: number;
  /** The first overdue loan, for the alert banner. */
  overdueFirst: LoanBrief | null;
  /** Active items that can be requested right now, and how many active items exist. */
  requestable: number;
  activeItems: number;
}

export interface DashboardSummary {
  /** Admin only. */
  badges?: Badges;
  admin?: AdminDashboard;
  staff?: StaffDashboard;
}

// ----------------------------------------------------------------- expenses

export interface ExpenseSummary {
  total: number;
  count: number;
  months: { month: string; count: number; value: number }[];
}

// ------------------------------------------------------------------ reports

/** The stock report reuses the item row (Admin shape). */
export type StockReportRow = ItemDto;

export interface MovementRow {
  key: string;
  txId: number;
  number: string;
  date: string;
  itemName: string;
  type: StockTxType;
  quantityChange: number;
  balanceAfter: number;
  userName: string;
}

export interface LoanReportRow {
  id: number;
  number: string;
  borrowerName: string;
  summary: string;
  loanDate: string;
  expectedReturnDate: string;
  returnedAt: string | null;
  good: number;
  damaged: number;
  lost: number;
  status: LoanDisplayStatus;
}

// ------------------------------------------------------------ activity log

export interface ActivityRow extends ActivityEntry {
  /** Null for system entries. */
  userName: string | null;
}

export const dashboard = {
  summary: () => get<DashboardSummary>("/dashboard/summary"),
};

export const expenses = {
  summary: (from: string, to: string) => get<ExpenseSummary>("/expenses/summary", { from, to }),
};

export const reports = {
  stock: (q: Query) => get<StockReportRow[]>("/reports/stock", clean(q)),
  movements: (q: Query) => get<MovementRow[]>("/reports/movements", clean(q)),
  loans: (q: Query) => get<LoanReportRow[]>("/reports/loans", clean(q)),
  /** Excel export of a report with its active filters (PRD 4.9). */
  export: (type: "stock" | "movements" | "loans", q: Query) => getFile(`/reports/${type}/export`, clean(q)),
};

export const users = {
  list: (q: Query) => get<User[]>("/users", clean(q)),
  one: (id: number) => get<User>(`/users/${id}`),
  create: (v: UserInput) => post<{ user: User; tempPassword: string }>("/users", v),
  update: (id: number, v: UserInput) => put<User>(`/users/${id}`, v),
  setStatus: (id: number, kind: "deactivate" | "activate") => post<User>(`/users/${id}/${kind}`),
  resetPassword: (id: number) => post<{ tempPassword: string }>(`/users/${id}/reset-password`),
};

export const activity = {
  list: (q: Query) => get<ActivityRow[]>("/activity-log", clean(q)),
  modules: () => get<string[]>("/activity-log/modules"),
};

/** The program update status (Admin): what the SYSTEM update task found and is doing. */
export interface UpdateInfo {
  current: string;
  latest: string | null;
  available: boolean;
  autoEnabled: boolean;
  checkedAt: string | null;
  lastError: string | null;
  /** "Update now" was pressed and the task has not started yet. */
  requested: boolean;
  phase: "downloading" | "installing" | null;
  installError: string | null;
  installedAt: string | null;
}

export const update = {
  get: () => get<UpdateInfo>("/admin/update"),
  setAuto: (autoEnabled: boolean) => put<UpdateInfo>("/admin/update", { autoEnabled }),
  install: () => post<UpdateInfo>("/admin/update/install"),
};

export const backup = {
  list: (q: Query) => get<BackupFile[]>("/backup/database", clean(q)),
  create: () => post<BackupFile>("/backup/database"),
  download: (id: number) => getFile(`/backup/database/${id}/download`),
};

/** Requirement 6.2 (Admin): posted OUT only. */
export interface TrendItem {
  itemId: number; itemName: string; unit: string; currentStock: number;
  monthly: { month: string; quantity: number }[];
  outLast90: number; daysLeft: number | null;
}
export interface Trends {
  months: string[];
  top: { itemId: number; itemName: string; unit: string; transactions: number }[];
  item: TrendItem | null;
}
