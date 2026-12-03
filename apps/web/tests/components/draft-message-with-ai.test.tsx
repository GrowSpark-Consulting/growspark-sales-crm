import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AI_ASSISTANT_NAME } from "@growspark/shared";
import { ApiError } from "@/lib/api-client";
import { DraftMessageWithAi } from "@/components/ai/draft-message-with-ai";
import { AiErrorMessage, aiErrorText } from "@/components/ai/ai-error-message";
import { AiUsageCard } from "@/components/ai/ai-usage-card";
import { DRAFT_COPY, LANGUAGE_STORAGE_KEY } from "@/lib/draft-presentation";
import {
  MAIL_PROVIDER_STORAGE_KEY,
  buildGmailHref,
  buildMailHref,
  buildMailtoHref,
  buildOutlookHref,
  buildWhatsAppHref,
  isTouchDevice,
  mailLinkTargetProps,
  readMailProvider,
  writeMailProvider,
} from "@/lib/draft-links";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** D114, D115, D168-D175: the "Draft with <name>" panel. */

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const ALL_PERMISSIONS = ["leads:read", "deals:read", "activities:write", "ai:use"];

const CONTEXT = {
  record: { type: "lead", name: "Meera Iyer", companyName: "Iyer Textiles", contactName: null },
  items: [
    { key: "enquiry", label: "Original enquiry", value: "Included, without contact details" },
    { key: "latestActivity", label: "Latest activity", value: "Call on 28 Nov 2026: Discovery call" },
    { key: "lastContact", label: "Last contact", value: "28 Nov 2026 (call)" },
    { key: "leadScore", label: "Lead score", value: "72/100, Hot" },
  ],
};

const NEXT = { date: "2026-12-04", dueAt: "2026-12-04T04:30:00.000Z", workingDays: 2, basis: "HOT_LEAD" };

const draftData = (extra: object = {}) => ({
  channel: "EMAIL",
  mode: "NEW",
  language: "ENGLISH",
  subject: "Re: your enquiry",
  subjectVariants: ["Re: your enquiry", "Your order tracking question", "Next steps for Iyer Textiles"],
  body: "Hello Meera,\n\nThanks for reaching out.",
  to: "meera@example.com",
  toPhone: "919876543210",
  understood: null,
  contextUsed: ["Original submission", "Last 2 activities"],
  contextItems: CONTEXT.items,
  nextFollowUp: NEXT,
  model: "fake",
  ...extra,
});

interface Stub {
  enabled?: boolean;
  followUp?: boolean;
  permissions?: string[];
  followUpReplies?: Response[];
  activityReply?: Response;
  recipient?: { hasEmail: boolean; hasPhone: boolean };
  context?: unknown;
  templates?: unknown[];
}

/** Stubs `fetch` by URL and records every call as { url, method, body }. */
function stubFetch(options: Stub = {}) {
  const {
    enabled = true,
    followUp = true,
    permissions = ALL_PERMISSIONS,
    followUpReplies = [jsonResponse(200, { data: draftData() })],
    activityReply = jsonResponse(201, { data: { id: "act-1" } }),
    recipient = { hasEmail: true, hasPhone: true },
    context = CONTEXT,
    templates = [],
  } = options;
  const calls: { url: string; method: string; body: unknown }[] = [];
  const replies = [...followUpReplies];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith("/auth/me")) return Promise.resolve(jsonResponse(200, { data: { user: { id: "u1", email: "a@b.c", name: "A", role: "STAFF" }, organization: { name: "Org", timezone: "Asia/Kolkata", currency: "INR" }, permissions } }));
      if (url.endsWith("/ai/status")) return Promise.resolve(jsonResponse(200, { data: { enabled, features: { followUp, leadScore: false, assistant: false } } }));
      if (url.includes("/ai/recipient")) return Promise.resolve(jsonResponse(200, { data: recipient }));
      if (url.includes("/ai/follow-up/context")) return Promise.resolve(jsonResponse(200, { data: context }));
      if (url.endsWith("/ai/follow-up")) return Promise.resolve(replies.length > 1 ? replies.shift()! : replies[0]!.clone());
      if (url.endsWith("/ai/templates") && method === "GET") return Promise.resolve(jsonResponse(200, { data: templates }));
      if (url.endsWith("/ai/templates") && method === "POST") return Promise.resolve(jsonResponse(201, { data: { id: "t-new" } }));
      if (url.includes("/ai/templates/") && method === "DELETE") return Promise.resolve(new Response(null, { status: 204 }));
      if (url.includes("/ai/templates/")) return Promise.resolve(jsonResponse(200, { data: {} }));
      if (url.endsWith("/activities")) return Promise.resolve(activityReply.clone());
      return Promise.resolve(jsonResponse(200, { data: [] }));
    }),
  );
  return calls;
}

function renderPanel(recordType: "lead" | "deal" = "lead") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <DraftMessageWithAi recordType={recordType} recordId="rec-1" />
    </QueryClientProvider>,
  );
}

const TITLE = new RegExp(DRAFT_COPY.title);

async function openPanel() {
  fireEvent.click(await screen.findByRole("button", { name: TITLE }));
  await screen.findByRole("dialog", { name: TITLE });
}

async function generate() {
  fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
  return screen.findByLabelText("Subject");
}

/** Waits until no draft is loading any more. */
async function settled() {
  await waitFor(() => expect(screen.queryByTestId("draft-working")).toBeNull());
}

const followUpCalls = (calls: ReturnType<typeof stubFetch>) => calls.filter((c) => c.url.endsWith("/ai/follow-up"));
const radio = (name: string) => screen.getByRole("radio", { name }) as HTMLButtonElement;
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;

function setReducedMotion(reduce: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: reduce && query.includes("prefers-reduced-motion"), media: query, addEventListener: () => {}, removeEventListener: () => {} }),
  });
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("DraftMessageWithAi: visibility", () => {
  it("shows the button, with the mascot and the AI badge, when AI is on and the user has ai:use", async () => {
    stubFetch();
    renderPanel();
    const button = await screen.findByRole("button", { name: TITLE });
    expect(button.textContent).toContain(`Draft with ${AI_ASSISTANT_NAME}`);
    expect(within(button).getByText("AI")).toBeTruthy();
  });

  it.each([
    ["AI is switched off", { enabled: false }],
    ["the follow-up feature has not shipped", { followUp: false }],
    ["the user lacks ai:use", { permissions: ["leads:read", "deals:read"] }],
  ])("hidden when %s", async (_label, stub: Stub) => {
    const calls = stubFetch(stub);
    renderPanel();
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/ai/status"))).toBe(true));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/auth/me"))).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("button", { name: TITLE })).toBeNull();
  });

  it("hidden (and nothing breaks) when the status call fails", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(500, { error: { code: "INTERNAL", message: "boom" } }))));
    renderPanel();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("button", { name: TITLE })).toBeNull();
  });
});

