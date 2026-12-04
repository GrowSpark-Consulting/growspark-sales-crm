"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import { Home, Users as UsersIcon, Building2, Contact, Target, Handshake, Sun, Moon, Monitor, LogOut, CalendarDays, ListTodo, Inbox, KeyRound, History, FileText, ChartColumn, Settings } from "lucide-react";
import { cn } from "cn";
import { useMe, ME_QUERY_KEY } from "@/hooks/use-me";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { GlobalSearch } from "@/components/search/global-search";
import { AiraAssistant } from "@/components/ai/aira-assistant";
import { apiPost, ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// docs/design-system/README.md §5: only 3 routes exist today, so a flat
// lookup is fine. Revisit (derive from the route tree) once more pages land.
const PAGE_TITLES: Record<string, string> = {
  "/": "Home",
  "/today": "Today",
  "/tasks": "My Tasks",
  "/users": "Users",
  "/forbidden": "Forbidden",
  "/leads": "Leads",
  "/leads/import": "Import Leads",
  "/contacts/import": "Import Contacts",
  "/companies": "Companies",
  "/contacts": "Contacts",
  "/deals": "Deals",
  "/quotations": "Quotations",
  "/form-submissions": "Form submissions",
  "/notifications": "Notifications",
  "/reports": "Reports",
  "/settings": "Settings",
  "/settings/profile": "My Profile",
  "/settings/organization": "Organisation",
  "/settings/lead-sources": "Lead Sources",
  "/settings/pipeline": "Pipeline Stages",
  "/settings/api-keys": "API Keys",
  "/settings/audit-log": "Audit Log",
};

// Falls back to a prefix match (so /companies/:id also shows "Companies")
// once more than the flat lookup's exact routes exist — still revisit with
// a real route-tree-derived title once the page count grows further
// (noted in package 1.6, D27).
function pageTitle(pathname: string): string {
  if (PAGE_TITLES[pathname]) return PAGE_TITLES[pathname];
  const prefixMatch = Object.entries(PAGE_TITLES).find(
    ([path]) => path !== "/" && pathname.startsWith(`${path}/`)
  );
  return prefixMatch?.[1] ?? "Grow Spark CRM";
}

function NavItem({
  href,
  active,
  icon: Icon,
  children,
}: {
  href: string;
  active: boolean;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-(--control-md) items-center gap-3 rounded-md px-2 text-sm text-sidebar-foreground",
        active ? "bg-sidebar-active font-medium" : "hover:bg-sidebar-active"
      )}
    >
      <Icon className="size-(--icon-md) opacity-85" />
      {children}
    </Link>
  );
}

