import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AI_ASSISTANT_NAME } from "@growspark/shared";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AiraLauncher, RADAR, WELCOME_DELAY_MS, WELCOME_HIDE_MS, effectForTick } from "@/components/ai/aira-launcher";
import { ASK_LABEL, WELCOME_SEEN_KEY, launcherSubtitle, startersForPath } from "@/lib/assistant-presentation";

/** D155-D157 and D164-D167: the capsule, the scheduled radar and beacon, and the once-ever welcome card. */

const LEAD_ID = "3f2b8c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b";
const APP = join(import.meta.dirname, "..", "..", "app");
const css = () => readFileSync(join(APP, "globals.css"), "utf8");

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
const ringDelays = () => rings().map((ring) => ring.style.animationDelay);
const effect = () => rings()[0]?.getAttribute("data-effect") ?? null;
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/**
 * One run ends when its last ring finishes. jsdom has no AnimationEvent, so
 * React listens for the prefixed name there; browsers send "animationend".
 */
const endRun = () => act(() => fireEvent(rings()[rings().length - 1]!, new Event("webkitAnimationEnd", { bubbles: true })));
const launcher = () => screen.getByTestId("aira-launcher");
const antenna = () => screen.getByTestId("aira-launcher-mark").querySelector("[data-testid='aira-antenna']")!;

/** Reads a token's hex value for one theme from the copied design tokens. */
function token(name: string, theme: "light" | "dark"): string {
  const tokens = readFileSync(join(APP, "design-tokens.css"), "utf8");
  const block = theme === "light" ? tokens.slice(0, tokens.indexOf('[data-theme="dark"]')) : tokens.slice(tokens.indexOf('[data-theme="dark"]'));
  return new RegExp(`--${name}: (#[0-9a-f]{6})`, "i").exec(block)![1]!;
}
function contrastAtOpacity(fg: string, bg: string, opacity: number): number {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = (c: number[]) => 0.2126 * lin(c[0]!) + 0.7152 * lin(c[1]!) + 0.0722 * lin(c[2]!);
  const back = rgb(bg);
  const mixed = rgb(fg).map((value, i) => value * opacity + back[i]! * (1 - opacity));
  const [hi, lo] = [lum(mixed), lum(back)].sort((a, b) => b - a);
  return (hi! + 0.05) / (lo! + 0.05);
}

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

