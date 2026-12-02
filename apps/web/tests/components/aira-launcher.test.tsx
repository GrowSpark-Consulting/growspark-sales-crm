import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AI_ASSISTANT_NAME } from "@growspark/shared";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AiraLauncher, RADAR, RADAR_FIRST_DELAY_MS, RADAR_INTERVAL_MS, WELCOME_DELAY_MS, WELCOME_HIDE_MS } from "@/components/ai/aira-launcher";
import { ASK_LABEL, WELCOME_SEEN_KEY, launcherSubtitle, startersForPath } from "@/lib/assistant-presentation";

/** D155-D157: the capsule, the scheduled radar and the once-ever welcome card. */

const LEAD_ID = "3f2b8c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b";

function setMedia({ reduce = false, phone = false, coarse = false } = {}) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches:
        (reduce && query.includes("prefers-reduced-motion")) || (phone && query.includes("max-width")) || (coarse && query.includes("pointer: coarse")),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

interface Props {
  open?: boolean;
  reducedMotion?: boolean;
  mac?: boolean;
  path?: string;
}

const handlers = { onOpen: vi.fn(), onAsk: vi.fn() };

function launcherElement({ open = false, reducedMotion = false, mac = false, path = "/" }: Props = {}) {
  return (
    <AiraLauncher
      open={open}
      onOpen={handlers.onOpen}
      onAsk={handlers.onAsk}
      reducedMotion={reducedMotion}
      mac={mac}
      subtitle={launcherSubtitle(path)}
      starters={startersForPath(path)}
    />
  );
}

const rings = () => screen.queryAllByTestId("aira-radar-ring");
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/**
 * One radar run ends when its later ring finishes. jsdom has no
 * AnimationEvent, so React listens for the prefixed name there; browsers
 * send "animationend".
 */
const endRun = () => act(() => fireEvent(rings()[1]!, new Event("webkitAnimationEnd", { bubbles: true })));