describe("B8 layout: header, mode, settings row, context strip, empty state", () => {
  it("one header: the mascot, the title, a subtitle naming the lead and company, Templates and Close", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    const dialog = screen.getByRole("dialog", { name: TITLE });
    expect(within(dialog).getByTestId("draft-header-mark")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("draft-subtitle").textContent).toBe("Meera Iyer · Iyer Textiles"));
    expect(within(dialog).getByRole("button", { name: "Templates" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("a deal's subtitle names the deal and its contact", async () => {
    stubFetch({ context: { record: { type: "deal", name: "Rao Foods automation", companyName: "Rao Foods", contactName: "Asha Rao" }, items: [] } });
    renderPanel("deal");
    await openPanel();
    await waitFor(() => expect(screen.getByTestId("draft-subtitle").textContent).toBe("Rao Foods automation · Asha Rao"));
  });

  it("a segmented control for the mode; a compact settings row: channel, purpose, tone and language", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    const mode = screen.getByRole("radiogroup", { name: DRAFT_COPY.modeLabel });
    expect(within(mode).getAllByRole("radio").map((option) => option.textContent)).toEqual(["New follow-up", "Reply to customer"]);
    expect(radio("New follow-up").getAttribute("aria-checked")).toBe("true");
    const settings = screen.getByTestId("draft-settings");
    expect(within(settings).getByRole("radiogroup", { name: "Channel" })).toBeTruthy();
    expect(select("Purpose").value).toBe("FIRST_REPLY");
    expect([...select("Purpose").options].map((option) => option.value)).toEqual(["FIRST_REPLY", "FOLLOW_UP", "MEETING_FOLLOW_UP"]);
    expect(select("Tone").value).toBe("PROFESSIONAL");
    expect(select("Language").value).toBe("ENGLISH");
    expect([...select("Language").options].map((option) => option.value)).toEqual(["ENGLISH", "TAMIL", "HINDI"]);
  });

  it("arrow keys move the mode", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    fireEvent.keyDown(radio("New follow-up"), { key: "ArrowRight" });
    expect(radio("Reply to customer").getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radio("Reply to customer"));
  });

  it("'Context used' is collapsed by default, lists the facts in plain words, and never shows contact details", async () => {
    stubFetch({
      context: { ...CONTEXT, items: [...CONTEXT.items, { key: "quotation", label: "Odd value", value: "mail meera@example.com or 98450 12345" }] },
    });
    renderPanel();
    await openPanel();
    const strip = screen.getByTestId("draft-context");
    expect(within(strip).queryByText("Latest activity")).toBeNull();
    fireEvent.click(within(strip).getByRole("button", { name: /Context used/ }));
    expect(await within(strip).findByText("Call on 28 Nov 2026: Discovery call")).toBeTruthy();
    expect(within(strip).getByText("72/100, Hot")).toBeTruthy();
    expect(strip.textContent).toContain("[email]");
    expect(strip.textContent).not.toMatch(/@|98450/);
    expect(within(strip).getByText(DRAFT_COPY.contextNote)).toBeTruthy();
  });

  it("empty state: one helpful line and one primary Generate draft button, focused on open", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    const empty = screen.getByTestId("draft-empty");
    expect(within(empty).getByText(DRAFT_COPY.emptyNew)).toBeTruthy();
    const button = within(empty).getByRole("button", { name: "Generate draft" });
    expect(button.getAttribute("data-variant")).toBe("default");
    expect(document.activeElement).toBe(button);
    expect(screen.queryByLabelText("Subject")).toBeNull();
  });
});

describe("generating a draft", () => {
  it("sends the settings (lead defaults: FIRST_REPLY, PROFESSIONAL, ENGLISH, NEW) and shows the editable subject and body", async () => {
    const calls = stubFetch();
    renderPanel("lead");
    await openPanel();
    const subject = (await generate()) as HTMLInputElement;
    expect(followUpCalls(calls)[0]).toMatchObject({
      method: "POST",
      body: { recordType: "lead", recordId: "rec-1", channel: "EMAIL", mode: "NEW", purpose: "FIRST_REPLY", tone: "PROFESSIONAL", language: "ENGLISH" },
    });
    expect(subject.value).toBe("Re: your enquiry");
    const body = screen.getByLabelText("Body") as HTMLTextAreaElement;
    expect(body.value).toContain("Thanks for reaching out.");
    fireEvent.change(body, { target: { value: "My own words" } });
    expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toBe("My own words");
    expect(body.className).toContain("gs-draft-card");
    expect(screen.getByText("AI-generated, please review")).toBeTruthy();
  });

  it("a deal defaults to FOLLOW_UP; tone, purpose and the optional instruction are sent", async () => {
    const calls = stubFetch();
    renderPanel("deal");
    await openPanel();
    expect([...select("Purpose").options].map((option) => option.value)).toContain("PROPOSAL_FOLLOW_UP");
    fireEvent.change(select("Tone"), { target: { value: "FRIENDLY" } });
    fireEvent.change(select("Purpose"), { target: { value: "PROPOSAL_FOLLOW_UP" } });
    fireEvent.change(screen.getByLabelText(DRAFT_COPY.instructionLabel), { target: { value: "mention we can start next month" } });
    expect(screen.getByText("31/300")).toBeTruthy();
    await generate();
    expect(followUpCalls(calls)[0]?.body).toEqual({
      recordType: "deal",
      recordId: "rec-1",
      channel: "EMAIL",
      mode: "NEW",
      purpose: "PROPOSAL_FOLLOW_UP",
      tone: "FRIENDLY",
      language: "ENGLISH",
      instructions: "mention we can start next month",
    });
    expect(screen.getByTestId("draft-instruction-used").textContent).toContain("mention we can start next month");
  });

  it("caps the instruction box at 300 characters", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    expect(screen.getByLabelText(DRAFT_COPY.instructionLabel).getAttribute("maxlength")).toBe("300");
  });

  it("loading: skeleton lines, the mascot thinking, 'is working on it' with the dots; then the draft fades in", async () => {
    let release: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    stubFetch({ followUpReplies: [jsonResponse(200, { data: draftData() })] });
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url, init) => (String(url).endsWith("/ai/follow-up") ? pending : original(url, init)));
    renderPanel();
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));

    expect(await screen.findByTestId("draft-skeleton")).toBeTruthy();
    expect(screen.getAllByTestId("assistant-shimmer").length).toBeGreaterThan(0);
    const working = screen.getByTestId("draft-working");
    expect(working.getAttribute("role")).toBe("status");
    expect(working.textContent).toContain(`${AI_ASSISTANT_NAME} is working on it`);
    expect(within(working).getByTestId("aira-working-dots")).toBeTruthy();
    expect(screen.getByTestId("draft-thinking-mark").getAttribute("data-state")).toBe("thinking");
    expect(screen.getByTestId("draft-header-mark").getAttribute("data-state")).toBe("thinking");
    expect(screen.queryByRole("button", { name: "Generate draft" })).toBeNull();

    await act(async () => release(jsonResponse(200, { data: draftData({ subject: "Done" }) })));
    expect(((await screen.findByLabelText("Subject")) as HTMLInputElement).value).toBe("Done");
    expect(screen.getByTestId("draft-result").className).toContain("gs-draft-in");
    expect(screen.getByText(`${DRAFT_COPY.draftReady}.`)).toBeTruthy();
  });

  it("Regenerate keeps the old draft visible but dimmed until the new one arrives", async () => {
    let release: (r: Response) => void = () => undefined;
    const calls = stubFetch({ followUpReplies: [jsonResponse(200, { data: draftData({ subject: "First" }) })] });
    renderPanel();
    await openPanel();
    await generate();
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url, init) =>
      String(url).endsWith("/ai/follow-up")
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : original(url, init),
    );
    fireEvent.click(screen.getByRole("button", { name: /Regenerate/ }));
    const result = await screen.findByTestId("draft-result");
    await waitFor(() => expect(result.getAttribute("aria-busy")).toBe("true"));
    expect(result.className).toContain("opacity-50");
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("First");
    expect(screen.queryByTestId("draft-skeleton")).toBeNull();
    await act(async () => release(jsonResponse(200, { data: draftData({ subject: "Second" }) })));
    await waitFor(() => expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Second"));
    expect(screen.getByTestId("draft-result").getAttribute("aria-busy")).toBe("false");
    expect(followUpCalls(calls).length).toBeGreaterThanOrEqual(1);
  });

  it("errors use the same friendly cards as the assistant panel, with Retry", async () => {
    const calls = stubFetch({
      followUpReplies: [
        jsonResponse(504, { error: { code: "AI_TIMEOUT", message: "server text that should not be shown", requestId: "r1" } }),
        jsonResponse(200, { data: draftData({ subject: "Recovered" }) }),
      ],
    });
    renderPanel();
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("AI took too long. Please try again.");
    expect(screen.getByRole("dialog", { name: TITLE })).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(((await screen.findByLabelText("Subject")) as HTMLInputElement).value).toBe("Recovered");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(followUpCalls(calls)).toHaveLength(2);
  });

  it.each([
    ["AI_RATE_LIMITED", 429, "You've reached the AI limit for now. Try again later.", true],
    ["AI_ORG_BUSY", 429, "AI is busy. Try again in a minute.", true],
    ["AI_DISABLED", 503, "AI features are turned off.", false],
  ])("%s: the matching card", async (code, status, text, retry) => {
    stubFetch({ followUpReplies: [jsonResponse(status, { error: { code, message: "x" } })] });
    renderPanel();
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(text);
    expect(within(alert).queryByRole("button", { name: "Retry" }) !== null).toBe(retry);
  });

  it("an error on Regenerate keeps the earlier draft on screen", async () => {
    stubFetch({
      followUpReplies: [jsonResponse(200, { data: draftData({ subject: "Keep me" }) }), jsonResponse(429, { error: { code: "AI_PROVIDER_BUSY", message: "x" } })],
    });
    renderPanel();
    await openPanel();
    await generate();
    fireEvent.click(screen.getByRole("button", { name: /Regenerate/ }));
    expect(await screen.findByText("AI is busy. Try again in a minute.")).toBeTruthy();
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Keep me");
  });
});

