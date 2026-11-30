import { describe, expect, it } from "vitest";
import type { LeadResponse } from "@growspark/shared";
import {
  bandForValue,
  clampScore,
  countUpValue,
  daysSince,
  distributionSegments,
  easeOutCubic,
  gaugeAngle,
  gaugeArcPath,
  gaugePoint,
  gaugeZones,
  recommendedNextAction,
  rulesOnlyExplanation,
  scoreAriaLabel,
  scoreBandBadgeVariant,
  scoreBandColor,
  scoreBandLabel,
  scoreBuildSegments,
  scoreHeadline,
  scoredAgo,
  toScoreSummary,
} from "@/lib/lead-score-presentation";

const NOW = new Date("2026-11-30T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

type InsightLead = Pick<LeadResponse, "status" | "score" | "priorityOverride" | "nextActivity" | "scoreDetails">;

function insightLead(band: "HOT" | "WARM" | "COLD" | null, extra: Partial<InsightLead> & { quietDays?: number | null } = {}): InsightLead {
  const { quietDays = 1, ...rest } = extra;
  return {
    status: "NEW",
    score: band ? { value: 50, band, rulePoints: 50, adjustment: null, reasons: [], method: "RULES_ONLY", model: null, scoredAt: NOW.toISOString() } : null,
    priorityOverride: null,
    nextActivity: null,
    scoreDetails: { factors: [], rulePointsNow: 50, lastActivityAt: quietDays === null ? null : daysAgo(quietDays), boost: [] },
    ...rest,
  };
}

const planned = { type: "CALL" as const, subject: "Call", dueAt: daysAgo(-2), isOverdue: false };
const overdue = { type: "TASK" as const, subject: "Follow up", dueAt: daysAgo(3), isOverdue: true };

describe("bands", () => {
  it("labels, badge tones and token colours (Hot clay, Warm ochre, Cold slate)", () => {
    expect(scoreBandLabel("WARM")).toBe("Warm");
    expect(scoreBandBadgeVariant("HOT")).toBe("accent");
    expect(scoreBandBadgeVariant("WARM")).toBe("warning");
    expect(scoreBandBadgeVariant("COLD")).toBe("info");
    expect(scoreBandColor("HOT")).toEqual({ solid: "var(--accent)", soft: "var(--accent-soft)" });
    expect(scoreBandColor("COLD").solid).toBe("var(--info)");
  });

  it("bandForValue uses the shared thresholds (Hot 70+, Warm 40-69)", () => {
    expect(bandForValue(70)).toBe("HOT");
    expect(bandForValue(69)).toBe("WARM");
    expect(bandForValue(40)).toBe("WARM");
    expect(bandForValue(39)).toBe("COLD");
  });

  it("gauge zones cover 0-100 without gaps, in band order", () => {
    expect(gaugeZones()).toEqual([
      { band: "COLD", from: 0, to: 40 },
      { band: "WARM", from: 40, to: 70 },
      { band: "HOT", from: 70, to: 100 },
    ]);
  });
});

describe("gauge geometry", () => {
  it("angle: 180 at 0, 90 at 50, 0 at 100, clamped outside 0-100", () => {
    expect(gaugeAngle(0)).toBe(180);
    expect(gaugeAngle(50)).toBe(90);
    expect(gaugeAngle(100)).toBe(0);
    expect(gaugeAngle(-20)).toBe(180);
    expect(gaugeAngle(150)).toBe(0);
    expect(clampScore(101)).toBe(100);
  });

  it("points on the semicircle", () => {
    expect(gaugePoint(100, 100, 80, 0)).toEqual({ x: 20, y: 100 });
    expect(gaugePoint(100, 100, 80, 50)).toEqual({ x: 100, y: 20 });
    expect(gaugePoint(100, 100, 80, 100)).toEqual({ x: 180, y: 100 });
  });

  it("arc path goes clockwise over the top, never the large way round", () => {
    expect(gaugeArcPath(100, 100, 80, 0, 100)).toBe("M 20 100 A 80 80 0 0 1 180 100");
    expect(gaugeArcPath(100, 100, 80, 0, 50)).toBe("M 20 100 A 80 80 0 0 1 100 20");
  });
});

describe("count-up", () => {
  it("eases out and lands exactly on the target", () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
    expect(countUpValue(0, 72, 0)).toBe(0);
    expect(countUpValue(0, 72, 1)).toBe(72);
    expect(countUpValue(40, 76, 1)).toBe(76);
    expect(countUpValue(80, 60, 1)).toBe(60);
    expect(countUpValue(0, 100, 0.5)).toBe(88);
  });
});

describe("text helpers", () => {
  it("aria labels", () => {
    expect(scoreAriaLabel(72, "HOT")).toBe("Lead score 72 out of 100, Hot");
    expect(scoreAriaLabel(null, null)).toBe("Lead not scored");
    expect(scoreAriaLabel(null, "WARM")).toBe("Lead not scored, priority set to Warm");
  });

  it("daysSince and scoredAgo", () => {
    expect(daysSince(null, NOW)).toBeNull();
    expect(daysSince(daysAgo(6), NOW)).toBe(6);
    expect(daysSince(daysAgo(-3), NOW)).toBe(0);
    expect(scoredAgo("2026-11-30T11:55:00Z", NOW)).toBe("Scored 5 minutes ago");
    expect(scoredAgo("2026-11-28T12:00:00Z", NOW)).toBe("Scored 2 days ago");
  });

  it("rulesOnlyExplanation", () => {
    expect(rulesOnlyExplanation(null)).toBeNull();
    expect(rulesOnlyExplanation("AI_DISABLED")).toBe("AI is turned off, so this score uses the rules only.");
    expect(rulesOnlyExplanation("SOMETHING_ELSE")).toBe("AI is unavailable right now. This score uses the rules only.");
  });

  it("toScoreSummary: effective band (override wins), top two reasons", () => {
    const reasons = [1, 2, 3].map((n) => ({ text: `R${n}`, impact: "positive" as const }));
    const summary = toScoreSummary({
      score: { value: 80, band: "HOT", rulePoints: 80, adjustment: null, reasons, method: "RULES_ONLY", model: null, scoredAt: NOW.toISOString() },
      priorityOverride: { band: "COLD", reason: "x", byId: null, byName: null, at: null },
    });
    expect(summary).toEqual({ value: 80, band: "COLD", scoreBand: "HOT", overridden: true, reasons: reasons.slice(0, 2) });
    expect(toScoreSummary({ score: null, priorityOverride: null })).toEqual({ value: null, band: null, scoreBand: null, overridden: false, reasons: [] });
  });
});

