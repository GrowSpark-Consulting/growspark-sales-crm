"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { cn } from "cn";
import type { AssistantBlock, AssistantChartBlock, AssistantTableBlock } from "@growspark/shared";
import { RECORD_TYPE_LABELS, blockHasData, recordHref } from "@/lib/assistant-presentation";
import { chartSummary, linePoints } from "@/lib/assistant-blocks";

/**
 * Rich answers (D178): one compact table or one small chart under an answer.
 * Every name and figure comes from the server's tool result, never from the
 * model's text; the browser only lays it out. Colours are theme tokens (the
 * chart uses --data-1, text stays in the ink tokens), so both themes follow.
 * The line draws in and the bars grow only when motion is allowed.
 */

export function AssistantBlockView({ block, onNavigate, reducedMotion }: { block: AssistantBlock; onNavigate: () => void; reducedMotion: boolean }) {
  // Never an empty frame: no rows, or a chart with one point, shows nothing (D186).
  if (!blockHasData(block)) return null;
  return block.kind === "table" ? (
    <TableBlockView block={block} onNavigate={onNavigate} />
  ) : (
    <ChartBlockView block={block} reducedMotion={reducedMotion} />
  );
}

function BlockFrame({ title, action, note, children, testId }: { title: string; action?: React.ReactNode; note: string | null; children: React.ReactNode; testId: string }) {
  return (
    <figure data-testid={testId} className="w-full min-w-0 overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <figcaption className="min-w-0 truncate text-xs font-semibold text-ink">{title}</figcaption>
        {action}
      </div>
      {children}
      {note && <p className="border-t border-line px-3 py-1.5 text-[11px] text-ink-muted">{note}</p>}
    </figure>
  );
}