describe("keyboard and focus", () => {
  it("Ctrl+Enter generates; Cmd+Enter too", async () => {
    const calls = stubFetch();
    renderPanel();
    await openPanel();
    fireEvent.keyDown(screen.getByRole("dialog", { name: TITLE }), { key: "Enter", ctrlKey: true });
    await screen.findByLabelText("Subject");
    expect(followUpCalls(calls)).toHaveLength(1);
    fireEvent.keyDown(screen.getByLabelText("Body"), { key: "Enter", metaKey: true });
    await waitFor(() => expect(followUpCalls(calls)).toHaveLength(2));
  });

  it("plain Enter in the body does not generate", async () => {
    const calls = stubFetch();
    renderPanel();
    await openPanel();
    await generate();
    fireEvent.keyDown(screen.getByLabelText("Body"), { key: "Enter" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(followUpCalls(calls)).toHaveLength(1);
  });

  it("Esc closes the panel", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    fireEvent.keyDown(screen.getByRole("dialog", { name: TITLE }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: TITLE })).toBeNull());
  });

  it("every field has a label for screen readers", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    await generate();
    for (const label of ["Purpose", "Tone", "Language", "Subject", "Body", DRAFT_COPY.customEditLabel]) expect(screen.getByLabelText(label)).toBeTruthy();
  });
});

describe("B5 subject variants", () => {
  it("three suggestions as chips; the chosen one fills the subject field", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    await generate();
    const chips = within(screen.getByRole("list", { name: DRAFT_COPY.subjectVariants })).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual(["Re: your enquiry", "Your order tracking question", "Next steps for Iyer Textiles"]);
    expect(chips[0]!.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(chips[2]!);
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Next steps for Iyer Textiles");
    expect(chips[2]!.getAttribute("aria-pressed")).toBe("true");
    expect(chips[0]!.getAttribute("aria-pressed")).toBe("false");
  });

  it("no chips with a single subject", async () => {
    stubFetch({ followUpReplies: [jsonResponse(200, { data: draftData({ subjectVariants: ["Only one"] , subject: "Only one" }) })] });
    renderPanel();
    await openPanel();
    await generate();
    expect(screen.queryByRole("list", { name: DRAFT_COPY.subjectVariants })).toBeNull();
  });
});

describe("B1 quick edits", () => {
  it.each([
    ["Shorter", "SHORTER"],
    ["More formal", "MORE_FORMAL"],
    ["Friendlier", "FRIENDLIER"],
    ["Add urgency", "ADD_URGENCY"],
  ])("%s re-runs on the draft on screen, edits included", async (label, edit) => {
    const calls = stubFetch({ followUpReplies: [jsonResponse(200, { data: draftData() }), jsonResponse(200, { data: draftData({ body: "Revised" }) })] });
    renderPanel();
    await openPanel();
    await generate();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Edited subject" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Edited body" } });
    fireEvent.click(within(screen.getByTestId("quick-edits")).getByRole("button", { name: label }));
    await waitFor(() => expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toBe("Revised"));
    expect(followUpCalls(calls)[1]?.body).toMatchObject({ revision: { subject: "Edited subject", body: "Edited body", edit } });
  });

  it("'Change it to…' sends the user's words and clears the box", async () => {
    const calls = stubFetch({ followUpReplies: [jsonResponse(200, { data: draftData() }), jsonResponse(200, { data: draftData({ body: "With trial" }) })] });
    renderPanel();
    await openPanel();
    await generate();
    const box = screen.getByLabelText(DRAFT_COPY.customEditLabel) as HTMLInputElement;
    const apply = screen.getByRole("button", { name: DRAFT_COPY.customEditApply }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "mention the free trial" } });
    fireEvent.submit(box.form!);
    await waitFor(() => expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toBe("With trial"));
    expect(followUpCalls(calls)[1]?.body).toMatchObject({ revision: { edit: "CUSTOM", instruction: "mention the free trial" } });
    expect((screen.getByLabelText(DRAFT_COPY.customEditLabel) as HTMLInputElement).value).toBe("");
  });
});

describe("B2 language", () => {
  it("English by default; the chosen language is sent and remembered", async () => {
    const calls = stubFetch();
    const first = renderPanel();
    await openPanel();
    expect(select("Language").value).toBe("ENGLISH");
    fireEvent.change(select("Language"), { target: { value: "TAMIL" } });
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("TAMIL");
    await generate();
    expect(followUpCalls(calls)[0]?.body).toMatchObject({ language: "TAMIL" });
    first.unmount();

    renderPanel();
    await openPanel();
    expect(select("Language").value).toBe("TAMIL");
  });

  it("an unknown remembered value is English; blocked storage is fine", async () => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, "TELUGU");
    stubFetch();
    const first = renderPanel();
    await openPanel();
    expect(select("Language").value).toBe("ENGLISH");
    first.unmount();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    renderPanel();
    await openPanel();
    fireEvent.change(select("Language"), { target: { value: "HINDI" } });
    expect(select("Language").value).toBe("HINDI");
  });
});

