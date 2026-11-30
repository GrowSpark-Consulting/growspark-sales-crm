import { vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { LeadResponse, LeadScore, LeadScoreDetails } from "@growspark/shared";

/** Shared fixtures for the lead-score UI tests (AI Day 2 and its UI upgrade). */

export function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export const ME_ID = "u1";
export const ALL_PERMISSIONS = ["leads:read", "leads:write", "ai:use", "activities:write", "reports:read"];

export const AI_SCORE: LeadScore = {
  value: 76,
  band: "HOT",
  rulePoints: 68,
  adjustment: 8,
  reasons: [
    { text: "Clear need: automating order tracking", impact: "positive" },
    { text: "No budget mentioned", impact: "negative" },
  ],
  method: "AI",
  model: "fake-model",
  scoredAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
};

export const DETAILS: LeadScoreDetails = {
  factors: [
    { signal: "contact", label: "Contact details", points: 15, max: 15 },
    { signal: "company", label: "Company details", points: 10, max: 15 },
    { signal: "enquiry", label: "Enquiry detail", points: 10, max: 20 },
    { signal: "source", label: "Source", points: 15, max: 15 },
    { signal: "engagement", label: "Engagement", points: 15, max: 25 },
    { signal: "status", label: "Status", points: 3, max: 10 },
  ],
  rulePointsNow: 68,
  lastActivityAt: new Date().toISOString(),
  boost: [],
};

export function leadFixture(overrides: Partial<LeadResponse> = {}): LeadResponse {
  return {
    id: "lead-1",
    firstName: "Asha",
    lastName: "Rao",
    email: "asha@example.com",
    phone: null,
    companyName: "Rao Foods",
    website: null,
    jobTitle: null,
    industry: null,
    sourceId: "src-1",
    sourceDetail: null,
    status: "NEW",
    priority: "MEDIUM",
    ownerId: null,
    requirement: null,
    estimatedBudget: null,
    purchaseTimeline: null,
    nextFollowUpAt: null,
    notes: null,
    capturedFields: null,
    convertedAt: null,
    archivedAt: null,
    createdAt: "2026-11-20T00:00:00Z",
    updatedAt: "2026-11-20T00:00:00Z",
    conversion: null,
    score: null,
    priorityOverride: null,
    effectivePriority: null,
    ...overrides,
  };
}

export const SUMMARY = {
  bands: { HOT: 2, WARM: 3, COLD: 1, UNSCORED: 4 },
  total: 10,
  quick: { NEEDS_ATTENTION: 1, GOING_COLD: 2, STALE_SCORE: 3 },
  unscoredToScore: 4,
};

export interface Stub {
  enabled?: boolean;
  leadScore?: boolean;
  permissions?: string[];
  scoreReply?: () => Promise<Response>;
  /** Replies to POST /ai/leads/score-batch, one per call (the last one repeats). */
  batchReplies?: Response[];
  leads?: LeadResponse[];
  /** GET /leads/lead-1: a function, so it can change after a PUT. */
  detail?: () => LeadResponse;
  summary?: unknown;
  /** Extra routes checked first: return a Response to answer, or undefined to fall through. */
  extra?: (url: string, method: string) => Response | undefined;
}

export type Call = { url: string; method: string; body: unknown };

/** Stubs `fetch` by URL and records every call. */
export function stubFetch(options: Stub = {}): Call[] {
  const { enabled = true, leadScore = true, permissions = ALL_PERMISSIONS, leads = [leadFixture()] } = options;
  const calls: Call[] = [];
  const batchReplies = [...(options.batchReplies ?? [])];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const extra = options.extra?.(url, method);
      if (extra) return Promise.resolve(extra);
      if (url.endsWith("/auth/me"))
        return Promise.resolve(
          jsonResponse(200, {
            data: { user: { id: ME_ID, email: "a@b.c", name: "Me", role: "STAFF" }, organization: { name: "Org", timezone: "Asia/Kolkata", currency: "INR" }, permissions },
          }),
        );
      if (url.endsWith("/ai/status")) return Promise.resolve(jsonResponse(200, { data: { enabled, features: { followUp: true, leadScore, assistant: false } } }));
      if (url.includes("/ai/leads/summary")) return Promise.resolve(jsonResponse(200, { data: options.summary ?? SUMMARY }));
      if (url.includes("/ai/leads/score-batch")) {
        const reply = batchReplies.length > 1 ? batchReplies.shift()! : batchReplies[0];
        return Promise.resolve(
          reply?.clone() ?? jsonResponse(200, { data: { scored: 2, rulesOnly: 1, skipped: 0, stoppedByLimit: false, remaining: 0, results: [] } }),
        );
      }
      if (url.includes("/score"))
        return options.scoreReply?.() ?? Promise.resolve(jsonResponse(200, { data: { leadId: "lead-1", score: AI_SCORE, effectivePriority: "HOT", aiError: null } }));
      if (url.includes("/priority-override")) return Promise.resolve(jsonResponse(200, { data: leadFixture() }));
      if (url.includes("/api/v1/leads?")) return Promise.resolve(jsonResponse(200, { data: leads, meta: { page: 1, pageSize: 25, total: leads.length } }));
      if (url.endsWith("/api/v1/leads/lead-1") && options.detail) return Promise.resolve(jsonResponse(200, { data: options.detail() }));
      return Promise.resolve(jsonResponse(200, { data: [] }));
    }),
  );
  return calls;
}

export function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}
