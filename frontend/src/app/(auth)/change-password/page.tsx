"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AuthHeading } from "@/components/shared/auth-heading";
import { PasswordForm } from "@/components/shared/password-form";
import { useMounted } from "@/hooks/use-mounted";
import { useCurrentUser } from "@/lib/api";
import { t } from "@/lib/strings";

// Shown after sign-in when must_change_password is set (PRD 3.4).
export default function ChangePasswordPage() {
  const router = useRouter();
  const mounted = useMounted();
  const user = useCurrentUser();

  useEffect(() => {
    if (!mounted) return;
    if (!user) router.replace("/login");
    else if (!user.mustChangePassword) router.replace("/dashboard");
  }, [mounted, user, router]);

  if (!mounted || !user?.mustChangePassword) return null;
  return (
    <div className="flex flex-col gap-4.5">
      <AuthHeading title={t.auth.changeTitle} intro={t.auth.changeForcedBody} />
      <PasswordForm forced onDone={() => router.replace("/dashboard")} />
    </div>
  );
}
