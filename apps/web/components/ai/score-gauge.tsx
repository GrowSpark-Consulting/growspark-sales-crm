"use client";

import { useEffect, useRef, useState } from "react";
import type { ScoreBand } from "@growspark/shared";
import {
  countUpValue,
  gaugeArcPath,
  gaugePoint,
  gaugeZones,
  prefersReducedMotion,
  scoreAriaLabel,
  scoreBandColor,
  scoreBandLabel,
} from "@/lib/lead-score-presentation";

const DURATION_MS = 900;

/**
 * Animates a number from the previous value it was given (or `from` on first
 * render) to the new one with an ease-out curve. Jumps straight to the end
 * when the user prefers reduced motion or the browser has no
 * requestAnimationFrame.
 */
export function useCountUp(target: number, from = 0): number {
  const [shown, setShown] = useState(() => (prefersReducedMotion() || typeof requestAnimationFrame !== "function" ? target : from));
  const previous = useRef(from);

  useEffect(() => {
    const start = previous.current;
    previous.current = target;
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function" || start === target) {
      setShown(target);
      return;
    }
    let frame = 0;
    const began = performance.now();
    const tick = (time: number) => {
      const t = Math.min(1, (time - began) / DURATION_MS);
      setShown(countUpValue(start, target, t));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return shown;
}

const CX = 100;
const CY = 100;
const R = 80;
const STROKE = 16;

/**
 * A semicircular 0-100 gauge with the three band zones, a filled arc and a
 * marker at the score, the number in the middle and the band label under it.
 * The whole drawing is one image with a text alternative ("Lead score 72 out
 * of 100, Hot"); the visible number and label are also real text.
 */
export function ScoreGauge({ value, band }: { value: number; band: ScoreBand }) {
  const shown = useCountUp(value);
  const color = scoreBandColor(band);
  const marker = gaugePoint(CX, CY, R, shown);
  const hot = band === "HOT";

  return (
    <div className="flex flex-col items-center" role="img" aria-label={scoreAriaLabel(value, band)}>
      <svg
        viewBox="0 0 200 116"
        className="w-full max-w-[240px] overflow-visible"
        aria-hidden="true"
        style={hot ? { filter: "drop-shadow(0 0 10px color-mix(in srgb, var(--accent) 35%, transparent))" } : undefined}
      >
        {gaugeZones().map((zone) => (
          <path
            key={zone.band}
            d={gaugeArcPath(CX, CY, R, zone.from + (zone.from === 0 ? 0 : 0.6), zone.to - (zone.to === 100 ? 0 : 0.6))}
            fill="none"
            stroke={scoreBandColor(zone.band).soft}
            strokeWidth={STROKE}
            strokeLinecap="butt"
            data-zone={zone.band}
          />
        ))}
        {shown > 0 && (
          <path d={gaugeArcPath(CX, CY, R, 0, shown)} fill="none" stroke={color.solid} strokeWidth={STROKE} strokeLinecap="round" data-testid="gauge-fill" />
        )}
        <circle cx={marker.x} cy={marker.y} r={STROKE / 2 + 2} fill="var(--surface)" stroke={color.solid} strokeWidth={3} />
        <text x={8} y={114} className="fill-ink-muted text-[9px]">
          0
        </text>
        <text x={192} y={114} textAnchor="end" className="fill-ink-muted text-[9px]">
          100
        </text>
      </svg>
      <div className="-mt-14 flex flex-col items-center">
        <span className="gs-num text-4xl leading-none font-semibold text-ink" aria-hidden="true">
          {shown}
        </span>
        <span className="mt-1 text-sm font-medium" style={{ color: color.solid }} aria-hidden="true">
          {scoreBandLabel(band)}
        </span>
      </div>
    </div>
  );
}
