"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { SelectField } from "@/components/shared/select-field";
import { cn } from "@/lib/utils";

export interface Chip {
  value: string;
  label: string;
  count?: number;
  /** Status colour of a small dot before the label, a Tailwind background class. The label still names the status. */
  dot?: string;
}

interface PillBox { x: number; y: number; w: number; h: number }

/**
 * Status filter as one segmented control with a single moving pill (PRD_REDESIGN.md 10.4). The pill only gets its
 * position and size from measuring the active button; the move itself is a CSS transition (.ezi-pill), so a click
 * during a move redirects it from where it is. Counts stay visible and the active option is also marked by
 * aria-pressed and the pill, never by colour alone. Below 640 px it is a dropdown with the same options.
 */
export function SegmentedControl({
  chips, value, onChange, label,
}: { chips: Chip[]; value: string; onChange: (v: string) => void; label: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<PillBox | null>(null);
  // The first measurement is placed without a transition so the pill does not slide in from the corner.
  const [ready, setReady] = useState(false);

  const measure = useCallback(() => {
    const el = root.current?.querySelector<HTMLElement>("[aria-pressed='true']");
    // Hidden below 640 px (display:none) the box is 0x0; keep the last good measurement until it shows again.
    if (!el) return setBox(null);
    if (el.offsetWidth === 0) return;
    setBox((b) => (b && b.x === el.offsetLeft && b.y === el.offsetTop && b.w === el.offsetWidth && b.h === el.offsetHeight
      ? b : { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }));
  }, []);

  // Re-measure after every render: the value, a count or the language can change an option's width.
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  useLayoutEffect(() => {
    if (box && !ready) {
      const id = requestAnimationFrame(() => setReady(true));
      return () => cancelAnimationFrame(id);
    }
  }, [box, ready]);

  return (
    <div className="mb-4">
      <div className="sm:hidden">
        <SelectField
          aria-label={label}
          value={value}
          onChange={onChange}
          options={chips.map((c) => ({ value: c.value, label: c.count === undefined ? c.label : `${c.label} (${c.count})` }))}
        />
      </div>
      <div
        ref={root}
        role="group"
        aria-label={label}
        className="relative isolate hidden w-fit flex-wrap gap-2 sm:flex"
      >
        {box && (
          <span
            aria-hidden="true"
            data-ready={ready}
            className="ezi-pill pointer-events-none absolute top-0 left-0 z-5 rounded-full bg-heading"
            style={{ translate: `${box.x}px ${box.y}px`, width: box.w, height: box.h }}
          />
        )}
        {chips.map((c) => {
          const on = c.value === value;
          return (
            <button
              key={c.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(c.value)}
              // The pill (z-5) paints over the button's card fill and under its content (z-10), so it can slide between them.
              className={cn(
                "relative inline-flex h-(--control-height) items-center rounded-full border border-border bg-card px-4 text-(length:--text-label) font-(weight:--weight-strong)",
                // Before the pill is measured the active button fills itself, so its light label is always readable.
                on ? cn("text-card", !box && "bg-heading") : "text-heading hover:bg-accent",
              )}
            >
              <span className={cn("relative z-10 inline-flex items-center gap-2 transition-colors duration-(--duration-hover) ease-(--ease-out)", on && "delay-(--duration-hover)")}>
                {c.dot && <span className={cn("size-2.5 rounded-full", c.dot)} aria-hidden="true" />}
                {c.label}
                {c.count !== undefined && (
                  <span className={cn("tabular text-(length:--text-meta) font-(weight:--weight-regular)", !on && "text-muted-foreground")}>{c.count}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
