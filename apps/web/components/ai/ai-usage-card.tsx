"use client";

import { AI_FEATURES, type AiFeature, type AiUsageStatus } from "@growspark/shared";
import { useAiUsage } from "@/hooks/use-ai";

const FEATURE_LABEL: Record<AiFeature, string> = {
  FOLLOW_UP: "Email drafts",
  LEAD_SCORE: "Lead scoring",
  ASSISTANT: "Assistant",
};

type Row = { feature: AiFeature; status: AiUsageStatus; count: number };

function total(rows: Row[], feature: AiFeature, status: AiUsageStatus): number {
  return rows.filter((row) => row.feature === feature && row.status === status).reduce((sum, row) => sum + row.count, 0);
}

/** Settings → Organisation (Admin): AI calls by feature for today and the last 7 days, and the limits. */
export function AiUsageCard({ isAdmin }: { isAdmin: boolean }) {
  const query = useAiUsage(isAdmin);
  const data = query.data?.data;
  // Anything unexpected hides the card: AI usage is a convenience, never a reason a settings page breaks.
  if (!data || !Array.isArray(data.today) || !Array.isArray(data.last7Days) || !data.limits) return null;

  return (
    <section className="max-w-3xl space-y-3 rounded-lg border border-line bg-surface p-4" aria-labelledby="ai-usage-heading">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="ai-usage-heading" className="h3">
          AI usage
        </h2>
        <span className="text-sm text-ink-muted">{data.enabled ? "AI is on" : "AI is off"}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">AI calls by feature</caption>
          <thead>
            <tr className="text-left text-ink-muted">
              <th scope="col" className="py-1 pr-3 font-medium">Feature</th>
              <th scope="col" className="py-1 pr-3 font-medium">Today</th>
              <th scope="col" className="py-1 pr-3 font-medium">Last 7 days</th>
              <th scope="col" className="py-1 font-medium">Failed / blocked (7 days)</th>
            </tr>
          </thead>
          <tbody>
            {AI_FEATURES.map((feature) => (
              <tr key={feature} className="border-t border-line">
                <th scope="row" className="py-1 pr-3 text-left font-medium text-ink">{FEATURE_LABEL[feature]}</th>
                <td className="py-1 pr-3">{total(data.today, feature, "OK")}</td>
                <td className="py-1 pr-3">{total(data.last7Days, feature, "OK")}</td>
                <td className="py-1">
                  {total(data.last7Days, feature, "ERROR")} failed, {total(data.last7Days, feature, "RATE_LIMITED")} blocked
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-ink-muted">
        Limits: {data.limits.userHourly} calls per person per hour, {data.limits.orgDaily} per day and {data.limits.orgPerMinute} a minute for the whole organisation. Only counts are
        stored, never what was asked or answered.
      </p>
    </section>
  );
}
