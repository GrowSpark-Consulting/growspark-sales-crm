"use client";

import { forwardRef, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "cn";
import { AI_ASSISTANT_NAME } from "@growspark/shared";
import { ASK_LABEL, keycapLabel, markWelcomeSeen, readWelcomeSeen, type Starter } from "@/lib/assistant-presentation";
import { PHONE_QUERY, TOUCH_QUERY, useMediaQuery } from "@/hooks/use-reduced-motion";
import { AiraMark } from "@/components/ai/aira-mark";

/** The radar's first play (twice) this long after load, or after the welcome card has gone (D155). */
export const RADAR_FIRST_DELAY_MS = 1500;
/** Then once every this long, never continuously. */
export const RADAR_INTERVAL_MS = 30_000;
/** How many times the first play runs. */
const RADAR_FIRST_PLAYS = 2;
/**
 * The radar rings (D161): each widens by `spreadPx` while fading from
 * `startOpacity` to 0 over `durationMs` (ease-out); the second starts
 * `delayMs` after the first. Handed to globals.css as custom properties.
 */
export const RADAR = { spreadPx: 30, startOpacity: 0.4, borderPx: 1.5, durationMs: 5500, delayMs: 1500 } as const;

const RADAR_STYLE = {
  "--gs-radar-spread": `${RADAR.spreadPx}px`,
  "--gs-radar-opacity": String(RADAR.startOpacity),
  "--gs-radar-width": `${RADAR.borderPx}px`,
  "--gs-radar-duration": `${RADAR.durationMs}ms`,
  "--gs-radar-delay": `${RADAR.delayMs}ms`,
} as React.CSSProperties;
/** The welcome card appears this long after load (D157)... */
export const WELCOME_DELAY_MS = 1500;
/** ...and leaves by itself after this long. */
export const WELCOME_HIDE_MS = 12_000;

type WelcomePhase = "waiting" | "showing" | "done";

/**
 * The floating launcher at the bottom right (D156): a capsule in the raised
 * surface with the mascot in a circle overlapping its left end, "Ask <name>",
 * a muted second line and a keycap; on phones only the round mark.
 *
 * Around it, a quiet radar (D155, D161): two thin rings that widen and fade, played
 * on a timer (twice after load, then once every 30 seconds), never while the
 * panel is open, the launcher is hovered or focused, the tab is hidden or the
 * welcome card shows; none at all under reduced motion.
 *
 * Above it, once ever, a small welcome card (D157) that never opens the panel
 * itself; its starter chips do, when clicked.
 *
 * Above page content (z-40), below the panel, dialogs (z-50) and toasts.
 */
export const AiraLauncher = forwardRef<
  HTMLButtonElement,
  {
    open: boolean;
    onOpen: () => void;
    onAsk: (question: string) => void;
    reducedMotion: boolean;
    mac: boolean;
    subtitle: string;
    starters: readonly Starter[];
  }
>(function AiraLauncher({ open, onOpen, onAsk, reducedMotion, mac, subtitle, starters }, ref) {
  const phone = useMediaQuery(PHONE_QUERY);
  const touch = useMediaQuery(TOUCH_QUERY);
  // Phones never get the card; a browser that has seen it (or cannot say) neither.
  const [welcome, setWelcome] = useState<WelcomePhase>(() => (phone || readWelcomeSeen() ? "done" : "waiting"));
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [radarRun, setRadarRun] = useState(0);
  const [radarPlaying, setRadarPlaying] = useState(false);
  const radarLeft = useRef(0);
  const blocked = open || hovered || focused;
  const blockedRef = useRef(blocked);
  const cardRef = useRef<HTMLElement>(null);

  // Opening the panel (from anywhere) ends the welcome card and stops the radar.
  if (open && welcome !== "done") setWelcome("done");
  if (blocked && radarPlaying) setRadarPlaying(false);

  useEffect(() => {
    blockedRef.current = blocked;
  }, [blocked]);

  // The welcome card: appears once after a short pause, remembered at that moment.
  useEffect(() => {
    if (welcome !== "waiting") return;
    const timer = setTimeout(() => {
      markWelcomeSeen();
      setWelcome("showing");
    }, WELCOME_DELAY_MS);
    return () => clearTimeout(timer);
  }, [welcome]);

  // ...and leaves after a while, or on a click anywhere else.
  useEffect(() => {
    if (welcome !== "showing") return;
    const timer = setTimeout(() => setWelcome("done"), WELCOME_HIDE_MS);
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && cardRef.current?.contains(event.target)) return;
      setWelcome("done");
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [welcome]);

  // The radar: on a schedule, only after the welcome card is gone, never under reduced motion.
  const radarEnabled = !reducedMotion && welcome === "done";
  useEffect(() => {
    if (!radarEnabled) return;
    function play(times: number) {
      if (blockedRef.current || document.hidden) return; // Skipped, not queued.
      radarLeft.current = times;
      setRadarPlaying(true);
      setRadarRun((run) => run + 1);
    }
    let interval: ReturnType<typeof setInterval> | undefined;
    const first = setTimeout(() => {
      play(RADAR_FIRST_PLAYS);
      interval = setInterval(() => play(1), RADAR_INTERVAL_MS);
    }, RADAR_FIRST_DELAY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
      radarLeft.current = 0;
    };
  }, [radarEnabled]);

  /** The later ring finished: play again if a repeat is due, otherwise stop (no infinite animation). */
  function onRadarEnd() {
    radarLeft.current -= 1;
    if (radarLeft.current > 0 && !blockedRef.current && !document.hidden) setRadarRun((run) => run + 1);
    else {
      radarLeft.current = 0;
      setRadarPlaying(false);
    }
  }

  function stopRadar() {
    radarLeft.current = 0;
  }

  const showRadar = radarEnabled && radarPlaying && !blocked;
  const showWelcome = welcome === "showing" && !open && !phone;

  return (
    <div
      hidden={open}
      data-testid="aira-dock"
      style={RADAR_STYLE}
      className={cn(
        "fixed z-40 print:hidden",
        "right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))]",
        "sm:right-[calc(1.5rem+env(safe-area-inset-right))] sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))]",
        !reducedMotion && "gs-aira-launcher-enter",
      )}
    >
      {showRadar && (
        <>
          <span key={`a${radarRun}`} aria-hidden="true" data-testid="aira-radar-ring" className="gs-aira-radar-ring" />
          <span
            key={`b${radarRun}`}
            aria-hidden="true"
            data-testid="aira-radar-ring"
            className="gs-aira-radar-ring gs-aira-radar-ring-late"
            onAnimationEnd={onRadarEnd}
          />
        </>
      )}

      {showWelcome && (
        <WelcomeCard
          ref={cardRef}
          starters={starters.slice(0, 2)}
          reducedMotion={reducedMotion}
          onClose={() => setWelcome("done")}
          onAsk={(question) => {
            setWelcome("done");
            onAsk(question);
          }}
        />
      )}

      <button
        ref={ref}
        type="button"
        onClick={onOpen}
        onMouseEnter={() => {
          stopRadar();
          setHovered(true);
        }}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => {
          stopRadar();
          setFocused(true);
        }}
        onBlur={() => setFocused(false)}
        aria-label={ASK_LABEL}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="aira-launcher"
        data-layout={phone ? "mark" : "capsule"}
        className={cn(
          "gs-aira-capsule group relative flex items-center rounded-full border bg-surface text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          phone ? "size-11 justify-center" : "h-[52px] gap-3 pr-4 pl-[58px] text-left",
          !reducedMotion && "transition-[transform,border-color] duration-200 ease-out hover:-translate-y-px focus-visible:-translate-y-px",
        )}
      >
        {phone ? (
          <AiraMark size={26} animated data-testid="aira-launcher-mark" />
        ) : (
          <>
            <span
              aria-hidden="true"
              className="gs-aira-capsule-mark absolute top-1/2 -left-3.5 grid size-[62px] -translate-y-1/2 place-items-center rounded-full border bg-surface text-ink"
            >
              <AiraMark size={34} animated data-testid="aira-launcher-mark" />
            </span>
            <span className="flex flex-col leading-tight whitespace-nowrap">
              <span className="text-sm font-medium">{ASK_LABEL}</span>
              <span data-testid="aira-launcher-subtitle" className="text-[11px] text-ink-muted">
                {subtitle}
              </span>
            </span>
            {!touch && (
              <kbd
                data-testid="aira-keycap"
                className="hidden items-center rounded-md border border-line bg-surface-sunken px-1.5 py-0.5 font-sans text-[11px] leading-none font-medium text-ink-muted md:inline-flex"
              >
                {keycapLabel(mac)}
              </kbd>
            )}
          </>
        )}
      </button>
    </div>
  );
});