describe("launcher capsule (D156, D164)", () => {
  it("shows the name in a stronger weight, 'Your CRM assistant' and a Ctrl J keycap, with an animated mark", () => {
    setMedia();
    render(launcherElement());
    const button = launcher();
    expect(button.getAttribute("aria-label")).toBe(ASK_LABEL);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("data-layout")).toBe("capsule");
    expect(button.textContent).toContain(`Ask ${AI_ASSISTANT_NAME}`);
    expect(screen.getByTestId("aira-launcher-label").className).toContain("font-semibold");
    expect(screen.getByTestId("aira-launcher-subtitle").textContent).toBe("Your CRM assistant");
    expect(screen.getByTestId("aira-keycap").textContent).toBe("Ctrl J");
    expect(screen.getByTestId("aira-launcher-mark").querySelector(".gs-aira-blink")).not.toBeNull();
    expect(screen.getByTestId("aira-dock").className).toContain("print:hidden");
  });

  it("presence: the glow-and-border class on the capsule, a primary-tinted mascot circle, a breathing moss antenna dot", () => {
    setMedia();
    render(launcherElement());
    expect(launcher().className).toContain("gs-aira-capsule");
    const circle = screen.getByTestId("aira-launcher-circle");
    expect(circle.className).toContain("gs-aira-capsule-mark");
    expect(circle.className).toContain("bg-primary-soft");
    expect(circle.className).not.toContain("bg-surface");
    expect(antenna().getAttribute("fill")).toBe("currentColor");
    expect(antenna().getAttribute("class")).toBe("gs-aira-antenna gs-aira-antenna-online gs-aira-breathe");
  });

  it("the stylesheet: a 1.5px border at 45% and a soft glow from one moss tint, set for light and dark", () => {
    const sheet = css();
    expect(sheet).toContain(':root, [data-theme="light"] { --gs-aira-tint: var(--primary-hover); }');
    expect(sheet).toContain('[data-theme="dark"] { --gs-aira-tint: var(--primary); }');
    expect(sheet).toContain(".gs-aira-capsule-mark { border: 1.5px solid color-mix(in srgb, var(--gs-aira-tint) 45%, transparent); }");
    expect(sheet).toMatch(/\.gs-aira-capsule \{ box-shadow: var\(--shadow-sm\), 0 4px 18px -2px color-mix\(in srgb, var\(--gs-aira-tint\) 30%, transparent\); \}/);
    // The Aira rules use tokens only: no hex, rgb or hsl colours.
    const aira = sheet.slice(sheet.indexOf("/* The assistant panel and launcher"), sheet.indexOf("/* Record chips under an answer"));
    expect(aira).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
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

  it("on a phone: only the round mark, no text and no keycap, still labelled, still with the glow class", () => {
    setMedia({ phone: true });
    render(launcherElement());
    const button = launcher();
    expect(button.getAttribute("data-layout")).toBe("mark");
    expect(button.textContent).toBe("");
    expect(button.getAttribute("aria-label")).toBe(ASK_LABEL);
    expect(button.className).toContain("gs-aira-capsule");
    expect(screen.queryByTestId("aira-keycap")).toBeNull();
    expect(screen.getByTestId("aira-launcher-mark")).toBeTruthy();
  });

  it("hidden while the panel is open; click opens it", () => {
    setMedia();
    const { rerender } = render(launcherElement());
    fireEvent.click(launcher());
    expect(handlers.onOpen).toHaveBeenCalledTimes(1);
    rerender(launcherElement({ open: true }));
    expect(screen.getByTestId("aira-dock").hidden).toBe(true);
    expect(launcher().getAttribute("aria-expanded")).toBe("true");
  });
});

describe("radar and beacon values (D165)", () => {
  it("every value lives in RADAR", () => {
    expect(RADAR).toEqual({
      firstDelayMs: 1500,
      firstPlays: 2,
      intervalMs: 15_000,
      beaconEvery: 3,
      spreadPx: 40,
      startOpacity: 0.55,
      borderPx: 1.5,
      durationMs: 3500,
      rippleDelaysMs: [0, 1200],
      beaconDelaysMs: [0, 600, 1200],
      liftPx: 3,
      liftMs: 700,
      glowMs: 1500,
    });
  });

  it("reaches CSS as custom properties on the dock", () => {
    setMedia();
    render(launcherElement());
    const style = screen.getByTestId("aira-dock").style;
    expect(style.getPropertyValue("--gs-radar-spread")).toBe("40px");
    expect(style.getPropertyValue("--gs-radar-opacity")).toBe("0.55");
    expect(style.getPropertyValue("--gs-radar-width")).toBe("1.5px");
    expect(style.getPropertyValue("--gs-radar-duration")).toBe("3500ms");
    expect(style.getPropertyValue("--gs-beacon-lift")).toBe("-3px");
    expect(style.getPropertyValue("--gs-beacon-lift-duration")).toBe("700ms");
    expect(style.getPropertyValue("--gs-beacon-glow-duration")).toBe("1500ms");
  });

  it("the stylesheet uses those properties, ease-out, the theme tint, a one-shot lift, and nothing infinite", () => {
    const sheet = css();
    const ring = /\.gs-aira-radar-ring \{([^}]*)\}/.exec(sheet)![1]!;
    expect(ring).toContain("border: var(--gs-radar-width) solid var(--gs-aira-tint)");
    expect(ring).toContain("animation: gs-aira-radar var(--gs-radar-duration) ease-out both");
    expect(sheet).toMatch(/from \{ inset: 0; opacity: var\(--gs-radar-opacity\); \}/);
    expect(sheet).toMatch(/to \{ inset: calc\(var\(--gs-radar-spread\) \* -1\); opacity: 0; \}/);
    expect(sheet).toContain(".gs-aira-lift { animation: gs-aira-lift var(--gs-beacon-lift-duration) ease-out 1; }");
    expect(sheet).toMatch(/35% \{ transform: translateY\(var\(--gs-beacon-lift\)\); \}/);
    expect(sheet).not.toMatch(/gs-aira-(radar|lift)[^{]*\{[^}]*infinite/);
  });

  it("contrast at the ring's start opacity: at least 2.5:1 on both page backgrounds with the chosen tokens", () => {
    const light = contrastAtOpacity(token("primary-hover", "light"), token("bg", "light"), RADAR.startOpacity);
    const dark = contrastAtOpacity(token("primary", "dark"), token("bg", "dark"), RADAR.startOpacity);
    expect(light).toBeGreaterThanOrEqual(2.5);
    expect(dark).toBeGreaterThanOrEqual(2.5);
    // Why light takes the deeper step: plain moss would fall just short there.
    expect(contrastAtOpacity(token("primary", "light"), token("bg", "light"), RADAR.startOpacity)).toBeLessThan(2.5);
    expect(light.toFixed(2)).toBe("2.73");
    expect(dark.toFixed(2)).toBe("3.43");
  });

  it("every third tick is a beacon, the others ripples", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(effectForTick)).toEqual([
      "ripple", "ripple", "beacon", "ripple", "ripple", "beacon", "ripple", "ripple", "beacon",
    ]);
  });
});

