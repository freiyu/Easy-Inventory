"use client";

import { Boxes } from "@/components/shared/boxes";
import { Logo } from "@/components/shared/logo";
import { t } from "@/lib/strings";

// Two columns from 1024 px: the green panel with the illustration, and the form. Phones show logo, form and note.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col lg:grid lg:grid-cols-[minmax(0,53%)_minmax(0,1fr)]">
      <aside className="hidden p-4 lg:flex">
        <div className="flex flex-1 flex-col justify-between gap-8 rounded-[32px] bg-success-soft p-11">
          <Logo size="lg" />
          <Boxes className="mx-auto min-h-0 w-full max-w-95" />
          <div className="flex flex-col gap-2">
            <p className="text-(length:--text-kpi) leading-tight font-(weight:--weight-heavy) tracking-(--tracking-title) text-heading">{t.app.tagline}</p>
            <p className="max-w-105 text-(length:--text-body) text-foreground">{t.app.offlineNote}</p>
          </div>
        </div>
      </aside>
      <main className="flex flex-1 flex-col items-center justify-center gap-8 px-6 py-10">
        <Logo className="lg:hidden" />
        {/* The sign-in forms have taller inputs with the stronger --input edge. */}
        <div className="w-full max-w-100 [&_input:not([type=checkbox])]:h-(--auth-input-height) [&_input:not([type=checkbox])]:border-input">{children}</div>
        <p className="max-w-100 text-center text-(length:--text-meta) text-muted-foreground lg:hidden">{t.app.offlineNote}</p>
      </main>
    </div>
  );
}