function initials(name: string | undefined): string {
  if (!name) return "";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "")).toUpperCase();
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { data } = useMe();
  const me = data?.data;
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();

  const isAdmin = me?.user.role === "ADMIN";

  // From md up the main area is the page's scroll container (D194), so the
  // router's own scroll-to-top on navigation (which moves the window) does not
  // reach it: a new route starts at the top here. Query-string changes
  // (filters, tabs, search) keep the position. Below md this is a no-op.
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0 });
  }, [pathname]);

  async function handleLogout() {
    try {
      await apiPost("/api/v1/auth/logout");
    } catch (err) {
      // Logging out should still clear local state and navigate even if the
      // server call fails (e.g. the session was already gone) — but a
      // genuinely unexpected failure is still worth telling the user about.
      if (!(err instanceof ApiError)) {
        toast.error("Logout did not complete cleanly, but you have been signed out here.");
      }
    } finally {
      queryClient.removeQueries({ queryKey: ME_QUERY_KEY });
      router.replace("/login");
    }
  }

  return (
    // D194: from md up, the shell is exactly one viewport tall and the
    // sidebar and the main area each scroll on their own, so the sidebar and
    // the top bar never move with the page. Below md the layout is unchanged
    // (the page scrolls as before; the sidebar is not mobile-responsive yet).
    <div className="flex min-h-svh md:h-svh md:overflow-hidden" data-testid="app-shell">
      <aside
        data-testid="app-sidebar"
        className="gs-sidebar-scroll flex w-(--sidebar-width) shrink-0 flex-col bg-sidebar px-3 py-4 md:h-full md:overflow-y-auto md:overscroll-contain"
      >
        <div className="mb-5 flex items-center gap-2 px-2 text-[15px] font-semibold text-sidebar-foreground">
          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-product-sales text-[13px] font-semibold text-surface">
            S
          </span>
          Sales &amp; CRM
        </div>
        <nav className="flex shrink-0 flex-col gap-1">
          <NavItem href="/" active={pathname === "/"} icon={Home}>
            Home
          </NavItem>
          <NavItem href="/today" active={pathname === "/today"} icon={CalendarDays}>Today</NavItem>
          <NavItem href="/tasks" active={pathname === "/tasks"} icon={ListTodo}>My Tasks</NavItem>
          <NavItem href="/leads" active={pathname.startsWith("/leads")} icon={Target}>
            Leads
          </NavItem>
          <NavItem href="/companies" active={pathname.startsWith("/companies")} icon={Building2}>
            Companies
          </NavItem>
          <NavItem href="/contacts" active={pathname.startsWith("/contacts")} icon={Contact}>
            Contacts
          </NavItem>
          <NavItem href="/deals" active={pathname.startsWith("/deals")} icon={Handshake}>
            Deals
          </NavItem>
          <NavItem href="/quotations" active={pathname.startsWith("/quotations")} icon={FileText}>
            Quotations
          </NavItem>
          <NavItem href="/form-submissions" active={pathname.startsWith("/form-submissions")} icon={Inbox}>
            Form submissions
          </NavItem>
          <NavItem href="/reports" active={pathname.startsWith("/reports")} icon={ChartColumn}>
            Reports
          </NavItem>
          {isAdmin && (
            <NavItem href="/users" active={pathname.startsWith("/users")} icon={UsersIcon}>
              Users
            </NavItem>
          )}
          {isAdmin && (
            <NavItem
              href="/settings/api-keys"
              active={pathname.startsWith("/settings/api-keys")}
              icon={KeyRound}
            >
              API Keys
            </NavItem>
          )}
          {isAdmin && (
            <NavItem
              href="/settings/audit-log"
              active={pathname.startsWith("/settings/audit-log")}
              icon={History}
            >
              Audit Log
            </NavItem>
          )}
          {/* Both roles: Staff see only "My profile" there (D93). */}
          <NavItem href="/settings" active={pathname === "/settings" || ["/settings/profile", "/settings/organization", "/settings/lead-sources", "/settings/pipeline"].some((path) => pathname.startsWith(path))} icon={Settings}>
            Settings
          </NavItem>
        </nav>
      </aside>
      <div className="flex flex-1 flex-col md:min-w-0">
        <header className="flex h-(--topbar-height) shrink-0 items-center justify-between gap-4 border-b border-line bg-surface px-6">
          <h1 className="h1 shrink-0">{pageTitle(pathname)}</h1>
          <div className="flex flex-1 items-center justify-end gap-2">
            <GlobalSearch />
            {/* The assistant's top-bar button, floating launcher and panel (D147-D151): hidden unless AI is on and the user holds ai:use. */}
            <AiraAssistant />
            <NotificationBell />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="gap-2 px-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-sunken text-xs font-semibold text-ink">
                    {initials(me?.user.name)}
                  </span>
                  <span className="hidden text-sm font-medium sm:inline">{me?.user.name}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal text-ink-muted">{me?.user.email}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Theme</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
                  <DropdownMenuRadioItem value="light">
                    <Sun className="size-4" />
                    Light
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="dark">
                    <Moon className="size-4" />
                    Dark
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="system">
                    <Monitor className="size-4" />
                    System
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={handleLogout}>
                  <LogOut className="size-4" />
                  Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        {/* Extra bottom padding so the floating assistant launcher (D148) never sits over a page's last controls. */}
        <main ref={mainRef} data-testid="app-main" className="flex-1 bg-background p-6 pb-24 md:min-h-0 md:overflow-y-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
