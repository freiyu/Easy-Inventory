// The one entry point for pages: `import { api } from "@/lib/api"`.
import { attachments } from "./attachments";
import { activity, backup, dashboard, expenses, reports, update, users } from "./admin";
import { auth } from "./auth";
import { counts } from "./counts";
import { loans } from "./loans";
import { assets } from "./assets";
import { categories, items, subcategories, suppliers } from "./master";
import { purchases } from "./purchases";
import { stock } from "./stock";

export const api = { assets, attachments, auth, counts, categories, subcategories, suppliers, items, stock, loans, purchases, dashboard, expenses, reports, users, activity, backup, update };

export { tableProps, useCurrentUser, useGet, useListParams, useRequestId, useSession, type LoadStatus } from "./hooks";
export type { ApiError, Envelope, ListMeta, Query } from "./types";
