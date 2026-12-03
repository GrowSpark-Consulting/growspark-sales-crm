import type { AssistantChartBlock } from "@growspark/shared";

/**
 * Pure layout helpers for the assistant's charts (D178). The figures shown
 * are always the server's `display` strings; `value` is used only to place
 * marks.
 */

/** What a screen reader hears for a chart: the title, then every point as the CRM wrote it. */
export function chartSummary(block: Pick<AssistantChartBlock, "title" | "chart" | "points">): string {
  const kind = block.chart === "bar" ? "Bar chart" : "Line chart";
  const points = block.points.map((point) => `${point.label}: ${point.display}`).join("; ");
  return `${kind}, ${block.title}. ${points}.`;
}

export interface PlottedPoint {
  label: string;
  display: string;
  value: number;
  x: number;
  y: number;
}

/**
 * Points in a line chart's drawing box. The scale starts at zero (or at the
 * lowest value when one is negative), so a flat month never looks like a dip
 * from a cut-off axis.
 */
export function linePoints(
  points: AssistantChartBlock["points"],
  box: { width: number; height: number; top: number; bottom: number; side: number },
): PlottedPoint[] {
  const values = points.map((point) => point.value);
  const high = Math.max(...values, 0);
  const low = Math.min(...values, 0);
  const span = high - low || 1;
  const innerWidth = box.width - box.side * 2;
  const innerHeight = box.height - box.top - box.bottom;
  const step = points.length > 1 ? innerWidth / (points.length - 1) : 0;
  return points.map((point, index) => ({
    label: point.label,
    display: point.display,
    value: point.value,
    x: points.length > 1 ? box.side + step * index : box.width / 2,
    y: box.top + innerHeight - ((point.value - low) / span) * innerHeight,
  }));
}
