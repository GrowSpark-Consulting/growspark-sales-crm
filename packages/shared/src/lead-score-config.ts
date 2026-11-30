/**
 * Lead scoring rules: every weight and threshold in ONE place, so they can be
 * tuned without touching the logic (AI Integration plan, Day 2; D116).
 *
 * Final score = rules score (0-100) + AI adjustment (-15..+15), clamped to 0-100.
 * The rules score is computed in the API's own code
 * (apps/api/src/modules/ai/leadScore/rules.ts) and is deterministic.
 *
 * Lives in packages/shared (D121) so the web app's "How is this calculated?"
 * panel shows exactly these numbers; the API re-exports it from
 * apps/api/src/modules/ai/leadScore/scoring-config.ts.
 *
 * Change a number here, run the rules unit tests
 * (apps/api/tests/ai/lead-score-rules.test.ts), and adjust any expectation that
 * changed on purpose. The six group maximums below must add up to 100 (a test
 * checks it).
 */

/** The six scoring rules, in display order. */
export const LEAD_SCORE_SIGNALS = ['contact', 'company', 'enquiry', 'source', 'engagement', 'status'] as const;
export type LeadScoreSignal = (typeof LEAD_SCORE_SIGNALS)[number];

export const LEAD_SCORE_SIGNAL_LABELS: Record<LeadScoreSignal, string> = {
  contact: 'Contact details',
  company: 'Company details',
  enquiry: 'Enquiry detail',
  source: 'Source',
  engagement: 'Engagement',
  status: 'Status',
};

export const LEAD_SCORE_CONFIG = {
  contact: {
    max: 15,
    email: 5,
    phone: 5,
    jobTitle: 5,
  },
  company: {
    max: 15,
    companyName: 5,
    websiteOrIndustry: 5,
    /**
     * The plan scores "company size" here, but leads have no company-size
     * field. A budget or purchase timeline on the lead takes its 5 points
     * instead (D116): it is the nearest business signal the lead record has.
     */
    budgetOrTimeline: 5,
  },
  enquiry: {
    max: 20,
    /** Characters of the original submission plus the lead's notes, trimmed. */
    longMinChars: 200,
    longPoints: 20,
    mediumMinChars: 50,
    mediumPoints: 10,
  },
  source: {
    max: 15,
    /** Matched case-insensitively against the lead source's name. "Import" is the CSV import source. */
    byName: {
      website: 15,
      referral: 15,
      manual: 10,
      import: 5,
    } as Record<string, number>,
    otherPoints: 5,
  },
  engagement: {
    max: 25,
    /** Most recent activity (created or completed) on the lead. */
    last7DaysPoints: 15,
    last30DaysPoints: 8,
    /** Any CALL or MEETING marked done. */
    completedCallOrMeetingPoints: 10,
  },
  status: {
    max: 10,
    byStatus: {
      QUALIFIED: 10,
      CONTACTED: 5,
      NEW: 3,
      UNQUALIFIED: 0,
      // Converted leads are never scored (the API refuses); listed for completeness.
      CONVERTED: 0,
    },
  },
  /** Bands from the final score. A lead with status Unqualified is always Cold. */
  bands: {
    hotMin: 70,
    warmMin: 40,
  },
  /** An Unqualified lead's score is capped here, so the number agrees with its Cold band (D116). */
  unqualifiedScoreCap: 39,
  ai: {
    adjustmentMax: 15,
    /** D130: 0 so a rescore of unchanged details gives the same answer (was 0.2). */
    temperature: 0,
    maxOutputTokens: 512,
    /** Customer-written text sent to the model is clipped to these lengths. */
    enquiryMaxChars: 2000,
    activityNoteMaxChars: 300,
    activityNotesCount: 5,
  },
} as const;
