import { afterEach, describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ANTENNA_TIP, AiraMark, EYE, WorkingDots, glanceStaysInsideEye, markStrokeWidth } from "@/components/ai/aira-mark";

/** D159 / D160 / D164 (and D154's blink): the assistant-bot mascot is drawn to exact shapes and moves only by CSS classes. */

function setReducedMotion(reduce: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
});

const attrs = (element: Element, names: string[]) => Object.fromEntries(names.map((name) => [name, element.getAttribute(name)]));
const CIRCLE = ["cx", "cy", "r", "fill", "stroke"];
const RECT = ["x", "y", "width", "height", "rx"];

function draw(element: React.ReactElement) {
  const svg = render(element).container.querySelector("svg")!;
  const eyes = svg.querySelector(".gs-aira-eyes")!;
  return {
    svg,
    head: svg.querySelector(".gs-aira-head")!,
    eyes,
    eyeCircles: [...eyes.querySelectorAll(":scope > circle")].map((circle) => attrs(circle, CIRCLE)),
    pupils: eyes.querySelector(".gs-aira-pupils")!,
    pupilCircles: [...eyes.querySelectorAll(".gs-aira-pupils circle")].map((circle) => attrs(circle, CIRCLE)),
    mouth: svg.querySelector(".gs-aira-mouth")!.getAttribute("d"),
  };
}

