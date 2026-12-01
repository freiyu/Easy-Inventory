"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthHeading } from "@/components/shared/auth-heading";
import { Field } from "@/components/shared/form-field";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useMounted } from "@/hooks/use-mounted";
import { api, useGet } from "@/lib/api";
import { firstAdminSchema, validate, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

export default function SetupPage() {
  const router = useRouter();
  const mounted = useMounted();
  const setup = useGet<{ needsSetup: boolean }>("/setup/status");
  const [values, setValues] = useState({ name: "", email: "", password: "", confirm: "" });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState(false);
  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => setValues({ ...values, [k]: e.target.value });

  useEffect(() => {
    if (created) router.replace("/login");
  }, [created, router]);

  // The first-run endpoint is closed once a user exists (PRD 3.3).
  if (mounted && setup.data && !setup.data.needsSetup && !created) {
    return (
      <div className="flex flex-col gap-4.5">
        <AuthHeading title={t.auth.setupClosedTitle} intro={t.auth.setupClosedBody} />
        <Link href="/login" className={buttonVariants({ size: "lg" })}>{t.auth.goToSignIn}</Link>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = validate(firstAdminSchema, values);
    setErrors(v.ok ? {} : v.errors);
    if (!v.ok) return;
    setPending(true);
    const r = await api.auth.firstAdmin(v.data);
    setPending(false);
    if (r.success) {
      toast.success(t.auth.setupDone);
      setCreated(true);
    } else setErrors({ _form: r.error.message });
  };

  return (
    <div className="flex flex-col gap-4.5">
      <AuthHeading eyebrow={t.auth.setupEyebrow} title={t.auth.setupTitle} intro={t.auth.setupInfo} />
      <form onSubmit={submit} noValidate className="flex flex-col gap-4.5">
        <Field label={t.fields.fullName} required error={errors.name}>
          {(p) => <Input {...p} autoComplete="name" value={values.name} onChange={set("name")} />}
        </Field>
        <Field label={t.fields.email} required error={errors.email}>
          {(p) => <Input {...p} type="email" autoComplete="username" value={values.email} onChange={set("email")} />}
        </Field>
        <Field label={t.fields.password} required error={errors.password} hint={t.auth.passwordHint}>
          {(p) => <Input {...p} type="password" autoComplete="new-password" value={values.password} onChange={set("password")} />}
        </Field>
        <Field label={t.fields.confirmPassword} required error={errors.confirm}>
          {(p) => <Input {...p} type="password" autoComplete="new-password" value={values.confirm} onChange={set("confirm")} />}
        </Field>
        {errors._form && <InlineAlert>{errors._form}</InlineAlert>}
        <Button type="submit" size="lg" disabled={pending} className="w-full">
          {pending ? t.common.saving : t.auth.setupSubmit}
        </Button>
      </form>
    </div>
  );
}