const WelcomeCard = forwardRef<
  HTMLElement,
  { starters: readonly Starter[]; reducedMotion: boolean; onClose: () => void; onAsk: (question: string) => void }
>(function WelcomeCard({ starters, reducedMotion, onClose, onAsk }, ref) {
  return (
    <section
      ref={ref}
      aria-labelledby="aira-welcome-title"
      data-testid="aira-welcome"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
      className={cn("gs-aira-float absolute right-0 bottom-full mb-4 w-[280px] rounded-2xl border bg-surface p-3.5 text-ink", !reducedMotion && "gs-aira-welcome")}
    >
      <div className="flex items-start gap-2.5">
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink">
          <AiraMark size={20} data-testid="aira-welcome-mark" />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <p id="aira-welcome-title" className="text-sm font-medium">
            Hi, I&apos;m {AI_ASSISTANT_NAME}
          </p>
          <p className="mt-0.5 text-xs leading-snug text-ink-muted">Ask about your leads, deals and tasks, or how any part of the CRM works.</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close welcome message"
          className="-mt-1 -mr-1 grid size-7 shrink-0 place-items-center rounded-md text-ink-muted outline-none hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <ul aria-label="Suggested questions" className="mt-3 flex flex-wrap gap-1.5">
        {starters.map((starter) => (
          <li key={starter.question} className="max-w-full">
            <button
              type="button"
              onClick={() => onAsk(starter.question)}
              className="max-w-full rounded-full border border-line bg-surface px-2.5 py-1 text-left text-xs leading-snug text-ink outline-none hover:border-line-strong hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            >
              {starter.question}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
});
