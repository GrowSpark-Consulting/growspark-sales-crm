"use client";

import { forwardRef, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "cn";
import { AI_ASSISTANT_NAME } from "@growspark/shared";
import { ASK_LABEL, keycapLabel, markWelcomeSeen, readWelcomeSeen, type Starter } from "@/lib/assistant-presentation";
import { PHONE_QUERY, TOUCH_QUERY, useMediaQuery } from "@/hooks/use-reduced-motion";
import { AiraMark } from "@/components/ai/aira-mark";

/**
 * Every radar and beacon value, in one place (D165, D166). globals.css reads
 * them through custom properties on the launcher's wrapper; nothing there
 * repeats a number.
 *
 * - Ripple: two rings, 1.2s apart, each widening about 40px while fading
 *   from 0.55 to 0 over 3.5s (ease-out), 1.5px wide.
 * - Schedule: twice 1.5s after load (or after the welcome card has gone),
 *   then one tick every 15s. Every third tick (45s) plays the beacon instead
 *   of the ripple.
 * - Beacon: three rings at 0, 0.6s and 1.2s; the capsule lifts 3px and
 *   settles once (700ms, ease-out); the antenna dot glows for about 1.5s.
 */
export const RADAR = {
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
} as const;

const RADAR_STYLE = {
  "--gs-radar-spread": `${RADAR.spreadPx}px`,
  "--gs-radar-opacity": String(RADAR.startOpacity),
  "--gs-radar-width": `${RADAR.borderPx}px`,
  "--gs-radar-duration": `${RADAR.durationMs}ms`,
  "--gs-beacon-lift": `${-RADAR.liftPx}px`,
  "--gs-beacon-lift-duration": `${RADAR.liftMs}ms`,
  "--gs-beacon-glow-duration": `${RADAR.glowMs}ms`,
} as React.CSSProperties;

/** The welcome card appears this long after load (D157)... */
export const WELCOME_DELAY_MS = 1500;
/** ...and leaves by itself after this long on screen; the clock pauses while it is hovered or focused (D167). */
export const WELCOME_HIDE_MS = 20_000;

type WelcomePhase = "waiting" | "showing" | "done";
type EffectKind = "ripple" | "beacon";
interface Effect {
  kind: EffectKind;
  run: number;
}

/** Which effect a scheduled tick plays: every third tick is the beacon. */
export function effectForTick(tick: number): EffectKind {
  return tick > 0 && tick % RADAR.beaconEvery === 0 ? "beacon" : "ripple";
}

/**
 * The floating launcher at the bottom right (D156, D164): a capsule with a
 * soft moss glow and a moss-tinted border, the mascot in a tinted circle
 * overlapping its left end, "Ask <name>", a muted second line and a keycap;
 * on phones only the round mark. The mascot's antenna dot breathes while idle.
 *
 * Around it (D165): the radar ripple on a 15-second tick and, every third
 * tick, the beacon. Never while the panel is open, the launcher is hovered or
 * focused, the tab is hidden or the welcome card shows (or is due); none at
 * all under reduced motion. One timer at a time (a chained setTimeout); a run
 * ends on its last ring's animationend. No per-frame rendering.
 *
 * Above it, once ever, the welcome card (D167), which arrives with one
 * beacon and never opens the panel itself; its starter chips do, when clicked.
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
  const [effect, setEffect] = useState<Effect | null>(null);
  const playsLeft = useRef(0);
  const runCount = useRef(0);
  const blocked = open || hovered || focused;
  const blockedRef = useRef(blocked);

  // Opening the panel (from anywhere) ends the welcome card and stops the radar.
  if (open && welcome !== "done") setWelcome("done");
  if (blocked && effect) setEffect(null);

  useEffect(() => {
    blockedRef.current = blocked;
  }, [blocked]);

  // The welcome card: appears once after a short pause, remembered at that
  // moment, and arrives with one beacon on the capsule (none under reduced motion).
  useEffect(() => {
    if (welcome !== "waiting") return;
    const timer = setTimeout(() => {
      markWelcomeSeen();
      setWelcome("showing");
      if (!reducedMotion && !blockedRef.current) {
        playsLeft.current = 1;
        runCount.current += 1;
        setEffect({ kind: "beacon", run: runCount.current });
      }
    }, WELCOME_DELAY_MS);
    return () => clearTimeout(timer);
  }, [welcome, reducedMotion]);

  // The radar: one chained timer, only after the welcome card is gone, never under reduced motion.
  const radarEnabled = !reducedMotion && welcome === "done";
  useEffect(() => {
    if (!radarEnabled) return;
    let tick = 0;
    let timer: ReturnType<typeof setTimeout>;
    function play(kind: EffectKind, times: number) {
      if (blockedRef.current || document.hidden) return; // Skipped, not queued.
      playsLeft.current = times;
      runCount.current += 1;
      setEffect({ kind, run: runCount.current });
    }
    function next() {
      tick += 1;
      play(effectForTick(tick), 1);
      timer = setTimeout(next, RADAR.intervalMs);
    }
    timer = setTimeout(() => {
      play("ripple", RADAR.firstPlays);
      timer = setTimeout(next, RADAR.intervalMs);
    }, RADAR.firstDelayMs);
    return () => {
      clearTimeout(timer);
      playsLeft.current = 0;
    };
  }, [radarEnabled]);

  /** The last ring finished: play again if a repeat is due, otherwise stop (no infinite animation). */
  function onEffectEnd() {
    playsLeft.current -= 1;
    if (playsLeft.current > 0 && !blockedRef.current && !document.hidden) {
      runCount.current += 1;
      const run = runCount.current;
      setEffect((current) => (current ? { kind: current.kind, run } : null));
    } else {
      playsLeft.current = 0;
      setEffect(null);
    }
  }

  function stopEffect() {
    playsLeft.current = 0;
  }

  const visibleEffect = !reducedMotion && !blocked ? effect : null;
  const beaconing = visibleEffect?.kind === "beacon";
  const ringDelays = visibleEffect ? (beaconing ? RADAR.beaconDelaysMs : RADAR.rippleDelaysMs) : [];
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
      {visibleEffect &&
        ringDelays.map((delay, index) => (
          <span
            key={`${visibleEffect.run}-${index}`}
            aria-hidden="true"
            data-testid="aira-radar-ring"
            data-effect={visibleEffect.kind}
            className="gs-aira-radar-ring"
            style={{ animationDelay: `${delay}ms` }}
            onAnimationEnd={index === ringDelays.length - 1 ? onEffectEnd : undefined}
          />
        ))}

      {showWelcome && (
        <WelcomeCard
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
          stopEffect();
          setHovered(true);
        }}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => {
          stopEffect();
          setFocused(true);
        }}
        onBlur={() => setFocused(false)}
        aria-label={ASK_LABEL}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="aira-launcher"
        data-layout={phone ? "mark" : "capsule"}
        className={cn(
          "gs-aira-capsule group relative flex items-center rounded-full bg-surface text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          phone ? "size-11 justify-center" : "h-[52px] gap-3 pr-4 pl-[58px] text-left",
          !reducedMotion && "transition-[translate,border-color] duration-200 ease-out hover:-translate-y-px focus-visible:-translate-y-px",
          beaconing && "gs-aira-lift",
        )}
      >
        {phone ? (
          <AiraMark size={26} animated online glow={beaconing} data-testid="aira-launcher-mark" />
        ) : (
          <>
            <span
              aria-hidden="true"
              data-testid="aira-launcher-circle"
              className="gs-aira-capsule-mark absolute top-1/2 -left-3.5 grid size-[62px] -translate-y-1/2 place-items-center rounded-full bg-primary-soft text-ink"
            >
              <AiraMark size={34} animated online glow={beaconing} data-testid="aira-launcher-mark" />
            </span>
            <span className="flex flex-col leading-tight whitespace-nowrap">
              <span data-testid="aira-launcher-label" className="text-sm font-semibold">
                {ASK_LABEL}
              </span>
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

function WelcomeCard({
  starters,
  reducedMotion,
  onClose,
  onAsk,
}: {
  starters: readonly Starter[];
  reducedMotion: boolean;
  onClose: () => void;
  onAsk: (question: string) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const paused = hovered || focusWithin;
  const remaining = useRef(WELCOME_HIDE_MS);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // About 20 seconds on screen; the clock stops while the person hovers or
  // focuses inside the card and resumes with whatever time was left.
  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = setTimeout(() => onCloseRef.current(), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [paused]);

  // ...or on a click anywhere else.
  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return;
      onCloseRef.current();
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  return (
    <section
      ref={ref}
      aria-labelledby="aira-welcome-title"
      data-testid="aira-welcome"
      data-paused={paused ? "true" : "false"}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocusWithin(true)}
      onBlur={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setFocusWithin(false);
      }}
      className={cn(
        "gs-aira-float gs-aira-welcome-card absolute right-0 bottom-full mb-5 w-[320px] max-w-[calc(100vw-2rem)] rounded-2xl border bg-surface text-ink",
        !reducedMotion && "gs-aira-welcome",
      )}
    >
      <span aria-hidden="true" data-testid="aira-welcome-accent" className="absolute inset-x-0 top-0 h-[3px] rounded-t-2xl bg-primary" />
      <div className="px-4 pt-[18px] pb-4">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-full bg-primary-soft text-ink">
            <AiraMark size={44} blinkOnce data-testid="aira-welcome-mark" />
          </span>
          <div className="min-w-0 flex-1">
            <span
              data-testid="aira-welcome-new"
              className="inline-flex rounded-full bg-brand-accent-soft px-2 py-0.5 text-[11px] leading-4 font-semibold text-brand-accent"
            >
              New
            </span>
            <p id="aira-welcome-title" className="mt-1 text-[15px] leading-snug font-semibold">
              Hi, I&apos;m {AI_ASSISTANT_NAME}
            </p>
            <p className="mt-0.5 text-[13px] leading-snug text-ink-muted">Ask about your leads, deals and tasks, or how any part of the CRM works.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close welcome message"
            className="-mt-1 -mr-1.5 grid size-7 shrink-0 place-items-center rounded-md text-ink-muted outline-none hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        <ul aria-label="Suggested questions" className="mt-3.5 flex flex-wrap gap-1.5">
          {starters.map((starter) => (
            <li key={starter.question} className="max-w-full">
              <button
                type="button"
                onClick={() => onAsk(starter.question)}
                className="max-w-full rounded-full border border-line bg-surface px-3 py-1.5 text-left text-xs leading-snug text-ink outline-none hover:border-line-strong hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              >
                {starter.question}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {/* The pointer tail, aimed down at the capsule. */}
      <span aria-hidden="true" data-testid="aira-welcome-tail" className="gs-aira-tail absolute right-10 -bottom-[7px] size-3.5 rotate-45 border-r border-b bg-surface" />
    </section>
  );
}
