import { useCallback, useSyncExternalStore } from "react";

function mediaQuery(query: string): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query) : null;
}

/**
 * Whether a CSS media query matches, kept in sync as it changes (window
 * resized, OS setting switched). The server render and browsers without
 * matchMedia count as "does not match".
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = mediaQuery(query);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => mediaQuery(query)?.matches ?? false,
    () => false,
  );
}

/**
 * True when the user asked the system for less motion. Components use it to
 * leave their animation classes off entirely (globals.css also shortens every
 * animation as a safety net).
 */
export function useReducedMotion(): boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)");
}

/** Phone width: below Tailwind's `sm` breakpoint (640px). */
export const PHONE_QUERY = "(max-width: 639.98px)";
/** A touch screen as the main pointer: no keyboard hints there. */
export const TOUCH_QUERY = "(pointer: coarse)";
