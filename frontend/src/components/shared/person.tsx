import { initials } from "@/lib/format";

/** A borrower or requester: initials in a circle and the name, with an optional second line. */
export function Person({ name, sub }: { name: string; sub?: React.ReactNode }) {
  return (
    <span className="flex items-center gap-3.5">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-(length:--text-label) font-(weight:--weight-bold) text-heading" aria-hidden="true">{initials(name)}</span>
      <span className="min-w-0">
        <span className="block font-(weight:--weight-bold) text-heading">{name}</span>
        {sub && <span className="block">{sub}</span>}
      </span>
    </span>
  );
}