describe("AiraMark: the assistant bot", () => {
  it("draws exactly the agreed shapes in currentColor, with no hex colours, hidden from assistive tech", () => {
    const { svg, head, eyeCircles, pupilCircles, mouth } = draw(<AiraMark size={48} />);
    expect(attrs(svg, ["viewBox", "fill", "stroke", "stroke-linecap", "stroke-linejoin", "aria-hidden", "width", "height"])).toEqual({
      viewBox: "0 0 48 48",
      fill: "none",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      width: "48",
      height: "48",
    });
    // Everything sits in one group that can tilt.
    expect(svg.children).toHaveLength(1);
    expect(head.tagName.toLowerCase()).toBe("g");
    expect([...svg.querySelectorAll("rect")].map((rect) => attrs(rect, RECT))).toEqual([
      { x: "9", y: "16", width: "30", height: "22", rx: "10" }, // head
      { x: "4", y: "23", width: "4", height: "9", rx: "2" }, // earpieces
      { x: "40", y: "23", width: "4", height: "9", rx: "2" },
    ]);
    expect([...svg.querySelectorAll("path")].map((path) => path.getAttribute("d"))).toEqual(["M24 16 L24 9", "M20.5 33.5 Q24 36.5 27.5 33.5"]);
    expect(mouth).toBe("M20.5 33.5 Q24 36.5 27.5 33.5");
    // D164: the antenna tip is a small filled dot.
    expect(attrs(head.querySelector(":scope > circle")!, CIRCLE)).toEqual({ cx: "24", cy: "7", r: "2.5", fill: "currentColor", stroke: "none" });
    expect(ANTENNA_TIP).toEqual({ cx: 24, cy: 7, r: 2.5 });
    expect(eyeCircles).toEqual([
      { cx: "18", cy: "27", r: "3.6", fill: null, stroke: null },
      { cx: "30", cy: "27", r: "3.6", fill: null, stroke: null },
    ]);
    expect(pupilCircles).toEqual([
      { cx: "18.8", cy: "27.6", r: "1.3", fill: "currentColor", stroke: "none" },
      { cx: "30.8", cy: "27.6", r: "1.3", fill: "currentColor", stroke: "none" },
    ]);
    expect(svg.querySelectorAll("rect, path, circle")).toHaveLength(10);
    expect(svg.outerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
  });

  it("none of the old cat shapes remain", () => {
    const { svg } = draw(<AiraMark size={48} />);
    const html = svg.outerHTML;
    for (const old of ["M11 19 L12 8 L20 14", "M37 19 L36 8 L28 14", 'y="14"', "M20.5 32.5 Q24 35.5 27.5 32.5"]) {
      expect(html).not.toContain(old);
    }
  });

  it("line weight follows the size, and can be set", () => {
    expect([16, 20, 32, 33, 62, 64, 65, 104].map(markStrokeWidth)).toEqual([2.4, 2.4, 2.4, 2, 2, 2, 1.5, 1.5]);
    expect(draw(<AiraMark size={104} strokeWidth={1.5} />).svg.getAttribute("stroke-width")).toBe("1.5");
    expect(draw(<AiraMark size={20} />).svg.getAttribute("stroke-width")).toBe("2.4");
  });

  it("blinks only when idle, animated and motion is allowed", () => {
    setReducedMotion(false);
    const blinks = (element: React.ReactElement) => draw(element).svg.querySelector(".gs-aira-blink") !== null;
    expect(blinks(<AiraMark size={32} animated />)).toBe(true);
    expect(blinks(<AiraMark size={32} />)).toBe(false);
    expect(blinks(<AiraMark size={32} animated state="thinking" />)).toBe(false);
    setReducedMotion(true);
    expect(blinks(<AiraMark size={32} animated />)).toBe(false);
  });

  it("thinking: the head tilts, the eyes widen, the pupils centre and glance, the mouth goes straight", () => {
    setReducedMotion(false);
    const { svg, head, pupils, eyeCircles, pupilCircles, mouth } = draw(<AiraMark size={32} state="thinking" />);
    expect(svg.getAttribute("data-state")).toBe("thinking");
    expect(head.classList.contains("gs-aira-tilt")).toBe(true);
    expect(pupils.classList.contains("gs-aira-glance")).toBe(true);
    expect(eyeCircles.map((circle) => [circle.cx, circle.cy, circle.r])).toEqual([
      ["18", "27", "4.2"],
      ["30", "27", "4.2"],
    ]);
    expect(pupilCircles.map((circle) => [circle.cx, circle.cy, circle.r])).toEqual([
      ["18", "27", "1.5"],
      ["30", "27", "1.5"],
    ]);
    expect(mouth).toBe("M21 33.5 L27 33.5");
  });

  it("a glancing pupil stays inside the widened eye, even at the heaviest line", () => {
    expect(EYE.thinking.pupilRadius + EYE.glance).toBeLessThanOrEqual(EYE.thinking.radius);
    expect(glanceStaysInsideEye()).toBe(true);
    expect(glanceStaysInsideEye(markStrokeWidth(32))).toBe(true);
    expect(glanceStaysInsideEye(3)).toBe(false);
  });

  it("reduced motion while thinking: only the straight mouth, no animation classes, eyes as at rest", () => {
    setReducedMotion(true);
    const { svg, eyeCircles, pupilCircles, mouth } = draw(<AiraMark size={32} animated state="thinking" />);
    expect(mouth).toBe("M21 33.5 L27 33.5");
    expect(svg.outerHTML).not.toMatch(/gs-aira-blink|gs-aira-glance|gs-aira-tilt/);
    expect(eyeCircles.map((circle) => circle.r)).toEqual(["3.6", "3.6"]);
    expect(pupilCircles.map((circle) => [circle.cx, circle.r])).toEqual([
      ["18.8", "1.3"],
      ["30.8", "1.3"],
    ]);
  });

  it("the working dots fade in turn, or stay still under reduced motion", () => {
    setReducedMotion(false);
    const first = render(<WorkingDots />);
    const moving = first.getByTestId("aira-working-dots");
    expect(moving.getAttribute("aria-hidden")).toBe("true");
    expect(moving.querySelectorAll(".gs-aira-dot")).toHaveLength(3);
    first.unmount();
    setReducedMotion(true);
    const still = render(<WorkingDots />).getByTestId("aira-working-dots");
    expect(still.children).toHaveLength(3);
    expect(still.querySelectorAll(".gs-aira-dot")).toHaveLength(0);
  });
});

describe("AiraMark: the antenna dot (D164)", () => {
  const antenna = (element: React.ReactElement) => render(element).getByTestId("aira-antenna");

  it("is a filled dot everywhere; only an online mark tints it moss", () => {
    setReducedMotion(false);
    const plain = antenna(<AiraMark size={24} />);
    expect(plain.getAttribute("fill")).toBe("currentColor");
    expect(plain.getAttribute("stroke")).toBe("none");
    expect(plain.getAttribute("class")).toBe("gs-aira-antenna");
  });

  it("breathes while idle and online; not while thinking; a glow replaces the breathing while it plays", () => {
    setReducedMotion(false);
    expect(antenna(<AiraMark size={34} online />).getAttribute("class")).toBe("gs-aira-antenna gs-aira-antenna-online gs-aira-breathe");
    document.body.innerHTML = "";
    expect(antenna(<AiraMark size={34} online state="thinking" />).getAttribute("class")).not.toContain("gs-aira-breathe");
    document.body.innerHTML = "";
    const glowing = antenna(<AiraMark size={34} online glow />).getAttribute("class")!;
    expect(glowing).toContain("gs-aira-antenna-glow");
    expect(glowing).not.toContain("gs-aira-breathe");
  });

  it("reduced motion: a still filled dot (no breathing, no glow)", () => {
    setReducedMotion(true);
    const dot = antenna(<AiraMark size={34} online glow animated />);
    expect(dot.getAttribute("class")).toBe("gs-aira-antenna gs-aira-antenna-online");
    expect(dot.getAttribute("fill")).toBe("currentColor");
  });

  it("blinkOnce: one blink on arrival instead of the looping blink; nothing under reduced motion", () => {
    setReducedMotion(false);
    const once = render(<AiraMark size={44} blinkOnce animated />).container.querySelector(".gs-aira-eyes")!;
    expect(once.getAttribute("class")).toBe("gs-aira-eyes gs-aira-blink-once");
    document.body.innerHTML = "";
    setReducedMotion(true);
    const still = render(<AiraMark size={44} blinkOnce />).container.querySelector(".gs-aira-eyes")!;
    expect(still.getAttribute("class")).toBe("gs-aira-eyes");
  });

  it("the stylesheet: breathing 0.55 to 1 over 3s, a 1.5s glow, a one-shot blink, the moss online colour", () => {
    const css = readFileSync(join(import.meta.dirname, "..", "..", "app", "globals.css"), "utf8");
    expect(css).toContain(".gs-aira-breathe { animation: gs-aira-breathe 3s ease-in-out infinite; }");
    expect(css).toContain("@keyframes gs-aira-breathe { 0%, 100% { opacity: 1; } 50% { opacity: 0.55; } }");
    expect(css).toMatch(/\.gs-aira-antenna-glow \{[^}]*gs-aira-antenna-glow var\(--gs-beacon-glow-duration, 1500ms\) ease-out 1 both/);
    expect(css).toMatch(/\.gs-aira-blink-once \{ animation: gs-aira-blink-once 300ms ease-in-out 450ms 1 both; \}/);
    expect(css).toContain(".gs-aira-antenna-online { color: var(--primary); }");
  });
});