beforeEach(() => {
  window.localStorage.setItem(WELCOME_SEEN_KEY, "1");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  window.localStorage.clear();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("launcher capsule (D156)", () => {
  it("shows the name, 'Your CRM assistant' and a Ctrl J keycap, with an animated mark", () => {
    setMedia();
    render(launcherElement());
    const button = screen.getByTestId("aira-launcher");
    expect(button.getAttribute("aria-label")).toBe(ASK_LABEL);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("data-layout")).toBe("capsule");
    expect(button.textContent).toContain(`Ask ${AI_ASSISTANT_NAME}`);
    expect(screen.getByTestId("aira-launcher-subtitle").textContent).toBe("Your CRM assistant");
    expect(screen.getByTestId("aira-keycap").textContent).toBe("Ctrl J");
    expect(screen.getByTestId("aira-launcher-mark").querySelector(".gs-aira-blink")).not.toBeNull();
    expect(screen.getByTestId("aira-dock").className).toContain("print:hidden");
  });

  it("on a lead or deal page the second line is about that record", () => {
    setMedia();
    const { unmount } = render(launcherElement({ path: `/leads/${LEAD_ID}` }));
    expect(screen.getByTestId("aira-launcher-subtitle").textContent).toBe("Ask about this lead");
    unmount();
    render(launcherElement({ path: `/deals/${LEAD_ID}` }));
    expect(screen.getByTestId("aira-launcher-subtitle").textContent).toBe("Ask about this deal");
  });

  it("Cmd J on a Mac; no keycap on a touch screen", () => {
    setMedia();
    const { unmount } = render(launcherElement({ mac: true }));
    expect(screen.getByTestId("aira-keycap").textContent).toBe("Cmd J");
    unmount();
    setMedia({ coarse: true });
    render(launcherElement());
    expect(screen.queryByTestId("aira-keycap")).toBeNull();
  });

  it("on a phone: only the round mark, no text and no keycap, still labelled", () => {
    setMedia({ phone: true });
    render(launcherElement());
    const button = screen.getByTestId("aira-launcher");
    expect(button.getAttribute("data-layout")).toBe("mark");
    expect(button.textContent).toBe("");
    expect(button.getAttribute("aria-label")).toBe(ASK_LABEL);
    expect(screen.queryByTestId("aira-keycap")).toBeNull();
    expect(screen.getByTestId("aira-launcher-mark")).toBeTruthy();
  });

  it("hidden while the panel is open; click opens it", () => {
    setMedia();
    const { rerender } = render(launcherElement());
    fireEvent.click(screen.getByTestId("aira-launcher"));
    expect(handlers.onOpen).toHaveBeenCalledTimes(1);
    rerender(launcherElement({ open: true }));
    expect(screen.getByTestId("aira-dock").hidden).toBe(true);
    expect(screen.getByTestId("aira-launcher").getAttribute("aria-expanded")).toBe("true");
  });
});

describe("radar look (D161)", () => {
  it("rings widen about 30px from 0.4 opacity over 5.5s, 1.5px wide, the second 1.5s later; handed to CSS as custom properties", () => {
    expect(RADAR).toEqual({ spreadPx: 30, startOpacity: 0.4, borderPx: 1.5, durationMs: 5500, delayMs: 1500 });
    setMedia();
    render(launcherElement());
    const style = screen.getByTestId("aira-dock").style;
    expect(style.getPropertyValue("--gs-radar-spread")).toBe("30px");
    expect(style.getPropertyValue("--gs-radar-opacity")).toBe("0.4");
    expect(style.getPropertyValue("--gs-radar-width")).toBe("1.5px");
    expect(style.getPropertyValue("--gs-radar-duration")).toBe("5500ms");
    expect(style.getPropertyValue("--gs-radar-delay")).toBe("1500ms");
  });

  it("the stylesheet uses those properties, ease-out, and a theme-aware colour token (deeper moss in light)", () => {
    const css = readFileSync(join(import.meta.dirname, "..", "..", "app", "globals.css"), "utf8");
    const ring = /\.gs-aira-radar-ring \{([^}]*)\}/.exec(css)![1]!;
    expect(ring).toContain("border: var(--gs-radar-width) solid var(--gs-aira-radar)");
    expect(ring).toContain("animation: gs-aira-radar var(--gs-radar-duration) ease-out both");
    expect(css).toContain(".gs-aira-radar-ring-late { animation-delay: var(--gs-radar-delay); }");
    expect(css).toMatch(/from \{ inset: 0; opacity: var\(--gs-radar-opacity\); \}/);
    expect(css).toMatch(/to \{ inset: calc\(var\(--gs-radar-spread\) \* -1\); opacity: 0; \}/);
    expect(css).toContain(':root, [data-theme="light"] { --gs-aira-radar: var(--primary-hover); }');
    expect(css).toContain('[data-theme="dark"] { --gs-aira-radar: var(--primary); }');
    expect(css).not.toMatch(/gs-aira-radar[^{]*\{[^}]*infinite/);
  });
});

describe("radar schedule (D155)", () => {
  beforeEach(() => {
    setMedia();
    vi.useFakeTimers();
  });

  it("plays twice shortly after load, then once every 30 seconds, never continuously", () => {
    render(launcherElement());
    advance(RADAR_FIRST_DELAY_MS - 1);
    expect(rings()).toHaveLength(0);
    advance(1);
    expect(rings()).toHaveLength(2);
    expect(rings()[1]!.className).toContain("gs-aira-radar-ring-late");

    const firstRun = rings()[0];
    endRun();
    expect(rings()).toHaveLength(2); // the second play, on fresh rings
    expect(rings()[0]).not.toBe(firstRun);
    endRun();
    expect(rings()).toHaveLength(0);

    advance(RADAR_INTERVAL_MS - 1);
    expect(rings()).toHaveLength(0);
    advance(1);
    expect(rings()).toHaveLength(2);
    endRun();
    expect(rings()).toHaveLength(0); // once only
    advance(RADAR_INTERVAL_MS);
    expect(rings()).toHaveLength(2);
  });

  it("does not play while the panel is open, and stops if it opens mid-play", () => {
    const { rerender } = render(launcherElement({ open: true }));
    advance(RADAR_FIRST_DELAY_MS);
    expect(rings()).toHaveLength(0);
    rerender(launcherElement());
    advance(RADAR_INTERVAL_MS);
    expect(rings()).toHaveLength(2);
    rerender(launcherElement({ open: true }));
    expect(rings()).toHaveLength(0);
    rerender(launcherElement());
    expect(rings()).toHaveLength(0); // does not pick up again until the next tick
  });

  it("does not play while the launcher is hovered or focused", () => {
    render(launcherElement());
    const button = screen.getByTestId("aira-launcher");
    fireEvent.mouseEnter(button);
    advance(RADAR_FIRST_DELAY_MS);
    expect(rings()).toHaveLength(0);
    fireEvent.mouseLeave(button);
    act(() => button.focus());
    advance(RADAR_INTERVAL_MS);
    expect(rings()).toHaveLength(0);
    act(() => button.blur());
    advance(RADAR_INTERVAL_MS);
    expect(rings()).toHaveLength(2);
    fireEvent.mouseEnter(button); // hovering mid-play stops it
    expect(rings()).toHaveLength(0);
  });

  it("does not play while the browser tab is hidden", () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    render(launcherElement());
    advance(RADAR_FIRST_DELAY_MS + RADAR_INTERVAL_MS * 2);
    expect(rings()).toHaveLength(0);
    hidden.mockReturnValue(false);
    advance(RADAR_INTERVAL_MS);
    expect(rings()).toHaveLength(2);
  });

  it("waits for the welcome card to go before its first play", () => {
    window.localStorage.removeItem(WELCOME_SEEN_KEY);
    render(launcherElement());
    advance(WELCOME_DELAY_MS);
    expect(screen.getByTestId("aira-welcome")).toBeTruthy();
    advance(WELCOME_HIDE_MS - 1);
    expect(rings()).toHaveLength(0);
    advance(1);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
    expect(rings()).toHaveLength(0);
    advance(RADAR_FIRST_DELAY_MS);
    expect(rings()).toHaveLength(2);
  });

  it("clears every timer on unmount", () => {
    const { unmount } = render(launcherElement());
    advance(RADAR_FIRST_DELAY_MS);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("no radar at all under reduced motion", () => {
    setMedia({ reduce: true });
    render(launcherElement({ reducedMotion: true }));
    expect(vi.getTimerCount()).toBe(0);
    advance(RADAR_FIRST_DELAY_MS + RADAR_INTERVAL_MS * 3);
    expect(rings()).toHaveLength(0);
    expect(screen.getByTestId("aira-dock").className).not.toContain("gs-aira-launcher-enter");
    expect(screen.getByTestId("aira-launcher").className).not.toMatch(/transition|translate/);
    expect(screen.getByTestId("aira-launcher-mark").querySelector(".gs-aira-blink")).toBeNull();
  });
});

describe("first-visit welcome card (D157)", () => {
  beforeEach(() => {
    setMedia();
    vi.useFakeTimers();
    window.localStorage.removeItem(WELCOME_SEEN_KEY);
  });

  it("appears once after a short pause, with the mark, the greeting and two page-aware chips", () => {
    render(launcherElement({ path: "/deals" }));
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
    advance(WELCOME_DELAY_MS);
    const card = screen.getByTestId("aira-welcome");
    expect(card.className).toContain("gs-aira-welcome");
    expect(card.className).toContain("w-[280px]");
    expect(screen.getByTestId("aira-welcome-mark")).toBeTruthy();
    expect(screen.getByRole("region", { name: `Hi, I'm ${AI_ASSISTANT_NAME}` })).toBe(card);
    expect(card.textContent).toContain("Ask about your leads, deals and tasks, or how any part of the CRM works.");
    const chips = screen.getByRole("list", { name: "Suggested questions" }).querySelectorAll("button");
    expect([...chips].map((chip) => chip.textContent)).toEqual(startersForPath("/deals").slice(0, 2).map((starter) => starter.question));
    expect(window.localStorage.getItem(WELCOME_SEEN_KEY)).toBe("1");
  });

  it("closes with its labelled button and never shows again", () => {
    const { unmount } = render(launcherElement());
    advance(WELCOME_DELAY_MS);
    fireEvent.click(screen.getByRole("button", { name: "Close welcome message" }));
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
    unmount();
    render(launcherElement());
    advance(WELCOME_DELAY_MS * 4);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
  });

  it("never opens the panel by itself; leaves after about 12 seconds", () => {
    render(launcherElement());
    advance(WELCOME_DELAY_MS);
    advance(WELCOME_HIDE_MS - 1);
    expect(screen.getByTestId("aira-welcome")).toBeTruthy();
    advance(1);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
    expect(handlers.onOpen).not.toHaveBeenCalled();
    expect(handlers.onAsk).not.toHaveBeenCalled();
  });

  it("a click elsewhere or Esc closes it; a click inside does not", () => {
    const { unmount } = render(launcherElement());
    advance(WELCOME_DELAY_MS);
    fireEvent.pointerDown(screen.getByTestId("aira-welcome"));
    expect(screen.getByTestId("aira-welcome")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
    unmount();

    window.localStorage.removeItem(WELCOME_SEEN_KEY);
    render(launcherElement());
    advance(WELCOME_DELAY_MS);
    fireEvent.keyDown(screen.getByRole("button", { name: "Close welcome message" }), { key: "Escape" });
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
  });

  it("goes away when the panel opens", () => {
    const { rerender } = render(launcherElement());
    advance(WELCOME_DELAY_MS);
    rerender(launcherElement({ open: true }));
    rerender(launcherElement());
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
  });

  it("a chip asks its question (the assistant opens the panel and sends it)", () => {
    render(launcherElement());
    advance(WELCOME_DELAY_MS);
    const question = startersForPath("/")[0]!.question;
    fireEvent.click(screen.getByRole("button", { name: question }));
    expect(handlers.onAsk).toHaveBeenCalledWith(question);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
  });

  it("not shown on phones", () => {
    setMedia({ phone: true });
    render(launcherElement());
    advance(WELCOME_DELAY_MS * 2);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
  });

  it("blocked storage does not crash and shows no card", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(launcherElement());
    advance(WELCOME_DELAY_MS * 2);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
    expect(screen.getByTestId("aira-launcher")).toBeTruthy();
  });

  it("under reduced motion it still appears, without the rise", () => {
    setMedia({ reduce: true });
    render(launcherElement({ reducedMotion: true }));
    advance(WELCOME_DELAY_MS);
    expect(screen.getByTestId("aira-welcome").className).not.toContain("gs-aira-welcome");
  });
});
