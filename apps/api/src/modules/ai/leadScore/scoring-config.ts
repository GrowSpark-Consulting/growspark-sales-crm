/**
 * The lead scoring weights live in packages/shared/src/lead-score-config.ts
 * (D121), so the web app's "How is this calculated?" panel reads the very same
 * numbers the API scores with. This file only re-exports them; there is still
 * exactly one place to tune the rules.
 */
export { LEAD_SCORE_CONFIG, LEAD_SCORE_SIGNALS, LEAD_SCORE_SIGNAL_LABELS, type LeadScoreSignal } from '@growspark/shared';