describe("radar schedule (D165)", () => {
  beforeEach(() => {
    setMedia();
    vi.useFakeTimers();
  });

  it("plays a ripple twice shortly after load, then one tick every 15 seconds", () => {
    render(launcherElement());
    advance(RADAR.firstDelayMs - 1);
    expect(rings()).toHaveLength(0);
    advance(1);
    expect(rings()).toHaveLength(2);
    expect(effect()).toBe("ripple");
    expect(ringDelays()).toEqual(["0ms", "1200ms"]);

    const firstRun = rings()[0];
    endRun();
    expect(rings()).toHaveLength(2); // the second play, on fresh rings
    expect(rings()[0]).not.toBe(firstRun);
    endRun();
    expect(rings()).toHaveLength(0);

    advance(RADAR.intervalMs - 1);
    expect(rings()).toHaveLength(0);
    advance(1);
    expect(rings()).toHaveLength(2); // tick 1
    expect(effect()).toBe("ripple");
    endRun();
    expect(rings()).toHaveLength(0); // once only
  });

  it("the 45-second tick plays the beacon: three rings at 0, 0.6s and 1.2s, the capsule lifts once, the antenna glows", () => {
    render(launcherElement());
    advance(RADAR.firstDelayMs);
    endRun();
    endRun();
    for (const tick of [1, 2]) {
      advance(RADAR.intervalMs);
      expect(effect(), `tick ${tick}`).toBe("ripple");
      expect(launcher().className).not.toContain("gs-aira-lift");
      endRun();
    }
    advance(RADAR.intervalMs); // tick 3 = 45 seconds
    expect(rings()).toHaveLength(3);
    expect(effect()).toBe("beacon");
    expect(ringDelays()).toEqual(["0ms", "600ms", "1200ms"]);
    expect(launcher().className).toContain("gs-aira-lift");
    expect(antenna().getAttribute("class")).toContain("gs-aira-antenna-glow");
    endRun();
    expect(rings()).toHaveLength(0);
    expect(launcher().className).not.toContain("gs-aira-lift");
    expect(antenna().getAttribute("class")).toContain("gs-aira-breathe");

    advance(RADAR.intervalMs * 2); // ticks 4 and 5: ripples
    expect(effect()).toBe("ripple");
    endRun();
    advance(RADAR.intervalMs); // tick 6: beacon again
    expect(effect()).toBe("beacon");
  });

  it("uses one timer at a time", () => {
    render(launcherElement());
    for (let step = 0; step < 12; step += 1) {
      expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
      advance(RADAR.intervalMs / 2);
    }
  });

  it("a beacon tick that falls while blocked is skipped, not queued; the next tick is a ripple", () => {
    render(launcherElement());
    advance(RADAR.firstDelayMs);
    endRun();
    endRun();
    advance(RADAR.intervalMs * 2);
    endRun();
    fireEvent.mouseEnter(launcher());
    advance(RADAR.intervalMs); // tick 3 while hovered
    expect(rings()).toHaveLength(0);
    fireEvent.mouseLeave(launcher());
    advance(RADAR.intervalMs); // tick 4
    expect(effect()).toBe("ripple");
  });

  it("does not play while the panel is open, and stops if it opens mid-play", () => {
    const { rerender } = render(launcherElement({ open: true }));
    advance(RADAR.firstDelayMs);
    expect(rings()).toHaveLength(0);
    rerender(launcherElement());
    advance(RADAR.intervalMs);
    expect(rings()).toHaveLength(2);
    rerender(launcherElement({ open: true }));
    expect(rings()).toHaveLength(0);
    rerender(launcherElement());
    expect(rings()).toHaveLength(0); // does not pick up again until the next tick
  });

  it("does not play while the launcher is hovered or focused; hovering mid-beacon stops it", () => {
    render(launcherElement());
    const button = launcher();
    fireEvent.mouseEnter(button);
    advance(RADAR.firstDelayMs);
    expect(rings()).toHaveLength(0);
    fireEvent.mouseLeave(button);
    act(() => button.focus());
    advance(RADAR.intervalMs);
    expect(rings()).toHaveLength(0);
    act(() => button.blur());
    advance(RADAR.intervalMs);
    expect(rings()).toHaveLength(2);
    endRun();
    advance(RADAR.intervalMs); // tick 3: beacon
    expect(effect()).toBe("beacon");
    fireEvent.mouseEnter(button);
    expect(rings()).toHaveLength(0);
    expect(button.className).not.toContain("gs-aira-lift");
  });

  it("does not play while the browser tab is hidden", () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    render(launcherElement());
    advance(RADAR.firstDelayMs + RADAR.intervalMs * 3);
    expect(rings()).toHaveLength(0);
    hidden.mockReturnValue(false);
    advance(RADAR.intervalMs);
    expect(rings()).toHaveLength(2);
  });

  it("waits for the welcome card to go before its first scheduled play", () => {
    window.localStorage.removeItem(WELCOME_SEEN_KEY);
    render(launcherElement());
    advance(WELCOME_DELAY_MS);
    expect(screen.getByTestId("aira-welcome")).toBeTruthy();
    expect(effect()).toBe("beacon"); // the card's own arrival beacon
    endRun();
    advance(WELCOME_HIDE_MS - 1);
    expect(rings()).toHaveLength(0);
    advance(1);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
    expect(rings()).toHaveLength(0);
    advance(RADAR.firstDelayMs);
    expect(rings()).toHaveLength(2);
    expect(effect()).toBe("ripple");
  });

  it("clears every timer on unmount", () => {
    const { unmount } = render(launcherElement());
    advance(RADAR.firstDelayMs);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("no radar, beacon, lift or breathing under reduced motion", () => {
    setMedia({ reduce: true });
    render(launcherElement({ reducedMotion: true }));
    expect(vi.getTimerCount()).toBe(0);
    advance(RADAR.firstDelayMs + RADAR.intervalMs * 6);
    expect(rings()).toHaveLength(0);
    expect(launcher().className).not.toContain("gs-aira-lift");
    expect(screen.getByTestId("aira-dock").className).not.toContain("gs-aira-launcher-enter");
    expect(launcher().className).not.toMatch(/transition|translate/);
    expect(screen.getByTestId("aira-launcher-mark").querySelector(".gs-aira-blink")).toBeNull();
    expect(antenna().getAttribute("class")).toBe("gs-aira-antenna gs-aira-antenna-online"); // a still filled dot
  });
});

describe("first-visit welcome card (D167)", () => {
  beforeEach(() => {
    setMedia();
    vi.useFakeTimers();
    window.localStorage.removeItem(WELCOME_SEEN_KEY);
  });

  it("appears once after a short pause: 320px, a primary accent bar, a New pill, a 44px mark that blinks once, a tail, two chips", () => {
    render(launcherElement({ path: "/deals" }));
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
    advance(WELCOME_DELAY_MS);
    const card = screen.getByTestId("aira-welcome");
    expect(card.className).toContain("gs-aira-welcome");
    expect(card.className).toContain("gs-aira-welcome-card");
    expect(card.className).toContain("w-[320px]");
    expect(screen.getByTestId("aira-welcome-accent").className).toContain("bg-primary");
    expect(screen.getByTestId("aira-welcome-accent").className).toContain("h-[3px]");
    const pill = screen.getByTestId("aira-welcome-new");
    expect(pill.textContent).toBe("New");
    expect(pill.className).toContain("bg-brand-accent-soft");
    const mark = screen.getByTestId("aira-welcome-mark");
    expect(mark.getAttribute("width")).toBe("44");
    expect(mark.querySelector(".gs-aira-blink-once")).not.toBeNull();
    expect(mark.querySelector(".gs-aira-blink")).toBeNull();
    expect(screen.getByTestId("aira-welcome-tail").getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("region", { name: `Hi, I'm ${AI_ASSISTANT_NAME}` })).toBe(card);
    expect(card.textContent).toContain("Ask about your leads, deals and tasks, or how any part of the CRM works.");
    const chips = screen.getByRole("list", { name: "Suggested questions" }).querySelectorAll("button");
    expect([...chips].map((chip) => chip.textContent)).toEqual(startersForPath("/deals").slice(0, 2).map((starter) => starter.question));
    expect(window.localStorage.getItem(WELCOME_SEEN_KEY)).toBe("1");
  });

  it("the entrance: slide up 12px, fade and a slight scale over 350ms; a larger soft shadow", () => {
    const sheet = css();
    expect(sheet).toContain(".gs-aira-welcome { animation: gs-aira-welcome-in 350ms ease-out both;");
    expect(sheet).toContain("@keyframes gs-aira-welcome-in { from { opacity: 0; transform: translateY(12px) scale(0.97); } to { opacity: 1; transform: none; } }");
    expect(sheet).toMatch(/\.gs-aira-welcome-card \{ box-shadow: var\(--shadow-sm\), var\(--shadow-lg\)/);
  });

  it("arrives with one beacon on the capsule at the same moment", () => {
    render(launcherElement());
    advance(WELCOME_DELAY_MS - 1);
    expect(rings()).toHaveLength(0);
    advance(1);
    expect(screen.getByTestId("aira-welcome")).toBeTruthy();
    expect(effect()).toBe("beacon");
    expect(rings()).toHaveLength(3);
    expect(launcher().className).toContain("gs-aira-lift");
    endRun();
    expect(rings()).toHaveLength(0); // once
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

  it("never opens the panel by itself; leaves after about 20 seconds", () => {
    expect(WELCOME_HIDE_MS).toBe(20_000);
    render(launcherElement());
    advance(WELCOME_DELAY_MS);
    advance(WELCOME_HIDE_MS - 1);
    expect(screen.getByTestId("aira-welcome")).toBeTruthy();
    advance(1);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
    expect(handlers.onOpen).not.toHaveBeenCalled();
    expect(handlers.onAsk).not.toHaveBeenCalled();
  });

  it("hovering pauses its clock; leaving resumes with the time that was left", () => {
    render(launcherElement());
    advance(WELCOME_DELAY_MS);
    advance(8_000);
    const card = screen.getByTestId("aira-welcome");
    fireEvent.mouseEnter(card);
    expect(card.getAttribute("data-paused")).toBe("true");
    advance(WELCOME_HIDE_MS * 3);
    expect(screen.getByTestId("aira-welcome")).toBeTruthy();
    fireEvent.mouseLeave(card);
    advance(WELCOME_HIDE_MS - 8_000 - 1);
    expect(screen.getByTestId("aira-welcome")).toBeTruthy();
    advance(1);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
  });

  it("focus inside pauses its clock too", () => {
    render(launcherElement());
    advance(WELCOME_DELAY_MS);
    const close = screen.getByRole("button", { name: "Close welcome message" });
    act(() => close.focus());
    advance(WELCOME_HIDE_MS * 2);
    expect(screen.getByTestId("aira-welcome")).toBeTruthy();
    act(() => close.blur());
    advance(WELCOME_HIDE_MS);
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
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
    expect(launcher()).toBeTruthy();
  });

  it("under reduced motion it still appears, with no entrance animation, no beacon and no blink", () => {
    setMedia({ reduce: true });
    render(launcherElement({ reducedMotion: true }));
    advance(WELCOME_DELAY_MS);
    const card = screen.getByTestId("aira-welcome");
    expect(card.className).not.toContain("gs-aira-welcome ");
    expect(card.className.split(" ")).not.toContain("gs-aira-welcome");
    expect(rings()).toHaveLength(0);
    expect(screen.getByTestId("aira-welcome-mark").querySelector(".gs-aira-blink-once")).toBeNull();
  });
});
