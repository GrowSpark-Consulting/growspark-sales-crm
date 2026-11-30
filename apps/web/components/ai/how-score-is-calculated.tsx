"use client";

import { useState } from "react";
import { Info, ShieldCheck } from "lucide-react";
import { LEAD_SCORE_CONFIG as C, LEAD_SCORE_SIGNAL_LABELS as L } from "@growspark/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { scoreBandColor } from "@/lib/lead-score-presentation";

/** Turns the source table into words, e.g. "Website 15, Referral 15, Manual 10, Import 5, any other 5". */
function sourceText(): string {
  const named = Object.entries(C.source.byName).map(([name, points]) => `${name.charAt(0).toUpperCase()}${name.slice(1)} ${points}`);
  return [...named, `any other ${C.source.otherPoints}`].join(", ");
}

/**
 * The rule table, built from the shared scoring config (D121), so this panel
 * can never drift from what the API actually scores with.
 */
export function scoringRuleRows(): { label: string; points: string; max: number }[] {
  return [
    { label: L.contact, points: `Email ${C.contact.email}, phone ${C.contact.phone}, job title ${C.contact.jobTitle}`, max: C.contact.max },
    {
      label: L.company,
      points: `Company name ${C.company.companyName}, website or industry ${C.company.websiteOrIndustry}, budget or purchase timeline ${C.company.budgetOrTimeline}`,
      max: C.company.max,
    },
    {
      label: L.enquiry,
      points: `Enquiry plus notes: ${C.enquiry.longMinChars}+ characters ${C.enquiry.longPoints}, ${C.enquiry.mediumMinChars}–${C.enquiry.longMinChars - 1} characters ${C.enquiry.mediumPoints}, fewer 0`,
      max: C.enquiry.max,
    },
    { label: L.source, points: sourceText(), max: C.source.max },
    {
      label: L.engagement,
      points: `Activity in the last 7 days ${C.engagement.last7DaysPoints}, or last 30 days ${C.engagement.last30DaysPoints}; plus ${C.engagement.completedCallOrMeetingPoints} for a completed call or meeting`,
      max: C.engagement.max,
    },
    {
      label: L.status,
      points: `Qualified ${C.status.byStatus.QUALIFIED}, Contacted ${C.status.byStatus.CONTACTED}, New ${C.status.byStatus.NEW}, Unqualified ${C.status.byStatus.UNQUALIFIED}`,
      max: C.status.max,
    },
  ];
}

/** "How is this calculated?" (D128): a side drawer with the rules, the AI step, the bands and the privacy note. */
export function HowScoreIsCalculated() {
  const [open, setOpen] = useState(false);
  const rows = scoringRuleRows();
  const bands = [
    { band: "HOT" as const, text: `Hot ${C.bands.hotMin}–100` },
    { band: "WARM" as const, text: `Warm ${C.bands.warmMin}–${C.bands.hotMin - 1}` },
    { band: "COLD" as const, text: `Cold 0–${C.bands.warmMin - 1}` },
  ];

  return (
    <>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Info className="size-(--icon-md)" aria-hidden="true" />
        How is this calculated?
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-0 right-0 left-auto h-full max-h-none w-full max-w-lg translate-x-0 translate-y-0 content-start overflow-y-auto rounded-none sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>How the lead score is calculated</DialogTitle>
            <DialogDescription>
              Score = rules score (0–100) + an AI adjustment of −{C.ai.adjustmentMax} to +{C.ai.adjustmentMax}, kept between 0 and 100.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-5 text-sm">
            <section className="space-y-2">
              <h3 className="h3">1. The rules (our own code)</h3>
              <div className="overflow-x-auto rounded-md border border-line">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Rule</TableHead>
                      <TableHead>Points</TableHead>
                      <TableHead className="text-right">Max</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.label}>
                        <TableCell className="align-top font-medium">{row.label}</TableCell>
                        <TableCell className="whitespace-normal text-ink-muted">{row.points}</TableCell>
                        <TableCell className="gs-num text-right align-top">{row.max}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
            <section className="space-y-1">
              <h3 className="h3">2. The AI adjustment</h3>
              <p className="text-ink-muted">
                The AI reads the enquiry and recent notes and adds or removes up to {C.ai.adjustmentMax} points for clear intent and fit. If AI is off,
                busy or unsure, the rules score is used alone and marked &quot;Rules only&quot;.
              </p>
            </section>
            <section className="space-y-2">
              <h3 className="h3">3. The bands</h3>
              <ul className="flex flex-wrap gap-2">
                {bands.map((item) => (
                  <li
                    key={item.band}
                    className="rounded-full px-2.5 py-1 text-sm font-medium"
                    style={{ background: scoreBandColor(item.band).soft, color: scoreBandColor(item.band).solid }}
                  >
                    {item.text}
                  </li>
                ))}
              </ul>
              <p className="text-ink-muted">An Unqualified lead is always Cold. Staff can set a different priority at any time.</p>
            </section>
            <section className="flex gap-2 rounded-md border border-line bg-surface-sunken p-3">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
              <p className="text-ink-muted">
                The lead&apos;s name, email, phone and location are never sent to the AI, and they are removed from the enquiry text first. Scores are
                indicative, not a guarantee: use them to decide what to look at first.
              </p>
            </section>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
