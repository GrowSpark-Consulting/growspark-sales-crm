import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let currentPath = "/leads";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => currentPath,
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));
vi.mock("@/hooks/use-me", () => ({
  ME_QUERY_KEY: ["me"],
  useMe: () => ({ data: { data: { user: { id: "u1", name: "Demo Admin", email: "a@example.test", role: "ADMIN" } } } }),
}));
// The header's own widgets have their own tests; stubs keep this one about the layout.
vi.mock("@/components/notifications/notification-bell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/search/global-search", () => ({ GlobalSearch: () => null }));
vi.mock("@/components/ai/aira-assistant", () => ({ AiraAssistant: () => null }));

import { AppShell } from "@/components/app-shell";

function renderShell() {
  const queryClient = new QueryClient();
  // A fresh element each time, so a rerender really renders the shell again (as a navigation would).
  const ui = () => (
    <QueryClientProvider client={queryClient}>
      <AppShell>
        <p>Page content</p>
      </AppShell>
    </QueryClientProvider>
  );
  const result = render(ui());
  return { ...result, rerenderShell: () => result.rerender(ui()) };
}

const scrollTo = vi.fn();
beforeEach(() => {
  currentPath = "/leads";
  scrollTo.mockClear();
  HTMLElement.prototype.scrollTo = scrollTo as unknown as HTMLElement["scrollTo"];
});
afterEach(() => {
  vi.restoreAllMocks();
});

function classes(testId: string): string[] {
  return screen.getByTestId(testId).className.split(/\s+/);
}

describe("AppShell layout (D194)", () => {
  it("from md up the shell is one viewport tall and does not scroll itself", () => {
    renderShell();
    expect(classes("app-shell")).toEqual(expect.arrayContaining(["md:h-svh", "md:overflow-hidden"]));
  });

  it("the sidebar fills the height and scrolls inside itself, with the thin themed scrollbar", () => {
    renderShell();
    expect(classes("app-sidebar")).toEqual(
      expect.arrayContaining(["md:h-full", "md:overflow-y-auto", "md:overscroll-contain", "gs-sidebar-scroll", "shrink-0"]),
    );
    expect(screen.getByRole("navigation").className).toContain("shrink-0");
    // Nav and page content live in different scroll containers.
    expect(screen.getByTestId("app-sidebar").contains(screen.getByText("Page content"))).toBe(false);
  });

  it("the main area is the scroll container; the top bar sits outside it, so it stays visible", () => {
    renderShell();
    const main = screen.getByTestId("app-main");
    expect(main.tagName).toBe("MAIN");
    expect(classes("app-main")).toEqual(expect.arrayContaining(["md:overflow-y-auto", "md:min-h-0", "flex-1"]));
    expect(main.contains(screen.getByText("Page content"))).toBe(true);
    const header = screen.getByRole("banner");
    expect(main.contains(header)).toBe(false);
    expect(header.className).toContain("shrink-0");
    expect(main.parentElement?.className.split(/\s+/)).toEqual(expect.arrayContaining(["md:min-w-0", "flex-col"]));
  });

  it("below md nothing changes: no fixed height or overflow without the md: prefix", () => {
    renderShell();
    for (const id of ["app-shell", "app-sidebar", "app-main"]) {
      const unprefixed = classes(id).filter((name) => !name.includes(":"));
      expect(unprefixed.some((name) => /^(h-svh|h-full|overflow-)/.test(name))).toBe(false);
    }
    expect(classes("app-shell")).toContain("min-h-svh");
  });

  it("a route change scrolls the main area to the top; a re-render on the same route does not", () => {
    const { rerenderShell } = renderShell();
    const main = screen.getByTestId("app-main");
    expect(scrollTo).toHaveBeenCalledTimes(1);
    scrollTo.mockClear();

    rerenderShell();
    expect(scrollTo).not.toHaveBeenCalled();

    currentPath = "/settings/audit-log";
    rerenderShell();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0 });
    expect(scrollTo.mock.contexts[0]).toBe(main);
  });
});