describe("B4 reply to customer", () => {
  const MESSAGE = "Hi, Meera from Iyer Textiles. Can you do 10% off? Call +91 98450 12345 or mail meera.personal@gmail.example";

  async function replyMode() {
    fireEvent.click(radio("Reply to customer"));
    return screen.getByLabelText(DRAFT_COPY.pasteLabel) as HTMLTextAreaElement;
  }

  it("the mode switch shows a roomy tinted paste box with a count, a Clear button and the placeholder; no purpose", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    const box = await replyMode();
    expect(box.getAttribute("placeholder")).toBe("Paste the customer's message here");
    expect(box.className).toContain("gs-paste-box");
    expect(screen.queryByLabelText("Purpose")).toBeNull();
    expect(screen.getByTestId("paste-count").textContent).toBe("0/4,000");
    expect((screen.getByRole("button", { name: "Generate draft" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: "Hello there" } });
    expect(screen.getByTestId("paste-count").textContent).toBe("11/4,000");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(box.value).toBe("");
    fireEvent.click(radio("New follow-up"));
    expect(screen.queryByLabelText(DRAFT_COPY.pasteLabel)).toBeNull();
  });

  it("strips the email address and phone number before the call, keeps the names, and says so first", async () => {
    const calls = stubFetch();
    renderPanel();
    await openPanel();
    fireEvent.change(await replyMode(), { target: { value: MESSAGE } });
    expect(screen.getByTestId("paste-note").textContent).toBe(`1 email address and 1 phone number will be removed before ${AI_ASSISTANT_NAME} reads it.`);
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
    await settled();
    const body = followUpCalls(calls)[0]!.body as { mode: string; customerMessage: string };
    expect(body.mode).toBe("REPLY");
    expect(body.customerMessage).toBe("Hi, Meera from Iyer Textiles. Can you do 10% off? Call [phone] or mail [email]");
    expect(JSON.stringify(calls.map((call) => call.body))).not.toMatch(/98450|gmail\.example/);
    expect(body).not.toHaveProperty("instructions");
  });

  it("the understood strip and tone chip come from the response; the message and reply show as two bubbles", async () => {
    stubFetch({
      followUpReplies: [jsonResponse(200, { data: draftData({ mode: "REPLY", understood: { intent: "asking for a discount", tone: "CONCERNED" } }) })],
    });
    renderPanel();
    await openPanel();
    fireEvent.change(await replyMode(), { target: { value: MESSAGE } });
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
    const strip = await screen.findByTestId("draft-understood");
    expect(strip.textContent).toContain(`${AI_ASSISTANT_NAME} understood`);
    expect(strip.textContent).toContain("asking for a discount");
    const chip = within(strip).getByTestId("draft-tone-chip");
    expect(chip.textContent).toBe("Concerned");
    expect(chip.getAttribute("data-tone")).toBe("CONCERNED");

    const customer = screen.getByTestId("customer-bubble");
    expect(customer.textContent).toContain("Call [phone] or mail [email]");
    expect(customer.className).toContain("justify-start");
    const reply = screen.getByTestId("reply-bubble");
    expect(reply.className).toContain("justify-end");
    expect(within(reply).getByLabelText("Body")).toBeTruthy();
    expect(within(reply).getByTestId("reply-author-mark").getAttribute("data-state")).toBe("idle");
    expect(screen.queryByLabelText(DRAFT_COPY.pasteLabel)).toBeNull();

    // After the draft: quick edits, the language selector, Copy and Log as activity are all there.
    expect(screen.getByTestId("quick-edits")).toBeTruthy();
    expect(select("Language")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Log as activity/ })).toBeTruthy();

    fireEvent.click(within(customer).getByRole("button", { name: DRAFT_COPY.editMessage }));
    expect((screen.getByLabelText(DRAFT_COPY.pasteLabel) as HTMLTextAreaElement).value).toBe(MESSAGE);
  });

  it("while it loads: the customer bubble, a skeleton reply bubble with the mascot thinking", async () => {
    stubFetch();
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url, init) => (String(url).endsWith("/ai/follow-up") ? new Promise<Response>(() => {}) : original(url, init)));
    renderPanel();
    await openPanel();
    fireEvent.change(await replyMode(), { target: { value: "Can we move the demo?" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
    const reply = await screen.findByTestId("reply-bubble");
    expect(within(reply).getByTestId("draft-skeleton")).toBeTruthy();
    expect(within(reply).getByTestId("reply-author-mark").getAttribute("data-state")).toBe("thinking");
    expect(screen.getByTestId("customer-bubble").textContent).toContain("Can we move the demo?");
  });

  it("no understood line in the response: no strip", async () => {
    stubFetch({ followUpReplies: [jsonResponse(200, { data: draftData({ mode: "REPLY", understood: null }) })] });
    renderPanel();
    await openPanel();
    fireEvent.change(await replyMode(), { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
    await screen.findByTestId("reply-bubble");
    await settled();
    expect(screen.queryByTestId("draft-understood")).toBeNull();
  });
});

describe("Copy, Log as activity (B6), next follow-up (B7)", () => {
  it("Copy puts the EDITED subject and body on the clipboard and says Copied", async () => {
    stubFetch();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderPanel();
    await openPanel();
    await generate();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "My edited subject" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "My edited body" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Subject: My edited subject\n\nMy edited body"));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    // ...then nudges to log it.
    expect(screen.getByTestId("sent-hint").textContent).toBe(DRAFT_COPY.sentItHint);
    expect(screen.getByRole("button", { name: /Log as activity/ }).getAttribute("data-variant")).toBe("default");
  });

  it("Log as activity asks first: nothing is created until the user confirms the title", async () => {
    const calls = stubFetch();
    renderPanel("deal");
    await openPanel();
    await generate();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Quote follow-up" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Edited body text" } });
    fireEvent.click(screen.getByRole("button", { name: /Log as activity/ }));
    const confirm = screen.getByTestId("log-confirm");
    expect((within(confirm).getByLabelText(DRAFT_COPY.logTitleLabel) as HTMLInputElement).value).toBe("Email sent: Quote follow-up");
    expect(calls.some((c) => c.url.endsWith("/activities"))).toBe(false);

    fireEvent.click(within(confirm).getByRole("button", { name: DRAFT_COPY.logConfirm }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(DRAFT_COPY.loggedToast));
    expect(calls.find((c) => c.url.endsWith("/activities"))).toMatchObject({
      method: "POST",
      body: { type: "NOTE", subject: "Email sent: Quote follow-up", description: "Edited body text", dealId: "rec-1" },
    });
    expect((screen.getByRole("button", { name: /Logged/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "changed" } });
    expect((screen.getByRole("button", { name: /Log as activity/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Cancel logs nothing; a lead's note links to the lead; WhatsApp gets its own title", async () => {
    const calls = stubFetch({ followUpReplies: [jsonResponse(200, { data: draftData({ channel: "WHATSAPP", subject: null, subjectVariants: [] }) })] });
    renderPanel("lead");
    await openPanel();
    fireEvent.click(radio("WhatsApp"));
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
    await screen.findByLabelText("Message");
    fireEvent.click(screen.getByRole("button", { name: /Log as activity/ }));
    fireEvent.click(within(screen.getByTestId("log-confirm")).getByRole("button", { name: DRAFT_COPY.cancel }));
    expect(screen.queryByTestId("log-confirm")).toBeNull();
    expect(calls.some((c) => c.url.endsWith("/activities"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /Log as activity/ }));
    expect((screen.getByLabelText(DRAFT_COPY.logTitleLabel) as HTMLInputElement).value).toBe("WhatsApp message sent");
    fireEvent.click(screen.getByRole("button", { name: DRAFT_COPY.logConfirm }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/activities"))).toBe(true));
    expect(calls.find((c) => c.url.endsWith("/activities"))?.body).toMatchObject({ leadId: "rec-1", subject: "WhatsApp message sent" });
  });

  it("a failed log shows an error and keeps the draft; no activities:write disables it", async () => {
    stubFetch({ activityReply: jsonResponse(403, { error: { code: "FORBIDDEN", message: "You do not have permission to perform this action." } }) });
    const first = renderPanel();
    await openPanel();
    await generate();
    fireEvent.click(screen.getByRole("button", { name: /Log as activity/ }));
    fireEvent.click(screen.getByRole("button", { name: DRAFT_COPY.logConfirm }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("You do not have permission to perform this action."));
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Re: your enquiry");
    first.unmount();

    stubFetch({ permissions: ["leads:read", "ai:use"] });
    renderPanel();
    await openPanel();
    await generate();
    expect((screen.getByRole("button", { name: /Log as activity/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(screen.getByTestId("next-follow-up")).getByRole("button", { name: DRAFT_COPY.createTask }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("the next follow-up is a quiet suggestion; a task is created only when the user confirms", async () => {
    const calls = stubFetch();
    renderPanel();
    await openPanel();
    await generate();
    const row = screen.getByTestId("next-follow-up");
    expect(row.textContent).toContain("Next follow-up: Fri, 4 Dec");
    expect(row.textContent).toContain("in 2 working days, a little sooner because this lead is hot");
    expect(calls.some((c) => c.url.endsWith("/activities"))).toBe(false);
    fireEvent.click(within(row).getByRole("button", { name: DRAFT_COPY.createTask }));
    await waitFor(() => expect(row.textContent).toContain("Task added for Fri, 4 Dec"));
    expect(calls.find((c) => c.url.endsWith("/activities"))?.body).toEqual({
      type: "TASK",
      subject: "Follow up with Meera Iyer",
      dueAt: "2026-12-04T04:30:00.000Z",
      leadId: "rec-1",
    });
  });
});

describe("B5 saved templates", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  const TEMPLATE = {
    id: "t-1",
    name: "Discount reply",
    subject: "About the discount",
    body: "Hi [name], about the discount...",
    language: "ENGLISH",
    purpose: "REPLY",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  it("the Templates popover lists them; one click applies one into the editor", async () => {
    stubFetch({ templates: [TEMPLATE] });
    renderPanel();
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    const popover = await screen.findByTestId("templates-popover");
    fireEvent.click(await within(popover).findByRole("button", { name: "Use template Discount reply" }));
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("About the discount");
    expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toBe("Hi [name], about the discount...");
    expect(screen.queryByTestId("templates-popover")).toBeNull();
  });

  it("applied in reply mode before any message is pasted: the paste box stays, no empty customer bubble", async () => {
    stubFetch({ templates: [TEMPLATE] });
    renderPanel();
    await openPanel();
    fireEvent.click(radio("Reply to customer"));
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    fireEvent.click(await within(await screen.findByTestId("templates-popover")).findByRole("button", { name: "Use template Discount reply" }));
    expect(within(screen.getByTestId("reply-bubble")).getByLabelText("Body")).toBeTruthy();
    expect(screen.queryByTestId("customer-bubble")).toBeNull();
    expect(screen.getByLabelText(DRAFT_COPY.pasteLabel)).toBeTruthy();
  });

  it("after a template (no draft yet), Open in mail opens with an empty To when the record has an email; disabled when it has none", async () => {
    window.localStorage.setItem("growspark.mailProvider", "mailto");
    stubFetch({ templates: [TEMPLATE] });
    const first = renderPanel();
    await openPanel();
    await waitFor(() => expect(radio("WhatsApp").disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    fireEvent.click(await within(await screen.findByTestId("templates-popover")).findByRole("button", { name: "Use template Discount reply" }));
    const link = screen.getByRole("link", { name: "Open in mail app" });
    expect(link.getAttribute("href")).toBe("mailto:?subject=About%20the%20discount&body=Hi%20%5Bname%5D%2C%20about%20the%20discount...");
    expect(link.getAttribute("title")).toBe(DRAFT_COPY.addRecipient);
    first.unmount();

    stubFetch({ templates: [TEMPLATE], recipient: { hasEmail: false, hasPhone: false } });
    renderPanel();
    await openPanel();
    await waitFor(() => expect(radio("WhatsApp").disabled).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    fireEvent.click(await within(await screen.findByTestId("templates-popover")).findByRole("button", { name: "Use template Discount reply" }));
    expect((screen.getByRole("button", { name: /Open in mail/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("an empty list says how to make one", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    expect(await screen.findByText(DRAFT_COPY.templatesEmpty)).toBeTruthy();
  });

  it("Save as template asks for a name and saves the draft with its language and purpose", async () => {
    const calls = stubFetch();
    renderPanel();
    await openPanel();
    fireEvent.change(select("Language"), { target: { value: "HINDI" } });
    await generate();
    fireEvent.click(screen.getByRole("button", { name: /Save as template/ }));
    const form = screen.getByTestId("template-confirm");
    const name = within(form).getByLabelText(DRAFT_COPY.templateNameLabel) as HTMLInputElement;
    expect(name.value).toBe("Re: your enquiry");
    fireEvent.change(name, { target: { value: "Warm first reply" } });
    fireEvent.click(within(form).getByRole("button", { name: DRAFT_COPY.templateSave }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(DRAFT_COPY.templateSaved));
    expect(calls.find((c) => c.url.endsWith("/ai/templates") && c.method === "POST")?.body).toEqual({
      name: "Warm first reply",
      subject: "Re: your enquiry",
      body: "Hello Meera,\n\nThanks for reaching out.",
      language: "HINDI",
      purpose: "FIRST_REPLY",
    });
  });

  it("rename and delete from the popover", async () => {
    const calls = stubFetch({ templates: [TEMPLATE] });
    renderPanel();
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    const popover = await screen.findByTestId("templates-popover");
    fireEvent.click(await within(popover).findByRole("button", { name: "Rename Discount reply" }));
    fireEvent.change(within(popover).getByLabelText(DRAFT_COPY.templateNameLabel), { target: { value: "Discount v2" } });
    fireEvent.click(within(popover).getByRole("button", { name: DRAFT_COPY.templateRenameSave }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")).toMatchObject({ url: "/api/v1/ai/templates/t-1", body: { name: "Discount v2" } }));

    fireEvent.click(await within(popover).findByRole("button", { name: "Delete Discount reply" }));
    fireEvent.click(within(popover).getByRole("button", { name: DRAFT_COPY.templateDeleteConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url === "/api/v1/ai/templates/t-1")).toBe(true));
  });
});

describe("reduced motion and design rules", () => {
  it("under reduced motion: no slide, no fade, no shimmer, no thinking movement", async () => {
    setReducedMotion(true);
    stubFetch();
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    let release: (r: Response) => void = () => undefined;
    fetchMock.mockImplementation((url, init) =>
      String(url).endsWith("/ai/follow-up")
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : original(url, init),
    );
    renderPanel();
    await openPanel();
    expect(screen.getByTestId("draft-panel").className).not.toContain("gs-aira-panel");
    fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
    await screen.findByTestId("draft-skeleton");
    expect(screen.queryAllByTestId("assistant-shimmer")).toHaveLength(0);
    expect(screen.getByTestId("draft-panel").innerHTML).not.toMatch(/gs-aira-tilt|gs-aira-glance|gs-aira-dot\b/);
    await act(async () => release(jsonResponse(200, { data: draftData() })));
    await screen.findByLabelText("Subject");
    expect(screen.getByTestId("draft-result").className).not.toContain("gs-draft-in");
  });

  it("no hex, rgb or hsl colours in the panel's code or its styles; tokens only", () => {
    const root = join(import.meta.dirname, "..", "..");
    for (const file of ["components/ai/draft-message-with-ai.tsx", "components/ai/draft-parts.tsx", "lib/draft-presentation.ts"]) {
      expect(readFileSync(join(root, file), "utf8"), file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    }
    const css = readFileSync(join(root, "app", "globals.css"), "utf8");
    const block = css.slice(css.indexOf('/* "Draft with <name>"'), css.indexOf("/* Record chips under an answer"));
    expect(block).toContain(".gs-draft-card");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  it("full-screen sheet on phones, 560px from the right on larger screens", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    const panel = screen.getByTestId("draft-panel");
    expect(panel.className).toContain("w-full");
    expect(panel.className).toContain("h-dvh");
    expect(panel.className).toContain("sm:w-[560px]");
  });
});

const emailReply = (extra: object = {}) =>
  jsonResponse(200, { data: draftData({ subject: "Email subject", subjectVariants: ["Email subject"], body: "Email body", ...extra }) });
const whatsappReply = (extra: object = {}) =>
  jsonResponse(200, { data: draftData({ channel: "WHATSAPP", subject: null, subjectVariants: [], body: "Hi Meera, quick note.", ...extra }) });

const tab = (name: "Email" | "WhatsApp") => radio(name);
async function generateMessage() {
  fireEvent.click(screen.getByRole("button", { name: "Generate draft" }));
  await waitFor(() => expect(screen.queryByTestId("draft-result")).not.toBeNull());
  await settled();
}

describe("DraftMessageWithAi: channel switch", () => {
  it("opens on Email by default when the record has both details", async () => {
    const calls = stubFetch();
    renderPanel();
    await openPanel();
    await waitFor(() => expect(calls.some((c) => c.url.includes("/ai/recipient"))).toBe(true));
    expect(tab("Email").getAttribute("aria-checked")).toBe("true");
    expect(tab("WhatsApp").getAttribute("aria-checked")).toBe("false");
    expect(tab("Email").disabled).toBe(false);
    expect(tab("WhatsApp").disabled).toBe(false);
    await generateMessage();
    expect(followUpCalls(calls)[0]?.body).toMatchObject({ channel: "EMAIL", tone: "PROFESSIONAL" });
  });

  it("a record with only a phone: Email is disabled with a tooltip and the panel opens on WhatsApp", async () => {
    stubFetch({ recipient: { hasEmail: false, hasPhone: true } });
    renderPanel("lead");
    await openPanel();
    await waitFor(() => expect(tab("Email").disabled).toBe(true));
    expect(tab("Email").parentElement?.getAttribute("title")).toBe("No email on this lead");
    expect(tab("WhatsApp").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByLabelText("Subject")).toBeNull();
  });

  it("a record with only an email: WhatsApp is disabled with a tooltip and Email stays selected", async () => {
    stubFetch({ recipient: { hasEmail: true, hasPhone: false } });
    renderPanel("lead");
    await openPanel();
    await waitFor(() => expect(tab("WhatsApp").disabled).toBe(true));
    expect(tab("WhatsApp").parentElement?.getAttribute("title")).toBe("No phone number on this lead");
    expect(tab("Email").getAttribute("aria-checked")).toBe("true");
  });

  it("neither detail: Email stays usable so a draft can still be copied or logged", async () => {
    stubFetch({ recipient: { hasEmail: false, hasPhone: false } });
    renderPanel();
    await openPanel();
    await waitFor(() => expect(tab("WhatsApp").disabled).toBe(true));
    expect(tab("Email").disabled).toBe(false);
    expect(tab("Email").getAttribute("aria-checked")).toBe("true");
  });

  it("remembers the last channel in localStorage and uses it next time", async () => {
    stubFetch();
    const first = renderPanel();
    await openPanel();
    fireEvent.click(tab("WhatsApp"));
    expect(window.localStorage.getItem("growspark.ai.draftChannel")).toBe("WHATSAPP");
    first.unmount();

    renderPanel();
    await openPanel();
    expect(tab("WhatsApp").getAttribute("aria-checked")).toBe("true");
  });

  it("a remembered channel the record cannot use is ignored", async () => {
    window.localStorage.setItem("growspark.ai.draftChannel", "WHATSAPP");
    stubFetch({ recipient: { hasEmail: true, hasPhone: false } });
    renderPanel();
    await openPanel();
    await waitFor(() => expect(tab("WhatsApp").disabled).toBe(true));
    expect(tab("Email").getAttribute("aria-checked")).toBe("true");
  });

  it("works when localStorage is unavailable (reads and writes throw)", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    stubFetch();
    renderPanel();
    await openPanel();
    expect(tab("Email").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(tab("WhatsApp"));
    expect(tab("WhatsApp").getAttribute("aria-checked")).toBe("true");
  });

  it("keeps a separate draft (and tone) per channel and per mode; switching loses no edits", async () => {
    const calls = stubFetch({ followUpReplies: [emailReply(), whatsappReply()] });
    renderPanel();
    await openPanel();
    await generateMessage();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Edited subject" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Edited email body" } });

    fireEvent.click(tab("WhatsApp"));
    expect(screen.queryByLabelText("Message")).toBeNull();
    // The suggested tone for WhatsApp is Friendly.
    expect(select("Tone").value).toBe("FRIENDLY");
    await generateMessage();
    expect(followUpCalls(calls).at(-1)?.body).toMatchObject({ channel: "WHATSAPP", tone: "FRIENDLY" });
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Hi Meera, quick note.");
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Edited WhatsApp text" } });

    fireEvent.click(radio("Reply to customer"));
    expect(screen.queryByLabelText("Message")).toBeNull();
    fireEvent.click(radio("New follow-up"));

    fireEvent.click(tab("Email"));
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Edited subject");
    expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toBe("Edited email body");
    expect(select("Tone").value).toBe("PROFESSIONAL");

    fireEvent.click(tab("WhatsApp"));
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Edited WhatsApp text");
  });

  it("Copy on WhatsApp copies the message only (no subject line)", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    stubFetch({ followUpReplies: [whatsappReply()] });
    renderPanel();
    await openPanel();
    fireEvent.click(tab("WhatsApp"));
    await generateMessage();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Hi Meera, quick note."));
  });
});

describe("DraftMessageWithAi: Open in mail (single button + chooser, D115)", () => {
  async function emailDraft(reply: Response = emailReply()) {
    const calls = stubFetch({ followUpReplies: [reply] });
    renderPanel();
    await openPanel();
    await generateMessage();
    return calls;
  }

  /** Stops jsdom trying to follow a mailto: link it cannot navigate to; React's onClick still runs first. */
  function swallowNextNavigation() {
    document.addEventListener("click", (event) => event.preventDefault(), { once: true });
  }

  const chooser = () => screen.getByRole("dialog", { name: "Open the email in" });

  it("first click with nothing saved shows the chooser: exactly Gmail, Outlook, Other mail app, plus the help text (no Yahoo, no menu)", async () => {
    await emailDraft();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open in mail" }));

    const dialog = chooser();
    const links = within(dialog).getAllByRole("link");
    expect(links.map((link) => link.querySelector("span")?.textContent)).toEqual(["Gmail", "Outlook", "Other mail app"]);
    expect(within(dialog).getByText("The email is sent from whichever account you are signed in to there.")).toBeTruthy();
    expect(within(dialog).getByText("Uses your computer's default mail app, e.g. Outlook desktop, Apple Mail, Thunderbird")).toBeTruthy();
    expect(within(dialog).queryByText(/Yahoo/i)).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("each choice is a link that opens the email itself: Gmail and Outlook in a new tab with noopener noreferrer, mailto in place", async () => {
    await emailDraft();
    fireEvent.click(screen.getByRole("button", { name: "Open in mail" }));
    const dialog = chooser();

    const gmail = within(dialog).getByRole("link", { name: /^Gmail/ });
    expect(gmail.getAttribute("href")).toBe("https://mail.google.com/mail/?view=cm&fs=1&to=meera%40example.com&su=Email%20subject&body=Email%20body");
    expect(gmail.getAttribute("target")).toBe("_blank");
    expect(gmail.getAttribute("rel")).toBe("noopener noreferrer");

    const outlook = within(dialog).getByRole("link", { name: /^Outlook/ });
    expect(outlook.getAttribute("href")).toBe("https://outlook.office.com/mail/deeplink/compose?to=meera%40example.com&subject=Email%20subject&body=Email%20body");
    expect(outlook.getAttribute("target")).toBe("_blank");
    expect(outlook.getAttribute("rel")).toBe("noopener noreferrer");

    const other = within(dialog).getByRole("link", { name: /^Other mail app/ });
    expect(other.getAttribute("href")).toBe("mailto:meera@example.com?subject=Email%20subject&body=Email%20body");
    expect(other.getAttribute("target")).toBeNull();
  });

  it("the edited subject and body go into the mail link", async () => {
    await emailDraft();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Hi & welcome" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Line one\nLine two" } });
    fireEvent.click(screen.getByRole("button", { name: /Open in mail/ }));
    expect(within(chooser()).getByRole("link", { name: /^Other mail app/ }).getAttribute("href")).toBe(
      "mailto:meera@example.com?subject=Hi%20%26%20welcome&body=Line%20one%0ALine%20two",
    );
  });

  it("with no email on the record, Open in mail is disabled with a tooltip; Copy and Log as activity still work", async () => {
    await emailDraft(emailReply({ to: null }));
    expect(screen.queryByRole("link", { name: /Open in mail/ })).toBeNull();
    const disabled = screen.getByRole("button", { name: /Open in mail/ }) as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
    expect((disabled.parentElement as HTMLElement).getAttribute("title")).toBe("This record has no email address to send to");
    expect((screen.getByRole("button", { name: "Copy" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: /Log as activity/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("choosing saves the choice and closes the chooser; the next click opens directly and the button reads 'Open in <provider>'", async () => {
    await emailDraft();
    fireEvent.click(screen.getByRole("button", { name: "Open in mail" }));
    fireEvent.click(within(chooser()).getByRole("link", { name: /^Gmail/ }));

    expect(window.localStorage.getItem("growspark.mailProvider")).toBe("gmail");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Open the email in" })).toBeNull());

    const main = screen.getByRole("link", { name: "Open in Gmail" });
    expect(main.getAttribute("href")).toBe("https://mail.google.com/mail/?view=cm&fs=1&to=meera%40example.com&su=Email%20subject&body=Email%20body");
    expect(main.getAttribute("target")).toBe("_blank");
    expect(main.getAttribute("rel")).toBe("noopener noreferrer");
    fireEvent.click(main);
    expect(screen.queryByRole("dialog", { name: "Open the email in" })).toBeNull();
    // Opening it in a mail app nudges to log it.
    expect(screen.getByTestId("sent-hint")).toBeTruthy();
  });

  it.each([
    ["gmail", "Open in Gmail", /^https:\/\/mail\.google\.com\/mail\/\?view=cm&fs=1&to=/],
    ["outlook", "Open in Outlook", /^https:\/\/outlook\.office\.com\/mail\/deeplink\/compose\?to=/],
    ["mailto", "Open in mail app", /^mailto:meera@example\.com\?subject=/],
  ])("a saved '%s' from an earlier visit is used straight away (%s)", async (stored, label, href) => {
    window.localStorage.setItem("growspark.mailProvider", stored);
    await emailDraft();
    const main = screen.getByRole("link", { name: label });
    expect(main.getAttribute("href")).toMatch(href);
    expect(main.getAttribute("target")).toBe(stored === "mailto" ? null : "_blank");
    expect(screen.queryByRole("button", { name: "Open in mail" })).toBeNull();
  });

  it("choosing 'Other mail app' saves mailto and the button then reads 'Open in mail app'", async () => {
    await emailDraft();
    fireEvent.click(screen.getByRole("button", { name: "Open in mail" }));
    swallowNextNavigation();
    fireEvent.click(within(chooser()).getByRole("link", { name: /^Other mail app/ }));
    expect(window.localStorage.getItem("growspark.mailProvider")).toBe("mailto");
    expect((await screen.findByRole("link", { name: "Open in mail app" })).getAttribute("href")).toMatch(/^mailto:/);
  });

  it("'Change' reopens the chooser, and a new choice replaces the saved one", async () => {
    window.localStorage.setItem("growspark.mailProvider", "gmail");
    await emailDraft();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(within(chooser()).getByRole("link", { name: /^Outlook/ }));
    expect(window.localStorage.getItem("growspark.mailProvider")).toBe("outlook");
    expect(await screen.findByRole("link", { name: "Open in Outlook" })).toBeTruthy();
  });

  it("the chooser closes on Escape without saving anything; the panel stays open", async () => {
    await emailDraft();
    fireEvent.click(screen.getByRole("button", { name: "Open in mail" }));
    fireEvent.keyDown(chooser(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Open the email in" })).toBeNull());
    expect(window.localStorage.getItem("growspark.mailProvider")).toBeNull();
    expect(screen.getByRole("dialog", { name: TITLE })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open in mail" })).toBeTruthy();
  });

  it("an unknown stored value (or the old 'default' value) is ignored: the chooser shows again", async () => {
    window.localStorage.setItem("growspark.mailProvider", "yahoo");
    await emailDraft();
    fireEvent.click(screen.getByRole("button", { name: "Open in mail" }));
    expect(chooser()).toBeTruthy();
  });

  it("works when storage throws: the chooser shows every time and choosing still opens the link", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    await emailDraft();
    fireEvent.click(screen.getByRole("button", { name: "Open in mail" }));
    const gmail = within(chooser()).getByRole("link", { name: /^Gmail/ });
    expect(gmail.getAttribute("href")).toMatch(/^https:\/\/mail\.google\.com/);
    fireEvent.click(gmail);
    expect(await screen.findByRole("link", { name: "Open in Gmail" })).toBeTruthy();
  });

  it("touch device (pointer: coarse): no chooser, no saved choice, no 'Change' — a plain mailto: link", async () => {
    window.localStorage.setItem("growspark.mailProvider", "gmail");
    const matchMedia = vi.fn((query: string) => ({ matches: query === "(pointer: coarse)", media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.stubGlobal("matchMedia", matchMedia);
    await emailDraft();

    const main = screen.getByRole("link", { name: "Open in mail" });
    expect(main.getAttribute("href")).toBe("mailto:meera@example.com?subject=Email%20subject&body=Email%20body");
    expect(main.getAttribute("target")).toBeNull();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open in Gmail" })).toBeNull();
    swallowNextNavigation();
    fireEvent.click(main);
    expect(screen.queryByRole("dialog", { name: "Open the email in" })).toBeNull();
    expect(matchMedia).toHaveBeenCalledWith("(pointer: coarse)");
  });

  it("a fine pointer (desktop) still gets the chooser", async () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })));
    await emailDraft();
    fireEvent.click(screen.getByRole("button", { name: "Open in mail" }));
    expect(chooser()).toBeTruthy();
  });

  it("shows a hint to use Copy when the encoded link would be over about 2,000 characters; not for a short one", async () => {
    await emailDraft();
    expect(screen.queryByText(/Use Copy and paste/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "word ".repeat(600) } });
    expect(screen.getByText(/Use Copy and paste it into your mail app/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "short" } });
    expect(screen.queryByText(/Use Copy and paste/)).toBeNull();
  });

  it("the WhatsApp channel: no mail button, no chooser, Open WhatsApp still there", async () => {
    window.localStorage.setItem("growspark.mailProvider", "gmail");
    stubFetch({ followUpReplies: [whatsappReply()] });
    renderPanel();
    await openPanel();
    fireEvent.click(tab("WhatsApp"));
    await generateMessage();
    expect(screen.queryByRole("button", { name: /Open in mail/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Open in (Gmail|Outlook|mail)/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    expect(screen.getByRole("link", { name: /Open WhatsApp/ }).getAttribute("href")).toBe("https://wa.me/919876543210?text=Hi%20Meera%2C%20quick%20note.");
  });
});

describe("DraftMessageWithAi: Open WhatsApp", () => {
  async function whatsappDraft(reply: Response) {
    stubFetch({ followUpReplies: [reply] });
    renderPanel();
    await openPanel();
    fireEvent.click(tab("WhatsApp"));
    await generateMessage();
  }

  it("opens wa.me/<number> with the edited, URL-encoded message in a new tab with noopener", async () => {
    await whatsappDraft(whatsappReply());
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi Meera & team,\nsee you?" } });
    const link = screen.getByRole("link", { name: /Open WhatsApp/ });
    expect(link.getAttribute("href")).toBe("https://wa.me/919876543210?text=Hi%20Meera%20%26%20team%2C%0Asee%20you%3F");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("without a usable number it opens wa.me/?text=... so the user picks the contact", async () => {
    await whatsappDraft(whatsappReply({ toPhone: null }));
    expect(screen.getByRole("link", { name: /Open WhatsApp/ }).getAttribute("href")).toBe("https://wa.me/?text=Hi%20Meera%2C%20quick%20note.");
  });

  it("the WhatsApp channel has no subject field and no mail button", async () => {
    await whatsappDraft(whatsappReply());
    expect(screen.queryByLabelText("Subject")).toBeNull();
    expect(screen.queryByRole("button", { name: /Open in mail/ })).toBeNull();
  });
});

describe("AI helpers", () => {
  it("buildMailtoHref keeps the @ readable and encodes the rest", () => {
    expect(buildMailtoHref("a+b@x.co", "S p", "B&C")).toBe("mailto:a%2Bb@x.co?subject=S%20p&body=B%26C");
  });

  it("aiErrorText maps every AI code to the plan's wording; other errors fall back safely", () => {
    const err = (code: string, status = 500) => new ApiError(status, code, "server wording");
    expect(aiErrorText(err("AI_DISABLED", 503))).toBe("AI features are turned off.");
    expect(aiErrorText(err("AI_RATE_LIMITED", 429))).toBe("You've reached the AI limit for now. Try again later.");
    expect(aiErrorText(err("AI_PROVIDER_BUSY", 429))).toBe("AI is busy. Try again in a minute.");
    expect(aiErrorText(err("AI_TIMEOUT", 504))).toBe("AI took too long. Please try again.");
    expect(aiErrorText(err("AI_BAD_OUTPUT", 502))).toBe("AI returned something we couldn't use. Please try again.");
    expect(aiErrorText(err("AI_PROVIDER_ERROR", 502))).toBe("AI is unavailable right now.");
    expect(aiErrorText(err("NOT_FOUND", 404))).toBe("server wording");
    expect(aiErrorText(err("INTERNAL", 500))).toBe("AI is unavailable right now.");
    expect(aiErrorText(new TypeError("network"))).toBe("AI is unavailable right now.");
  });

  it("AiErrorMessage renders the friendly text as an alert", () => {
    render(<AiErrorMessage error={new ApiError(504, "AI_TIMEOUT", "x")} />);
    expect(screen.getByRole("alert").textContent).toContain("AI took too long. Please try again.");
  });
});

describe("AiUsageCard", () => {
  function renderCard(isAdmin = true) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <AiUsageCard isAdmin={isAdmin} />
      </QueryClientProvider>,
    );
  }

  it("shows counts per feature and the limits", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(200, {
            data: {
              enabled: true,
              today: [{ feature: "FOLLOW_UP", status: "OK", count: 3 }],
              last7Days: [
                { feature: "FOLLOW_UP", status: "OK", count: 9 },
                { feature: "FOLLOW_UP", status: "ERROR", count: 2 },
                { feature: "FOLLOW_UP", status: "RATE_LIMITED", count: 1 },
              ],
              limits: { userHourly: 30, orgDaily: 400, orgPerMinute: 12 },
            },
          }),
        ),
      ),
    );
    renderCard();
    const row = (await screen.findByRole("rowheader", { name: "Email drafts" })).closest("tr")!;
    expect(within(row).getAllByRole("cell").map((c) => c.textContent)).toEqual(["3", "9", "2 failed, 1 blocked"]);
    expect(screen.getByText("AI is on")).toBeTruthy();
    expect(screen.getByText(/30 calls per person per hour, 400 per day/)).toBeTruthy();
  });

  it("renders nothing for a non-admin (no request is made)", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse(200, { data: [] })));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderCard(false);
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows one calm line, not a broken card, when the request fails or the response is unexpected (D188)", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(403, { error: { code: "FORBIDDEN", message: "no" } }))));
    const first = renderCard();
    expect(await screen.findByTestId("ai-usage-unavailable")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    first.unmount();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(200, { data: [] }))));
    renderCard();
    expect(await screen.findByTestId("ai-usage-unavailable")).toBeTruthy();
  });
});

describe("mail provider preference helpers", () => {
  it("reads a valid saved value", () => {
    for (const value of ["gmail", "outlook", "mailto"] as const) {
      window.localStorage.setItem(MAIL_PROVIDER_STORAGE_KEY, value);
      expect(readMailProvider()).toBe(value);
    }
  });

  it("returns null for nothing saved or an unknown value", () => {
    expect(readMailProvider()).toBeNull();
    for (const value of ["yahoo", "default", "GMAIL", "", " gmail"]) {
      window.localStorage.setItem(MAIL_PROVIDER_STORAGE_KEY, value);
      expect(readMailProvider()).toBeNull();
    }
  });

  it("returns null when storage throws, and writing reports failure instead of throwing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(readMailProvider()).toBeNull();
    expect(writeMailProvider("gmail")).toBe(false);
  });

  it("writes the one key", () => {
    expect(writeMailProvider("outlook")).toBe(true);
    expect(window.localStorage.getItem("growspark.mailProvider")).toBe("outlook");
  });

  it("isTouchDevice: true only for a coarse pointer; false without matchMedia or when it throws", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
    expect(isTouchDevice()).toBe(true);
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    expect(isTouchDevice()).toBe(false);
    vi.stubGlobal("matchMedia", undefined);
    expect(isTouchDevice()).toBe(false);
    vi.stubGlobal("matchMedia", () => {
      throw new Error("nope");
    });
    expect(isTouchDevice()).toBe(false);
  });
});

describe("draft link builders", () => {
  const to = "a+b@x.co";
  const subject = "Q&A: Café ₹500";
  const body = "Line one & two\nLine three — naïve 😀";
  const encSubject = "Q%26A%3A%20Caf%C3%A9%20%E2%82%B9500";
  const encBody = "Line%20one%20%26%20two%0ALine%20three%20%E2%80%94%20na%C3%AFve%20%F0%9F%98%80";

  it("gmail: every value encoded (&, newline, unicode)", () => {
    expect(buildGmailHref(to, subject, body)).toBe(`https://mail.google.com/mail/?view=cm&fs=1&to=a%2Bb%40x.co&su=${encSubject}&body=${encBody}`);
    expect(buildMailHref("gmail", to, subject, body)).toBe(buildGmailHref(to, subject, body));
  });

  it("outlook: every value encoded (&, newline, unicode)", () => {
    expect(buildOutlookHref(to, subject, body)).toBe(`https://outlook.office.com/mail/deeplink/compose?to=a%2Bb%40x.co&subject=${encSubject}&body=${encBody}`);
    expect(buildMailHref("outlook", to, subject, body)).toBe(buildOutlookHref(to, subject, body));
  });

  it("mailto: every value encoded, the @ kept readable", () => {
    expect(buildMailtoHref(to, subject, body)).toBe(`mailto:a%2Bb@x.co?subject=${encSubject}&body=${encBody}`);
    expect(buildMailHref("mailto", to, subject, body)).toBe(buildMailtoHref(to, subject, body));
  });

  it("no value can break out of its parameter (no raw &, ?, = or newline after the base)", () => {
    for (const app of ["gmail", "outlook", "mailto"] as const) {
      const href = buildMailHref(app, "x@y.z", "a&b=c?d", "e\nf&g=h");
      expect(href).not.toMatch(/\n/);
      expect(href).toContain("a%26b%3Dc%3Fd");
      expect(href).toContain("e%0Af%26g%3Dh");
    }
  });

  it("new-tab props: Gmail and Outlook get _blank + noopener noreferrer, mailto gets none", () => {
    expect(mailLinkTargetProps("gmail")).toEqual({ target: "_blank", rel: "noopener noreferrer" });
    expect(mailLinkTargetProps("outlook")).toEqual({ target: "_blank", rel: "noopener noreferrer" });
    expect(mailLinkTargetProps("mailto")).toEqual({});
  });

  it("wa.me: with and without a number", () => {
    expect(buildWhatsAppHref("919876543210", "a b?")).toBe("https://wa.me/919876543210?text=a%20b%3F");
    expect(buildWhatsAppHref(null, "hi")).toBe("https://wa.me/?text=hi");
  });
});
