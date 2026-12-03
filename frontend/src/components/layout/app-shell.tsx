"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { ChevronsUpDown, LogOut, Menu, Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Logo } from "@/components/shared/logo";
import { ScanButton } from "@/components/scan/scan";
import { NoAccess } from "@/components/shared/states";
import { UpdateProvider } from "@/components/layout/update-context";
import { UpdateNotice } from "@/components/layout/update-notice";
import { useMounted } from "@/hooks/use-mounted";
import { initials } from "@/lib/format";
import { canAccess, isActivePath, navGroups } from "@/lib/nav";
import { api, useGet, useSession } from "@/lib/api";
import type { Badges } from "@/lib/api/admin";
import { LANG_KEY, LANGS, storedLang, t, type Lang } from "@/lib/strings";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const mounted = useMounted();
  const { user, loaded } = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  // Route changes animate the content area, but the first page load does not.
  const [seenPath, setSeenPath] = useState(pathname);
  const [animateRoute, setAnimateRoute] = useState(false);
  if (pathname !== seenPath) {
    setSeenPath(pathname);
    setAnimateRoute(true);
  }

  useEffect(() => {
    if (!mounted || !loaded) return;
    if (!user) router.replace("/login");
    else if (user.mustChangePassword) router.replace("/change-password");
  }, [mounted, loaded, user, router]);

  // Close the mobile drawer after navigating.
  useEffect(() => {
    const id = setTimeout(() => setMenuOpen(false), 0);
    return () => clearTimeout(id);
  }, [pathname]);

  if (!mounted || !loaded || !user || user.mustChangePassword) return <ShellSkeleton />;

  const shell = (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        {t.nav.skipToContent}
      </a>
      <aside className="sticky top-0 hidden h-screen w-(--sidebar-width) shrink-0 bg-sidebar lg:block">
        <Sidebar user={user} />
      </aside>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" className="data-[side=left]:w-(--sidebar-width) gap-0 bg-sidebar p-0" showCloseButton>
          <SheetTitle className="sr-only">{t.nav.mainNav}</SheetTitle>
          <SheetDescription className="sr-only">{t.nav.mainNav}</SheetDescription>
          <Sidebar user={user} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-30 flex h-17 items-center justify-between gap-2 bg-background px-4 lg:hidden">
          <Button variant="outline" size="icon" onClick={() => setMenuOpen(true)} aria-label={t.nav.openMenu}>
            <Menu className="size-5.5" aria-hidden="true" />
          </Button>
          <Logo />
          <span className="flex items-center gap-2">
            {!FORM_ROUTE.test(pathname) && <ScanButton iconOnly />}
            <Avatar name={user.name} />
          </span>
        </div>
        <main id="main" className="mx-auto w-full max-w-(--content-max) flex-1 px-4 pt-4 pb-24 lg:px-(--page-x) lg:pt-(--page-top)">
          <div key={pathname} className={animateRoute ? "ezi-route" : undefined}>
            {user.role === "Admin" && <UpdateNotice />}
            {canAccess(user.role, pathname) ? children : <NoAccess />}
          </div>
        </main>
      </div>
    </div>
  );
  // Only an Admin gets the update state: Staff never see the notice and never call the update endpoints.
  return user.role === "Admin" ? <UpdateProvider>{shell}</UpdateProvider> : shell;
}

function ShellSkeleton() {
  return (
    <div className="flex min-h-screen" role="status" aria-label={t.common.loading}>
      <div className="hidden w-(--sidebar-width) shrink-0 bg-sidebar px-3.5 py-6 lg:block">
        <Skeleton className="mb-7 h-9 w-40" />
        {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="mb-0.5 h-(--nav-item-height)" />)}
      </div>
      <div className="flex-1 px-4 pt-4 lg:px-(--page-x) lg:pt-(--page-top)"><Skeleton className="mb-6 h-11 w-56" /><Skeleton className="h-64 rounded-3xl" /></div>
    </div>
  );
}

/** Forms have their own Scan (or none): the top bar one would leave the page, and lose what was typed. */
const FORM_ROUTE = /\/(new|edit|import|in|out|adjustment)$|^\/stock-count\/view/;