function TableBlockView({ block, onNavigate }: { block: AssistantTableBlock; onNavigate: () => void }) {
  return (
    <BlockFrame title={block.title} note={block.note} testId="aira-block-table">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <caption className="sr-only">{block.title}</caption>
          <thead className="bg-surface-sunken">
            <tr>
              {block.columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn("px-3 py-1.5 font-medium whitespace-nowrap text-ink-muted", column.align === "end" ? "text-right" : "text-left")}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-t border-line">
                {row.cells.map((cell, cellIndex) => {
                  const column = block.columns[cellIndex];
                  const end = column?.align === "end";
                  const Cell = cellIndex === 0 ? "th" : "td";
                  return (
                    <Cell
                      key={cellIndex}
                      {...(cellIndex === 0 ? { scope: "row" } : {})}
                      className={cn(
                        "px-3 py-1.5 align-top text-ink",
                        end ? "text-right whitespace-nowrap tabular-nums" : "text-left",
                        cellIndex === 0 ? "max-w-[11rem] font-medium" : "font-normal",
                      )}
                    >
                      {cellIndex === 0 && row.link ? (
                        <Link
                          href={recordHref(row.link)}
                          onClick={onNavigate}
                          title={`View ${RECORD_TYPE_LABELS[row.link.type].toLowerCase()}`}
                          className="block truncate text-ink underline decoration-line-strong underline-offset-2 hover:text-primary hover:decoration-current"
                        >
                          <span className="sr-only">View {RECORD_TYPE_LABELS[row.link.type].toLowerCase()}: </span>
                          {cell}
                        </Link>
                      ) : (
                        <span className={cn(cellIndex === 0 && "block truncate")}>{cell}</span>
                      )}
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </BlockFrame>
  );
}

/** The data behind a chart, as a table: the accessible and exact view (D178). */
function ChartDataTable({ block, id }: { block: AssistantChartBlock; id: string }) {
  return (
    <table id={id} data-testid="aira-chart-data" className="w-full border-collapse border-t border-line text-xs">
      <caption className="sr-only">{block.title}</caption>
      <thead className="bg-surface-sunken">
        <tr>
          <th scope="col" className="px-3 py-1.5 text-left font-medium text-ink-muted">{block.categoryLabel}</th>
          <th scope="col" className="px-3 py-1.5 text-right font-medium text-ink-muted">{block.valueLabel}</th>
        </tr>
      </thead>
      <tbody>
        {block.points.map((point) => (
          <tr key={point.label} className="border-t border-line">
            <th scope="row" className="px-3 py-1.5 text-left font-normal text-ink">{point.label}</th>
            <td className="px-3 py-1.5 text-right whitespace-nowrap text-ink tabular-nums">{point.display}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ChartBlockView({ block, reducedMotion }: { block: AssistantChartBlock; reducedMotion: boolean }) {
  const [showData, setShowData] = useState(false);
  const tableId = useId();
  const toggle = (
    <button
      type="button"
      onClick={() => setShowData((value) => !value)}
      aria-expanded={showData}
      aria-controls={tableId}
      className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-ink-muted hover:bg-surface-hover hover:text-ink"
    >
      {showData ? "Hide data" : "Show data"}
      <ChevronDown className={cn("size-3", showData && "rotate-180")} aria-hidden="true" />
    </button>
  );
  return (
    <BlockFrame title={block.title} action={toggle} note={block.note} testId="aira-block-chart">
      <div className="px-3 py-3">
        {block.chart === "bar" ? <BarChart block={block} reducedMotion={reducedMotion} /> : <LineChart block={block} reducedMotion={reducedMotion} />}
      </div>
      {showData && <ChartDataTable block={block} id={tableId} />}
    </BlockFrame>
  );
}

/** Horizontal bars: long stage and source names stay readable at the panel's width. */
function BarChart({ block, reducedMotion }: { block: AssistantChartBlock; reducedMotion: boolean }) {
  const max = Math.max(...block.points.map((point) => point.value), 0);
  return (
    <div role="img" aria-label={chartSummary(block)} data-testid="aira-bar-chart">
      <ul aria-hidden="true" className="space-y-1.5">
        {block.points.map((point, index) => {
          const share = max > 0 ? Math.max(point.value / max, 0) : 0;
          return (
            <li key={point.label} className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_auto] items-center gap-2 text-xs">
              <span className="truncate text-ink-muted" title={point.label}>
                {point.label}
              </span>
              <svg className="h-3 w-full overflow-visible border-l border-line-strong" preserveAspectRatio="none" focusable="false">
                <title>{`${point.label}: ${point.display}`}</title>
                {share > 0 && (
                  <rect
                    data-testid="aira-bar"
                    x="0"
                    y="1"
                    height="10"
                    rx="3"
                    width={`${(share * 100).toFixed(2)}%`}
                    fill="var(--data-1)"
                    className={cn(!reducedMotion && "gs-aira-bar-grow")}
                    style={reducedMotion ? undefined : { animationDelay: `${index * 40}ms` }}
                  />
                )}
              </svg>
              <span className="text-right font-medium whitespace-nowrap text-ink tabular-nums">{point.display}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const LINE = { width: 320, height: 132, top: 22, bottom: 22, side: 10 } as const;

function LineChart({ block, reducedMotion }: { block: AssistantChartBlock; reducedMotion: boolean }) {
  const points = linePoints(block.points, LINE);
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
  const last = points[points.length - 1]!;
  const peak = points.reduce((best, point) => (point.value > best.value ? point : best), points[0]!);
  const baseline = LINE.height - LINE.bottom;
  // X labels: first and last, and the middle one when there are five or more.
  const labelled = new Set([0, points.length - 1, ...(points.length >= 5 ? [Math.floor((points.length - 1) / 2)] : [])]);
  return (
    <svg
      viewBox={`0 0 ${LINE.width} ${LINE.height}`}
      className="block h-auto w-full overflow-visible"
      role="img"
      aria-label={chartSummary(block)}
      data-testid="aira-line-chart"
    >
      {/* Hairline grid: baseline and the top of the scale. */}
      <line x1={LINE.side} x2={LINE.width - LINE.side} y1={baseline} y2={baseline} stroke="var(--line-strong)" strokeWidth="1" />
      <line x1={LINE.side} x2={LINE.width - LINE.side} y1={LINE.top} y2={LINE.top} stroke="var(--line)" strokeWidth="1" strokeDasharray="2 3" />
      <path
        d={path}
        fill="none"
        stroke="var(--data-1)"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        pathLength={1}
        data-testid="aira-line"
        className={cn(!reducedMotion && "gs-aira-line-draw")}
      />
      {points.map((point, index) => (
        <g key={point.label}>
          {/* A wider invisible target so the native tooltip is easy to hit. */}
          <circle cx={point.x} cy={point.y} r="9" fill="transparent">
            <title>{`${point.label}: ${point.display}`}</title>
          </circle>
          <circle
            cx={point.x}
            cy={point.y}
            r={index === points.length - 1 ? 4 : 2.5}
            fill={index === points.length - 1 ? "var(--data-1)" : "var(--surface)"}
            stroke="var(--data-1)"
            strokeWidth="1.5"
            pointerEvents="none"
          />
          {labelled.has(index) && (
            <text
              x={point.x}
              y={LINE.height - 6}
              textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"}
              className="fill-ink-muted text-[10px]"
            >
              {point.label}
            </text>
          )}
        </g>
      ))}
      {/* Selective direct labels: the latest value, and the peak when it is a different point. */}
      <text x={last.x} y={last.y - 9} textAnchor="end" className="fill-ink text-[11px] font-semibold tabular-nums">
        {last.display}
      </text>
      {peak !== last && (
        <text x={peak.x} y={peak.y - 9} textAnchor={peak === points[0] ? "start" : "middle"} className="fill-ink-muted text-[10px] tabular-nums">
          {peak.display}
        </text>
      )}
    </svg>
  );
}
