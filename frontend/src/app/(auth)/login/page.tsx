"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthHeading } from "@/components/shared/auth-heading";
import { Field } from "@/components/shared/form-field";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useMounted } from "@/hooks/use-mounted";
import { api, useCurrentUser, useGet } from "@/lib/api";
import { loginSchema, validate, type FieldErrors } from "@/lib/schemas";
import { t } from "@/lib/strings";

export default function LoginPage() {
  const router = useRouter();
  const mounted = useMounted();
  const user = useCurrentUser();
  const setup = useGet<{ needsSetup: boolean }>("/setup/status");
  const [values, setValues] = useState({ email: "", password: "", keepSignedIn: false });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!mounted) return;
    if (setup.data?.needsSetup) router.replace("/setup");
    else if (user) router.replace(user.mustChangePassword ? "/change-password" : "/dashboard");
  }, [mounted, user, setup.data?.needsSetup, router]);

  const signIn = async (email: string, password: string, keepSignedIn: boolean) => {
    setPending(true);
    const r = await api.auth.login(email, password, keepSignedIn);
    setPending(false);
    if (!r.success) setErrors({ _form: r.error.message });
    // On success the effect above redirects once the session is known.
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const v = validate(loginSchema, values);
    setErrors(v.ok ? {} : v.errors);
    if (v.ok) void signIn(v.data.email, v.data.password, v.data.keepSignedIn);
  };

  return (
    <div className="flex flex-col gap-4.5">
      <AuthHeading title={t.auth.signInTitle} intro={t.auth.signInIntro} />
      <form onSubmit={submit} noValidate className="flex flex-col gap-4.5">
        <Field label={t.fields.email} required error={errors.email}>
          {(p) => (
            <Input {...p} type="email" autoComplete="username" value={values.email}
              onChange={(e) => setValues({ ...values, email: e.target.value })} />
          )}
        </Field>
        <Field label={t.fields.password} required error={errors.password}>
          {(p) => (
            <Input {...p} type="password" autoComplete="current-password" value={values.password}
              onChange={(e) => setValues({ ...values, password: e.target.value })} />
          )}
        </Field>
        <div className="flex min-h-(--control-height) items-center gap-2.5">
          <Checkbox id="keep" checked={values.keepSignedIn} onCheckedChange={(c) => setValues({ ...values, keepSignedIn: Boolean(c) })} />
          <Label htmlFor="keep" className="text-(length:--text-body) font-(weight:--weight-regular)">{t.auth.keepSignedIn}</Label>
        </div>
        {errors._form && <InlineAlert>{errors._form}</InlineAlert>}
        <Button type="submit" size="lg" disabled={pending} className="w-full">
          {pending ? t.auth.signingIn : t.auth.signIn}
        </Button>
      </form>
    </div>
  );
}
