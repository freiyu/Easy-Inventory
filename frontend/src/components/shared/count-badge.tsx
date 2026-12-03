import { CircleCheck, ClipboardList, X } from "lucide-react";
import { StatusBadge } from "@/components/shared/status-badge";
import type { CountHead, CountStatus } from "@/lib/api/counts";
import { t } from "@/lib/strings";

const looks = { Open: ["info", ClipboardList], Approved: ["success", CircleCheck], Cancelled: ["neutral", X] } as const;

export function CountBadge({ status }: { status: CountStatus }) {
  const [tone, icon] = looks[status];
  return <StatusBadge tone={tone} icon={icon}>{t.stockCount.statusName[status]}</StatusBadge>;
}

/** "Area: Stationery", "All active items". */
export const scopeText = (c: Pick<CountHead, "scope" | "scopeLabel">) =>
  c.scope === "all" ? t.stockCount.scopeAll : `${t.stockCount.scopeKind[c.scope]}: ${c.scopeLabel}`;
