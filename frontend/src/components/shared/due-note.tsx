import { t } from "@/lib/strings";

/** How late a loan is, or how soon it is due (v1.3). Renders nothing for any other loan. */
export function DueNote({ daysOverdue, dueInDays }: { daysOverdue: number; dueInDays: number | null }) {
  if (daysOverdue > 0) return <span className="block text-(length:--text-meta) font-(weight:--weight-bold) text-danger-icon">{t.loans.daysLate(daysOverdue)}</span>;
  if (dueInDays === null) return null;
  return <span className="block text-(length:--text-meta) font-(weight:--weight-bold) text-warning-icon">{t.loans.dueIn(dueInDays)}</span>;
}