function Sidebar({ user }: { user: User }) {
  const pathname = usePathname();
  // Sidebar badges come from the dashboard summary (Staff: loans only). Without it the badges are simply hidden.
  const summary = useGet<{ badges: Badges }>("/dashboard/summary");
  const counts: Badges = summary.data?.badges ?? { items: 0, loans: 0, purchases: 0 };
  const showGroupLabels = user.role === "Admin";

  return (
    <div className="flex h-full flex-col gap-4 px-3.5 py-6 text-sidebar-foreground">
      <div className="flex shrink-0 items-center px-2">
        <Link href="/dashboard" aria-label={`${t.app.name} ${t.app.product}`} className="rounded-lg"><Logo /></Link>
      </div>
      <nav aria-label={t.nav.mainNav} className="-m-1 flex-1 overflow-y-auto p-1">
        {navGroups.map((group, gi) => {
          const entries = group.entries.filter((e) => e.roles.includes(user.role));
          if (entries.length === 0) return null;
          return (
            <div key={gi} className="mt-0.5 first:mt-0">
              {showGroupLabels && group.label && (
                <p className="mt-2.5 flex h-(--nav-group-height) items-center px-3 text-(length:--text-meta) font-(weight:--weight-strong) text-muted-foreground">{group.label}</p>
              )}
              <ul className="flex flex-col gap-0.5">
                {entries.map((e) => {
                  const active = isActivePath(pathname, e.href);
                  const badge = e.badge ? counts[e.badge] : 0;
                  return (
                    <li key={e.href}>
                      <Link
                        href={e.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "ezi-press flex h-(--nav-item-height) items-center gap-2.5 rounded-lg px-2.5 text-(length:--text-body) hover:bg-accent",
                          active && "bg-sidebar-active font-(weight:--weight-bold) text-heading hover:bg-sidebar-active",
                        )}
                      >
                        <e.icon className={cn("size-5 shrink-0", active ? "text-sidebar-active-icon" : "text-muted-foreground")} aria-hidden="true" />
                        <span className="flex-1 truncate">{e.label}</span>
                        {badge > 0 && (
                          <span className={cn("flex h-5.5 min-w-6 items-center justify-center rounded-full px-2 text-(length:--text-meta) font-(weight:--weight-strong) text-heading", e.badge === "purchases" ? "bg-info-soft" : "bg-danger-soft")}>
                            {badge}
                            <span className="sr-only">{t.nav.needsAttention}</span>
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      <UserMenu user={user} />
    </div>
  );
}

/** The signed-in person's initials, decoration only (the user menu writes the name). */
function Avatar({ name }: { name: string }) {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-sidebar-active text-(length:--text-label) font-(weight:--weight-bold) text-sidebar-active-icon" aria-hidden="true">{initials(name)}</span>
  );
}

function UserMenu({ user }: { user: User }) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  // Colours move over 450 ms (--duration-theme-switch) around the switch; the class stays a little longer and is defined in globals.css.
  const switchTheme = (value: string) => {
    const root = document.documentElement;
    root.classList.add("ezi-theme-fade");
    setTheme(value);
    setTimeout(() => root.classList.remove("ezi-theme-fade"), 550);
  };
  return (
    <div className="shrink-0">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<button type="button" aria-label={t.user.accountMenu} className="ezi-press flex w-full items-center gap-2.5 rounded-2xl bg-card p-3 text-left hover:bg-accent" />}
        >
          <Avatar name={user.name} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-(length:--text-body) font-(weight:--weight-bold) text-heading">{user.name}</span>
            <span className="block text-(length:--text-meta) text-muted-foreground">{user.role}</span>
          </span>
          <ChevronsUpDown className="size-4 text-muted-foreground" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-60">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t.user.theme}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={switchTheme}>
              <DropdownMenuRadioItem value="light"><Sun className="size-4" aria-hidden="true" />{t.user.themeLight}</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark"><Moon className="size-4" aria-hidden="true" />{t.user.themeDark}</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="system"><Monitor className="size-4" aria-hidden="true" />{t.user.themeSystem}</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t.user.language}</DropdownMenuLabel>
            {/* Every text is read once at load, so a new language takes effect after a reload. */}
            <DropdownMenuRadioGroup value={storedLang()} onValueChange={(lang) => { localStorage.setItem(LANG_KEY, lang as Lang); window.location.reload(); }}>
              {(Object.keys(LANGS) as Lang[]).map((lang) => (
                <DropdownMenuRadioItem key={lang} value={lang} lang={lang}>{LANGS[lang].label}</DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => { void api.auth.logout().then(() => router.replace("/login")); }}>
            <LogOut className="size-4" aria-hidden="true" />
            {t.user.signOut}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
