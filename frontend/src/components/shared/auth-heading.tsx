/** Title block of the sign-in, setup and change-password screens. */
export function AuthHeading({ eyebrow, title, intro }: { eyebrow?: string; title: string; intro: string }) {
  return (
    <header className="flex flex-col gap-1.5">
      {eyebrow && <p className="text-(length:--text-label) font-(weight:--weight-strong) text-muted-foreground">{eyebrow}</p>}
      <h1 className="text-(length:--text-title) leading-tight font-(weight:--weight-heavy) tracking-(--tracking-title) text-heading">{title}</h1>
      <p className="text-(length:--text-body) text-muted-foreground">{intro}</p>
    </header>
  );
}
