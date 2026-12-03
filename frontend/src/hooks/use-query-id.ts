import { useSearchParams } from "next/navigation";

/** Entity pages use a query string (/items/view?id=12) so static export works (PRD 0.3). */
/** A whole number from the address, "id" unless another name is asked for. */
export function useQueryId(name = "id"): number | null {
  const raw = useSearchParams().get(name);
  const id = raw ? Number(raw) : NaN;
  return Number.isInteger(id) ? id : null;
}
