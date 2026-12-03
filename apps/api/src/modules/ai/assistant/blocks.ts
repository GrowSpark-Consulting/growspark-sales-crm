import {
  ASSISTANT_BLOCK_ROW_MAX,
  type AssistantBlock,
  type AssistantChartBlock,
  type AssistantLink,
  type AssistantTableBlock,
} from '@growspark/shared';

/**
 * Rich answers (D178). A tool returns candidate displays built here from its
 * own rows: a compact table or a small chart. The model only picks one by id
 * ("b1") and writes a short summary; every number and name in a display comes
 * from the tool result, never from the model's text. At most
 * ASSISTANT_BLOCK_ROW_MAX rows, whatever the tool returned.
 */

export interface TableColumn {
  key: string;
  label: string;
  align?: 'start' | 'end';
}

export interface TableRowInput {
  cells: Record<string, string | null | undefined>;
  link?: AssistantLink | null;
}

/** [singular, plural] */
type Noun = readonly [string, string];

export function tableBlock(input: { title: string; columns: TableColumn[]; rows: TableRowInput[]; total?: number; noun?: Noun }): AssistantTableBlock {
  const rows = input.rows.slice(0, ASSISTANT_BLOCK_ROW_MAX);
  const total = Math.max(input.total ?? input.rows.length, rows.length);
  const noun = input.noun ?? ['row', 'rows'];
  return {
    kind: 'table',
    title: input.title,
    columns: input.columns.map((column) => ({ key: column.key, label: column.label, align: column.align ?? 'start' })),
    rows: rows.map((row) => ({
      cells: input.columns.map((column) => row.cells[column.key] ?? '—'),
      link: row.link ?? null,
    })),
    note: total > rows.length ? `Showing ${rows.length} of ${total} ${total === 1 ? noun[0] : noun[1]}.` : null,
  };
}

export interface ChartPointInput {
  label: string;
  /** A count, or a decimal money string such as "250000.00". */
  value: number | string;
  /** Exactly what the tool result says ("₹ 2,50,000.00"). */
  display: string;
}

/** For drawing only: bar lengths and line heights. Never shown as text. */
export function chartValue(value: number | string): number {
  const number = typeof value === 'number' ? value : Number.parseFloat(value.replace(/,/g, ''));
  return Number.isFinite(number) ? number : 0;
}

export function chartBlock(input: {
  chart: 'bar' | 'line';
  title: string;
  valueLabel: string;
  categoryLabel: string;
  unit: 'count' | 'money';
  points: ChartPointInput[];
  note?: string | null;
}): AssistantChartBlock | null {
  const max = input.chart === 'line' ? 24 : ASSISTANT_BLOCK_ROW_MAX;
  const points = input.points.slice(0, max).map((point) => ({ label: point.label, value: chartValue(point.value), display: point.display }));
  // A chart needs something to compare: two or more points.
  if (points.length < 2) return null;
  return {
    kind: 'chart',
    chart: input.chart,
    title: input.title,
    valueLabel: input.valueLabel,
    categoryLabel: input.categoryLabel,
    unit: input.unit,
    points,
    note: input.note ?? (input.points.length > points.length ? `Showing the first ${points.length}.` : null),
  };
}

/** A table with no rows or a chart with fewer than two points is never offered or shown (D186). */
export function blockHasData(block: AssistantBlock): boolean {
  return block.kind === 'table' ? block.rows.length > 0 : block.points.length >= 2;
}

/** What the model is told about a display it may choose ("table of 10 deals"). */
export function describeBlock(block: AssistantBlock): string {
  if (block.kind === 'table') return `table "${block.title}" (${block.rows.length} rows)`;
  return `${block.chart} chart "${block.title}" (${block.points.length} points)`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-15" -> "15 Dec 2026". Anything else is returned as it is. */
export function shortDate(key: string | null | undefined): string | null {
  if (!key) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(key);
  if (!match) return key;
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1] ?? match[2]} ${match[1]}`;
}

/** "2026-12-15 10:00" -> "15 Dec 2026, 10:00". */
export function shortDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const [date, time] = value.split(' ');
  const day = shortDate(date);
  return time ? `${day}, ${time}` : day;
}

/** "2026-11" -> "Nov 2026". */
export function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  return match ? `${MONTHS[Number(match[2]) - 1] ?? match[2]} ${match[1]}` : month;
}

const STATUS_WORDS: Record<string, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  QUALIFIED: 'Qualified',
  UNQUALIFIED: 'Unqualified',
  CONVERTED: 'Converted',
  OPEN: 'Open',
  WON: 'Won',
  LOST: 'Lost',
  HOT: 'Hot',
  WARM: 'Warm',
  COLD: 'Cold',
};

/** "QUALIFIED" -> "Qualified" for a table cell. */
export function statusWord(value: string | null | undefined): string | null {
  if (!value) return null;
  return STATUS_WORDS[value] ?? value.charAt(0) + value.slice(1).toLowerCase();
}
