"use client";

import { Suspense } from "react";
import { LoanForm } from "@/components/loans/loan-form";
import { PageHeader } from "@/components/shared/page-header";
import { TableSkeleton } from "@/components/shared/states";
import { useQueryId } from "@/hooks/use-query-id";
import { useCurrentUser } from "@/lib/api";
import { t } from "@/lib/strings";

export default function NewLoanPage() {
  const user = useCurrentUser();
  const title = user?.role === "Admin" ? t.loans.newTitle : t.loans.newRequestTitle;
  return (
    <>
      <PageHeader title={title} description={t.loans.formDesc} crumbs={[{ label: t.nav.loans, href: "/loans" }, { label: title }]} />
      <Suspense fallback={<TableSkeleton />}><ScannedLoanForm /></Suspense>
    </>
  );
}

/** Opened from a scan, the form starts with that item. */
function ScannedLoanForm() {
  return <LoanForm itemId={useQueryId("item")} />;
}
