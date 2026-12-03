"use client";

import { cn } from "cn";
import { useReducedMotion } from "@/hooks/use-reduced-motion";

export type AiraMarkState = "idle" | "thinking";

/** Line weight by drawn size, so the mark looks the same weight at every size (D153). */
export function markStrokeWidth(size: number): number {
  if (size <= 32) return 2.4;
  if (size <= 64) return 2;
  return 1.5;
}

/** Eye and pupil geometry, idle and thinking (D159, D160), in the 48-unit grid. */
export const EYE = {
  idle: { radius: 3.6, pupilRadius: 1.3, pupilOffset: { x: 0.8, y: 0.6 } },
  thinking: { radius: 4.2, pupilRadius: 1.5, pupilOffset: { x: 0, y: 0 } },
  /** How far the pupils glance left and right while thinking (the CSS keyframes use the same value). */
  glance: 1.5,
} as const;

/**
 * While thinking, a glancing pupil must stay inside the eye's ring, short of
 * the stroke's inner edge even at the heaviest line (2.4, at 32px and below):
 * 1.5 + 1.5 = 3.0 <= 4.2 - 2.4 / 2 = 3.0. At the far point of the glance the
 * pupil touches the stroke but never crosses it. A test checks this.
 */
export function glanceStaysInsideEye(stroke = markStrokeWidth(0)): boolean {
  return EYE.thinking.pupilRadius + EYE.glance <= EYE.thinking.radius - stroke / 2 + 1e-9;
}

const EYES_AT = [
  { x: 18, y: 27 },
  { x: 30, y: 27 },
] as const;

/** The antenna tip (D164): a small filled dot at (24, 7). */
export const ANTENNA_TIP = { cx: 24, cy: 7, r: 2.5 } as const;

/**
 * The assistant's mascot (D159): a minimal outline "assistant bot", drawn
 * exactly to the agreed shapes on a 48x48 grid (head, antenna, earpieces,
 * eyes, pupils, smile). It uses currentColor only, so the container sets its
 * colour from a theme token (text-ink) and it follows light and dark.
 * Decorative: the button or heading next to it carries the name.
 *
 * Expressions (D154, D160, D164), CSS classes only, no per-frame rendering:
 * - idle + animated: the eyes blink about every 6 seconds;
 * - blinkOnce: a single blink shortly after it appears (the welcome card);
 * - online: the antenna dot is moss and "breathes" (opacity 0.55 to 1, 3s)
 *   while idle, a quiet "online" signal (the launcher);
 * - glow: the antenna dot glows once for about 1.5s (the launcher's beacon);
 * - thinking: the head tilts, the eyes widen, the pupils centre and glance,
 *   and the smile becomes a straight line;
 * - prefers-reduced-motion: no blink, breathing, glow, tilt or glance; the
 *   antenna dot stays a still filled dot, and while thinking only the
 *   straight mouth changes, so the state is still visible without motion.
 */
export function AiraMark({
  size,
  strokeWidth,
  state = "idle",
  animated = false,
  blinkOnce = false,
  online = false,
  glow = false,
  className,
  "data-testid": testId,
}: {
  size: number;
  strokeWidth?: number;
  state?: AiraMarkState;
  animated?: boolean;
  blinkOnce?: boolean;
  online?: boolean;
  glow?: boolean;
  className?: string;
  "data-testid"?: string;
}) {
  const reducedMotion = useReducedMotion();
  const thinking = state === "thinking";
  const blink = !thinking && animated && !blinkOnce && !reducedMotion;
  const blinkOnceNow = !thinking && blinkOnce && !reducedMotion;
  const glowing = glow && !reducedMotion;
  // One animation per element: the glow replaces the breathing while it plays.
  const breathing = !thinking && online && !glowing && !reducedMotion;
  const moving = thinking && !reducedMotion;
  const eye = moving ? EYE.thinking : EYE.idle;
  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth ?? markStrokeWidth(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-testid={testId}
      data-state={state}
      className={cn("gs-aira-mark shrink-0", className)}
    >
      <g className={cn("gs-aira-head", moving && "gs-aira-tilt")}>
        <rect x="9" y="16" width="30" height="22" rx="10" />
        <path d="M24 16 L24 9" />
        <circle
          className={cn("gs-aira-antenna", online && "gs-aira-antenna-online", breathing && "gs-aira-breathe", glowing && "gs-aira-antenna-glow")}
          data-testid="aira-antenna"
          cx={ANTENNA_TIP.cx}
          cy={ANTENNA_TIP.cy}
          r={ANTENNA_TIP.r}
          fill="currentColor"
          stroke="none"
        />
        <rect x="4" y="23" width="4" height="9" rx="2" />
        <rect x="40" y="23" width="4" height="9" rx="2" />
        <g className={cn("gs-aira-eyes", blink && "gs-aira-blink", blinkOnceNow && "gs-aira-blink-once")}>
          {EYES_AT.map((at) => (
            <circle key={at.x} cx={at.x} cy={at.y} r={eye.radius} />
          ))}
          <g className={cn("gs-aira-pupils", moving && "gs-aira-glance")}>
            {EYES_AT.map((at) => (
              <circle
                key={at.x}
                cx={at.x + eye.pupilOffset.x}
                cy={at.y + eye.pupilOffset.y}
                r={eye.pupilRadius}
                fill="currentColor"
                stroke="none"
              />
            ))}
          </g>
        </g>
        <path className="gs-aira-mouth" d={thinking ? "M21 33.5 L27 33.5" : "M20.5 33.5 Q24 36.5 27.5 33.5"} />
      </g>
    </svg>
  );
}

/**
 * Three small dots after "<name> is working on it" (D160): they fade in turn
 * (0.2 to 1, 1.2s loop, 0.2s apart); still dots under reduced motion.
 */
export function WorkingDots() {
  const reducedMotion = useReducedMotion();
  return (
    <span aria-hidden="true" data-testid="aira-working-dots" className="ml-1 inline-flex items-center gap-[3px] align-middle">
      {[0, 1, 2].map((index) => (
        <span key={index} className={cn("size-1 rounded-full bg-current", reducedMotion ? "opacity-60" : "gs-aira-dot")} />
      ))}
    </span>
  );
}
