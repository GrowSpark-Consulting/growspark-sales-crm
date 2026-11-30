"use client";

import { PERMISSIONS } from "@growspark/shared";
import { useAiFeature } from "@/hooks/use-ai";
import { useMe } from "@/hooks/use-me";
import { useLeadQuality, type ReportsParams } from "@/hooks/use-reports";
import { distributionColor, distributionLabel } from "@/lib/lead-score-presentation";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AiBadge } from "@/components/ai/ai-badge";
import { BandBar } from "@/components/ai/score-distribution";

/**
 * Reports: "Lead quality" (D129). Hot / Warm / Cold mix and average score per
 * lead source, from the stored scores of leads created in the page's range
 * (same range and Mine / All scope as the other reports). Scored leads only,
 * and it says so. A stacked bar per source plus a table that carries every
 * number (the text alternative). Hidden without AI, lead scoring or `ai:use`.
 */
export function LeadQualityPanel({ params }: { params: ReportsParams }) {
  const available = useAiFeature("leadScore");
  const permissions = useMe().data?.data?.permissions;
  const canRead = Array.isArray(permissions) && permissions.includes(PERMISSIONS.REPORTS_READ);
  const query = useLeadQuality(params, available && canRead);
  if (!available || !canRead) return null;

  const data = query.data?.data;
  if (query.isError || (data && (!Array.isArray(data.rows) || !data.totals))) return null;

  return (
    <section className="space-y-3 rounded-lg border border-line bg-surface p-4 xl:col-span-2" aria-labelledby="report-lead-quality">
      <div>
        <h2 id="report-lead-quality" className="h3 flex items-center gap-2">
          Lead quality <AiBadge />
        </h2>
        <p className="small text-ink-muted">
          Score bands and average score by source, for leads created in this range. Covers scored leads only
          {data ? ` (${data.totals.unscored} ${data.totals.unscored === 1 ? "lead" : "leads"} in this range ${data.totals.unscored === 1 ? "is" : "are"} not scored)` : ""}.
          Uses each score&apos;s own band, not staff overrides. Scores are indicative.
        </p>
      </div>

      {!data ? (
        <Skeleton className="h-40 w-full" />
      ) : data.rows.length === 0 ? (
        <p className="body text-ink-muted">No scored leads in this range yet.</p>
      ) : (
        <>
          <ul className="space-y-2.5" aria-hidden="true">
            {data.rows.map((row) => (
              <li key={row.sourceId} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm">
                <span className="truncate text-ink">{row.sourceName}</span>
                <BandBar hot={row.hot} warm={row.warm} cold={row.cold} label={row.sourceName} />
                <span className="gs-num w-20 text-right text-ink-muted">avg {row.averageScore}</span>
              </li>
            ))}
          </ul>
          <ul className="flex flex-wrap gap-3 text-xs text-ink-muted" aria-hidden="true">
            {(["HOT", "WARM", "COLD"] as const).map((key) => (
              <li key={key} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full" style={{ background: distributionColor(key) }} />
                {distributionLabel(key)}
              </li>
            ))}
          </ul>
          <div className="overflow-x-auto rounded-md border border-line">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Source</TableHead>
                  <TableHead className="text-right">Scored</TableHead>
                  <TableHead className="text-right">Hot</TableHead>
                  <TableHead className="text-right">Warm</TableHead>
                  <TableHead className="text-right">Cold</TableHead>
                  <TableHead className="text-right">Average score</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((row) => (
                  <TableRow key={row.sourceId}>
                    <TableCell>{row.sourceName}</TableCell>
                    <TableCell className="gs-num text-right">{row.scored}</TableCell>
                    <TableCell className="gs-num text-right">{row.hot}</TableCell>
                    <TableCell className="gs-num text-right">{row.warm}</TableCell>
                    <TableCell className="gs-num text-right">{row.cold}</TableCell>
                    <TableCell className="gs-num text-right">{row.averageScore}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell className="body-strong">Total</TableCell>
                  <TableCell className="gs-num body-strong text-right">{data.totals.scored}</TableCell>
                  <TableCell className="gs-num body-strong text-right">{data.totals.hot}</TableCell>
                  <TableCell className="gs-num body-strong text-right">{data.totals.warm}</TableCell>
                  <TableCell className="gs-num body-strong text-right">{data.totals.cold}</TableCell>
                  <TableCell className="gs-num body-strong text-right">{data.totals.averageScore ?? "–"}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </section>
  );
}