describe("headline", () => {
  it.each([
    [insightLead(null), "Not scored yet"],
    [insightLead("WARM", { nextActivity: overdue }), "Warm lead, follow-up overdue"],
    [insightLead("HOT", { nextActivity: overdue }), "Hot lead, follow-up overdue"],
    [insightLead("HOT"), "Hot lead, no next step planned"],
    [insightLead("HOT", { nextActivity: planned }), "Hot lead, next step planned"],
    [insightLead("WARM", { nextActivity: planned }), "Warm lead, on track"],
    [insightLead("WARM", { quietDays: 9, nextActivity: planned }), "Warm lead, quiet for 9 days"],
    [insightLead("COLD", { quietDays: 40 }), "Cold lead, low priority for now"],
    [insightLead("COLD", { status: "UNQUALIFIED" }), "Cold lead, marked Unqualified"],
  ])("%#: %s", (lead, expected) => {
    expect(scoreHeadline(lead, NOW)).toBe(expected);
  });

  it("uses the override's band when there is one", () => {
    expect(scoreHeadline(insightLead("COLD", { priorityOverride: { band: "HOT", reason: null, byId: null, byName: null, at: null } }), NOW)).toBe("Hot lead, no next step planned");
  });
});

describe("recommended next action", () => {
  it.each([
    [insightLead("HOT", { nextActivity: overdue }), "Hot, follow-up overdue. Call today.", "CALL"],
    [insightLead("HOT", { quietDays: 6, nextActivity: planned }), "Hot, no activity for 6 days. Call today.", "CALL"],
    [insightLead("HOT", { quietDays: null }), "Hot, no activity logged yet. Call today.", "CALL"],
    [insightLead("HOT", { quietDays: 1 }), "Hot, no next step planned. Schedule a call.", "TASK"],
    [insightLead("HOT", { quietDays: 1, nextActivity: planned }), "Hot and moving. Keep the next step on time.", "MESSAGE"],
    [insightLead("WARM", { nextActivity: overdue }), "Warm, follow-up overdue. Send a quick message.", "MESSAGE"],
    [insightLead("WARM", { quietDays: 8 }), "Warm, no activity for 8 days. Send a check-in.", "MESSAGE"],
    [insightLead("WARM", { quietDays: 2 }), "Warm, no next step planned. Create a follow-up task.", "TASK"],
    [insightLead("COLD", { quietDays: 45 }), "Cold, no activity for 45 days. A short check-in, or archive it.", "MESSAGE"],
    [insightLead("COLD", { quietDays: 3 }), "Cold for now. A light-touch follow-up task is enough.", "TASK"],
  ])("%#: %s", (lead, text, primary) => {
    expect(recommendedNextAction(lead, NOW)).toEqual({ text, primary });
  });

  it("nothing for unscored, converted or Unqualified leads; singular day", () => {
    expect(recommendedNextAction(insightLead(null), NOW)).toBeNull();
    expect(recommendedNextAction(insightLead("HOT", { status: "CONVERTED" }), NOW)).toBeNull();
    expect(recommendedNextAction(insightLead("COLD", { status: "UNQUALIFIED" }), NOW)).toBeNull();
    expect(recommendedNextAction(insightLead("WARM", { quietDays: 1, nextActivity: overdue }), NOW)?.text).toContain("overdue");
  });
});

describe("how this score was built", () => {
  it("segments add up to the final score", () => {
    expect(scoreBuildSegments(68, 8)).toEqual({ rules: 68, plus: 8, minus: 0 });
    expect(scoreBuildSegments(68, -10)).toEqual({ rules: 58, plus: 0, minus: 10 });
    expect(scoreBuildSegments(95, 15)).toEqual({ rules: 95, plus: 5, minus: 0 });
    expect(scoreBuildSegments(5, -15)).toEqual({ rules: 0, plus: 0, minus: 5 });
    expect(scoreBuildSegments(40, null)).toEqual({ rules: 40, plus: 0, minus: 0 });
  });
});

describe("distribution", () => {
  it("fractions and offsets in fixed order, empty parts dropped", () => {
    expect(distributionSegments({ HOT: 1, WARM: 0, COLD: 1, UNSCORED: 2 })).toEqual([
      { key: "HOT", count: 1, fraction: 0.25, offset: 0 },
      { key: "COLD", count: 1, fraction: 0.25, offset: 0.25 },
      { key: "UNSCORED", count: 2, fraction: 0.5, offset: 0.5 },
    ]);
    expect(distributionSegments({ HOT: 0, WARM: 0, COLD: 0, UNSCORED: 0 })).toEqual([]);
  });
});
