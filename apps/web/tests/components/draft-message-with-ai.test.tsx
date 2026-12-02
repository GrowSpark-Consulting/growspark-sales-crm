import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import { DraftMessageWithAi } from "@/components/ai/draft-message-with-ai";
import { AiErrorMessage, aiErrorText } from "@/components/ai/ai-error-message";
import { AiUsageCard } from "@/components/ai/ai-usage-card";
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

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const ALL_PERMISSIONS = ["leads:read", "deals:read", "activities:write", "ai:use"];

interface Stub {
  enabled?: boolean;
  followUp?: boolean;
  permissions?: string[];
  followUpReplies?: Response[];
  activityReply?: Response;
  recipient?: { hasEmail: boolean; hasPhone: boolean };
}

/** Stubs `fetch` by URL and records every call as { url, method, body }. */
function stubFetch(options: Stub = {}) {
  const {
    enabled = true,
    followUp = true,
    permissions = ALL_PERMISSIONS,
    followUpReplies = [
      jsonResponse(200, {
        data: { subject: "Re: your enquiry", body: "Hello Meera,\n\nThanks for reaching out.", to: "meera@example.com", contextUsed: ["Original submission", "Last 2 activities"], model: "fake" },
      }),
    ],
    activityReply = jsonResponse(201, { data: { id: "act-1" } }),
    recipient = { hasEmail: true, hasPhone: true },
  } = options;
  const calls: { url: string; method: string; body: unknown }[] = [];
  const replies = [...followUpReplies];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith("/auth/me")) return Promise.resolve(jsonResponse(200, { data: { user: { id: "u1", email: "a@b.c", name: "A", role: "STAFF" }, organization: { name: "Org", timezone: "Asia/Kolkata", currency: "INR" }, permissions } }));
      if (url.endsWith("/ai/status")) return Promise.resolve(jsonResponse(200, { data: { enabled, features: { followUp, leadScore: false, assistant: false } } }));
      if (url.includes("/ai/recipient")) return Promise.resolve(jsonResponse(200, { data: recipient }));
      if (url.endsWith("/ai/follow-up")) return Promise.resolve(replies.length > 1 ? replies.shift()! : replies[0]!.clone());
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

async function openPanel() {
  fireEvent.click(await screen.findByRole("button", { name: /Draft message with AI/ }));
  await screen.findByRole("dialog");
}

async function generate() {
  fireEvent.click(screen.getByRole("button", { name: "Generate" }));
  return screen.findByLabelText("Subject");
}

describe("DraftMessageWithAi: visibility", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the button, with the AI badge, when AI is on and the user has ai:use", async () => {
    stubFetch();
    renderPanel();
    const button = await screen.findByRole("button", { name: /Draft message with AI/ });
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
    expect(screen.queryByRole("button", { name: /Draft message with AI/ })).toBeNull();
  });

  it("hidden (and nothing breaks) when the status call fails", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(500, { error: { code: "INTERNAL", message: "boom" } }))));
    renderPanel();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("button", { name: /Draft message with AI/ })).toBeNull();
  });
});

describe("DraftMessageWithAi: panel", () => {
  beforeEach(() => vi.mocked(toast.success).mockClear());
  afterEach(() => vi.unstubAllGlobals());

  it("generates a draft for a lead (default purpose FIRST_REPLY, tone PROFESSIONAL) and shows editable fields, the review note and the context line", async () => {
    const calls = stubFetch();
    renderPanel("lead");
    await openPanel();

    const subject = (await generate()) as HTMLInputElement;

    expect(calls.find((c) => c.url.endsWith("/ai/follow-up"))).toMatchObject({
      method: "POST",
      body: { recordType: "lead", recordId: "rec-1", channel: "EMAIL", purpose: "FIRST_REPLY", tone: "PROFESSIONAL" },
    });
    expect(subject.value).toBe("Re: your enquiry");
    expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toContain("Thanks for reaching out.");
    expect(screen.getByText("AI-generated, please review")).toBeTruthy();
    expect(screen.getByText("Based on: Original submission, Last 2 activities")).toBeTruthy();
  });

  it("a deal defaults to FOLLOW_UP; the tone toggle and extra instruction are sent", async () => {
    const calls = stubFetch();
    renderPanel("deal");
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Friendly" }));
    expect((screen.getByRole("button", { name: "Friendly" })).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("button", { name: "Professional" })).getAttribute("aria-pressed")).toBe("false");
    fireEvent.change(screen.getByLabelText(/Extra instruction/), { target: { value: "mention we can start next month" } });
    expect(screen.getByText("31/300")).toBeTruthy();

    await generate();

    expect(calls.find((c) => c.url.endsWith("/ai/follow-up"))?.body).toEqual({
      recordType: "deal",
      recordId: "rec-1",
      channel: "EMAIL",
      purpose: "FOLLOW_UP",
      tone: "FRIENDLY",
      instructions: "mention we can start next month",
    });
  });

  it("caps the instruction box at 300 characters", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    expect((screen.getByLabelText(/Extra instruction/)).getAttribute("maxlength")).toBe("300");
  });

  it("Copy puts the EDITED subject and body on the clipboard", async () => {
    stubFetch();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderPanel();
    await openPanel();
    await generate();

    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "My edited subject" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "My edited body" } });
    fireEvent.click(screen.getByRole("button", { name: /Copy/ }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Subject: My edited subject\n\nMy edited body"));
    expect(toast.success).toHaveBeenCalledWith("Copied to the clipboard.");
  });

  it("Open in mail > Other mail app is a mailto: link to the record's own email with the edited subject and body", async () => {
    stubFetch();
    renderPanel();
    await openPanel();
    await generate();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Hi & welcome" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Line one\nLine two" } });

    fireEvent.click(screen.getByRole("button", { name: /Open in mail/ }));
    const link = screen.getByRole("link", { name: /^Other mail app/ });
    expect((link).getAttribute("href")).toBe("mailto:meera@example.com?subject=Hi%20%26%20welcome&body=Line%20one%0ALine%20two");
  });

  it("with no email on the record, Open in mail is disabled with a tooltip; Copy and Save as note still work", async () => {
    const calls = stubFetch({
      followUpReplies: [jsonResponse(200, { data: { subject: "S", body: "B", to: null, contextUsed: [], model: "fake" } })],
    });
    renderPanel();
    await openPanel();
    await generate();

    expect(screen.queryByRole("link", { name: /Open in mail/ })).toBeNull();
    const disabled = screen.getByRole("button", { name: /Open in mail/ });
    expect((disabled as HTMLButtonElement).disabled).toBe(true);
    expect((disabled.parentElement as HTMLElement).getAttribute("title")).toBe("This record has no email address to send to");
    expect((screen.getByRole("button", { name: /Copy/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/Based on:/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Save as note/ }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/activities"))).toBe(true));
  });

  it("Save as note creates a NOTE on the record titled 'Email draft: <subject>' with the edited body", async () => {
    const calls = stubFetch();
    renderPanel("deal");
    await openPanel();
    await generate();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Quote follow-up" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Edited body text" } });

    fireEvent.click(screen.getByRole("button", { name: /Save as note/ }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Saved as a note on this record."));
    expect(calls.find((c) => c.url.endsWith("/activities"))).toMatchObject({
      method: "POST",
      body: { type: "NOTE", subject: "Email draft: Quote follow-up", description: "Edited body text", dealId: "rec-1" },
    });
  });

  it("Save as note on a lead links the note to the lead", async () => {
    const calls = stubFetch();
    renderPanel("lead");
    await openPanel();
    await generate();
    fireEvent.click(screen.getByRole("button", { name: /Save as note/ }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/activities"))).toBe(true));
    expect(calls.find((c) => c.url.endsWith("/activities"))?.body).toMatchObject({ leadId: "rec-1" });
    expect(calls.find((c) => c.url.endsWith("/activities"))?.body).not.toHaveProperty("dealId");
  });

  it("a failed save shows an error toast and keeps the draft", async () => {
    stubFetch({ activityReply: jsonResponse(403, { error: { code: "FORBIDDEN", message: "You do not have permission to perform this action." } }) });
    renderPanel();
    await openPanel();
    await generate();
    fireEvent.click(screen.getByRole("button", { name: /Save as note/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("You do not have permission to perform this action."));
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Re: your enquiry");
  });

  it("Save as note is disabled for a user without activities:write", async () => {
    stubFetch({ permissions: ["leads:read", "ai:use"] });
    renderPanel();
    await openPanel();
    await generate();
    expect((screen.getByRole("button", { name: /Save as note/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Regenerate asks again and replaces the draft", async () => {
    const calls = stubFetch({
      followUpReplies: [
        jsonResponse(200, { data: { subject: "First", body: "One", to: null, contextUsed: [], model: "m" } }),
        jsonResponse(200, { data: { subject: "Second", body: "Two", to: null, contextUsed: [], model: "m" } }),
      ],
    });
    renderPanel();
    await openPanel();
    await generate();
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("First");

    fireEvent.click(screen.getByRole("button", { name: /Regenerate/ }));

    await waitFor(() => expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Second"));
    expect(calls.filter((c) => c.url.endsWith("/ai/follow-up"))).toHaveLength(2);
  });

  it("shows the friendly message for an AI error, keeps the panel open, and a retry works", async () => {
    stubFetch({
      followUpReplies: [
        jsonResponse(504, { error: { code: "AI_TIMEOUT", message: "server text that should not be shown", requestId: "r1" } }),
        jsonResponse(200, { data: { subject: "Recovered", body: "B", to: null, contextUsed: [], model: "m" } }),
      ],
    });
    renderPanel();
    await openPanel();

    fireEvent.click(screen.getByRole("button", { name: "Generate" }));

    expect(await screen.findByText("AI took too long. Please try again.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Generate" }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Generate" }));
    expect(((await screen.findByLabelText("Subject")) as HTMLInputElement).value).toBe("Recovered");
    expect(screen.queryByText("AI took too long. Please try again.")).toBeNull();
  });

  it("an error on Regenerate keeps the earlier draft on screen", async () => {
    stubFetch({
      followUpReplies: [
        jsonResponse(200, { data: { subject: "Keep me", body: "B", to: null, contextUsed: [], model: "m" } }),
        jsonResponse(429, { error: { code: "AI_PROVIDER_BUSY", message: "x" } }),
      ],
    });
    renderPanel();
    await openPanel();
    await generate();
    fireEvent.click(screen.getByRole("button", { name: /Regenerate/ }));
    expect(await screen.findByText("AI is busy. Try again in a minute.")).toBeTruthy();
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Keep me");
  });

  it("shows a spinner and locks the buttons while generating", async () => {
    let release: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/auth/me")) return Promise.resolve(jsonResponse(200, { data: { user: {}, organization: {}, permissions: ALL_PERMISSIONS } }));
        if (url.endsWith("/ai/status")) return Promise.resolve(jsonResponse(200, { data: { enabled: true, features: { followUp: true, leadScore: false, assistant: false } } }));
        if (url.endsWith("/ai/follow-up")) return pending;
        return Promise.resolve(jsonResponse(200, { data: [] }));
      }),
    );
    renderPanel();
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Generate" }));

    const busy = await screen.findByRole("button", { name: /Generating/ });
    expect((busy as HTMLButtonElement).disabled).toBe(true);

    release(jsonResponse(200, { data: { subject: "Done", body: "B", to: null, contextUsed: [], model: "m" } }));
    expect(((await screen.findByLabelText("Subject")) as HTMLInputElement).value).toBe("Done");
    expect((screen.getByRole("button", { name: "Generate" }) as HTMLButtonElement).disabled).toBe(false);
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
  afterEach(() => vi.unstubAllGlobals());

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

  it("renders nothing for a non-admin (no request is made) or an unexpected response", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse(200, { data: [] })));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderCard(false);
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders nothing when the usage request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(403, { error: { code: "FORBIDDEN", message: "no" } }))));
    const { container } = renderCard();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container.innerHTML).toBe("");
  });
});

const emailReply = (extra: object = {}) =>
  jsonResponse(200, { data: { channel: "EMAIL", subject: "Email subject", body: "Email body", to: "meera@example.com", toPhone: "919876543210", contextUsed: [], model: "m", ...extra } });
const whatsappReply = (extra: object = {}) =>
  jsonResponse(200, { data: { channel: "WHATSAPP", subject: null, body: "Hi Meera, quick note.", to: "meera@example.com", toPhone: "919876543210", contextUsed: [], model: "m", ...extra } });

const tab = (name: "Email" | "WhatsApp") => screen.getByRole("tab", { name }) as HTMLButtonElement;
async function generateMessage() {
  fireEvent.click(screen.getByRole("button", { name: "Generate" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: /Generating/ })).toBeNull());
}

describe("DraftMessageWithAi: channel switch", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens on Email by default when the record has both details", async () => {
    const calls = stubFetch();
    renderPanel();
    await openPanel();
    await waitFor(() => expect(calls.some((c) => c.url.includes("/ai/recipient"))).toBe(true));
    expect(tab("Email").getAttribute("aria-selected")).toBe("true");
    expect(tab("WhatsApp").getAttribute("aria-selected")).toBe("false");
    expect(tab("Email").disabled).toBe(false);
    expect(tab("WhatsApp").disabled).toBe(false);
    await generateMessage();
    expect(calls.find((c) => c.url.endsWith("/ai/follow-up"))?.body).toMatchObject({ channel: "EMAIL", tone: "PROFESSIONAL" });
  });

  it("a record with only a phone: Email is disabled with a tooltip and the panel opens on WhatsApp", async () => {
    stubFetch({ recipient: { hasEmail: false, hasPhone: true } });
    renderPanel("lead");
    await openPanel();
    await waitFor(() => expect(tab("Email").disabled).toBe(true));
    expect(tab("Email").parentElement?.getAttribute("title")).toBe("No email on this lead");
    expect(tab("WhatsApp").getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByLabelText("Subject")).toBeNull();
  });

  it("a record with only an email: WhatsApp is disabled with a tooltip and Email stays selected", async () => {
    stubFetch({ recipient: { hasEmail: true, hasPhone: false } });
    renderPanel("lead");
    await openPanel();
    await waitFor(() => expect(tab("WhatsApp").disabled).toBe(true));
    expect(tab("WhatsApp").parentElement?.getAttribute("title")).toBe("No phone number on this lead");
    expect(tab("Email").getAttribute("aria-selected")).toBe("true");
  });

  it("neither detail: Email stays usable so a draft can still be copied or saved", async () => {
    stubFetch({ recipient: { hasEmail: false, hasPhone: false } });
    renderPanel();
    await openPanel();
    await waitFor(() => expect(tab("WhatsApp").disabled).toBe(true));
    expect(tab("Email").disabled).toBe(false);
    expect(tab("Email").getAttribute("aria-selected")).toBe("true");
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
    expect(tab("WhatsApp").getAttribute("aria-selected")).toBe("true");
  });

  it("a remembered channel the record cannot use is ignored", async () => {
    window.localStorage.setItem("growspark.ai.draftChannel", "WHATSAPP");
    stubFetch({ recipient: { hasEmail: true, hasPhone: false } });
    renderPanel();
    await openPanel();
    await waitFor(() => expect(tab("WhatsApp").disabled).toBe(true));
    expect(tab("Email").getAttribute("aria-selected")).toBe("true");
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
    expect(tab("Email").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(tab("WhatsApp"));
    expect(tab("WhatsApp").getAttribute("aria-selected")).toBe("true");
  });

  it("keeps a separate draft (and tone) per channel; switching tabs loses no edits", async () => {
    const calls = stubFetch({ followUpReplies: [emailReply(), whatsappReply()] });
    renderPanel();
    await openPanel();
    await generateMessage();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Edited subject" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Edited email body" } });

    fireEvent.click(tab("WhatsApp"));
    expect(screen.queryByLabelText("Message")).toBeNull();
    // The suggested tone for WhatsApp is Friendly.
    expect(screen.getByRole("button", { name: "Friendly" }).getAttribute("aria-pressed")).toBe("true");
    await generateMessage();
    expect(calls.filter((c) => c.url.endsWith("/ai/follow-up")).at(-1)?.body).toMatchObject({ channel: "WHATSAPP", tone: "FRIENDLY" });
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Hi Meera, quick note.");
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Edited WhatsApp text" } });

    fireEvent.click(tab("Email"));
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Edited subject");
    expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toBe("Edited email body");
    expect(screen.getByRole("button", { name: "Professional" }).getAttribute("aria-pressed")).toBe("true");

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
    fireEvent.click(screen.getByRole("button", { name: /Copy/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Hi Meera, quick note."));
  });
});

describe("DraftMessageWithAi: Open in mail (single button + chooser, D115)", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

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
    expect(
      within(dialog).getByText("Uses your computer's default mail app, e.g. Outlook desktop, Apple Mail, Thunderbird"),
    ).toBeTruthy();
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
    expect(outlook.getAttribute("href")).toBe(
      "https://outlook.office.com/mail/deeplink/compose?to=meera%40example.com&subject=Email%20subject&body=Email%20body",
    );
    expect(outlook.getAttribute("target")).toBe("_blank");
    expect(outlook.getAttribute("rel")).toBe("noopener noreferrer");

    const other = within(dialog).getByRole("link", { name: /^Other mail app/ });
    expect(other.getAttribute("href")).toBe("mailto:meera@example.com?subject=Email%20subject&body=Email%20body");
    expect(other.getAttribute("target")).toBeNull();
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
    // A direct open: clicking it does not bring the chooser back.
    fireEvent.click(main);
    expect(screen.queryByRole("dialog", { name: "Open the email in" })).toBeNull();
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

  it("the chooser closes on Escape without saving anything", async () => {
    await emailDraft();
    fireEvent.click(screen.getByRole("button", { name: "Open in mail" }));
    fireEvent.keyDown(chooser(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Open the email in" })).toBeNull());
    expect(window.localStorage.getItem("growspark.mailProvider")).toBeNull();
    // The side panel itself stays open.
    expect(screen.getByRole("dialog", { name: /Draft message with AI/ })).toBeTruthy();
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
    // Remembered for this panel session even though storage refused it.
    expect(await screen.findByRole("link", { name: "Open in Gmail" })).toBeTruthy();
  });

  it("touch device (pointer: coarse): no chooser, no saved choice, no 'Change' — a plain mailto: link", async () => {
    window.localStorage.setItem("growspark.mailProvider", "gmail");
    const matchMedia = vi.fn((query: string) => ({ matches: query === "(pointer: coarse)", media: query }));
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
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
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

  it("the WhatsApp tab is unchanged: no mail button, no chooser, Open WhatsApp still there", async () => {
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

describe("mail provider preference helpers", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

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

describe("DraftMessageWithAi: Open WhatsApp", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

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

  it("the WhatsApp tab has no subject field and no mail button", async () => {
    await whatsappDraft(whatsappReply());
    expect(screen.queryByLabelText("Subject")).toBeNull();
    expect(screen.queryByRole("button", { name: /Open in mail/ })).toBeNull();
  });
});

describe("DraftMessageWithAi: Save as note", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(toast.error).mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  const saveButton = (name: RegExp | string) => screen.getByRole("button", { name }) as HTMLButtonElement;

  it("after a successful save the button reads Saved and is disabled until the draft is edited", async () => {
    const calls = stubFetch();
    renderPanel();
    await openPanel();
    await generateMessage();
    fireEvent.click(saveButton(/Save as note/));
    await waitFor(() => expect(saveButton("Saved").disabled).toBe(true));
    expect(calls.filter((c) => c.url.endsWith("/activities"))).toHaveLength(1);

    fireEvent.click(saveButton("Saved"));
    expect(calls.filter((c) => c.url.endsWith("/activities"))).toHaveLength(1);

    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "changed" } });
    expect(saveButton("Save as note").disabled).toBe(false);
  });

  it("editing the subject re-enables it too, and regenerating does as well", async () => {
    stubFetch({ followUpReplies: [emailReply(), emailReply({ subject: "Second" })] });
    renderPanel();
    await openPanel();
    await generateMessage();
    fireEvent.click(saveButton(/Save as note/));
    await waitFor(() => expect(saveButton("Saved").disabled).toBe(true));
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "New subject" } });
    expect(saveButton("Save as note").disabled).toBe(false);

    fireEvent.click(saveButton("Save as note"));
    await waitFor(() => expect(saveButton("Saved").disabled).toBe(true));
    fireEvent.click(saveButton(/Regenerate/));
    await waitFor(() => expect(saveButton("Save as note").disabled).toBe(false));
  });

  it("a failed save leaves the button available to try again", async () => {
    stubFetch({ activityReply: jsonResponse(500, { error: { code: "INTERNAL", message: "boom" } }) });
    renderPanel();
    await openPanel();
    await generateMessage();
    fireEvent.click(saveButton(/Save as note/));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(saveButton("Save as note").disabled).toBe(false);
  });

  it("a WhatsApp draft is saved as 'WhatsApp draft' with the message as the note text, and tracks Saved separately from Email", async () => {
    const calls = stubFetch({ followUpReplies: [emailReply(), whatsappReply()] });
    renderPanel("deal");
    await openPanel();
    await generateMessage();
    fireEvent.click(tab("WhatsApp"));
    await generateMessage();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Edited message" } });
    fireEvent.click(saveButton(/Save as note/));
    await waitFor(() => expect(saveButton("Saved").disabled).toBe(true));
    expect(calls.find((c) => c.url.endsWith("/activities"))?.body).toMatchObject({
      type: "NOTE",
      subject: "WhatsApp draft",
      description: "Edited message",
      dealId: "rec-1",
    });

    fireEvent.click(tab("Email"));
    expect(saveButton("Save as note").disabled).toBe(false);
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
    expect(buildOutlookHref(to, subject, body)).toBe(
      `https://outlook.office.com/mail/deeplink/compose?to=a%2Bb%40x.co&subject=${encSubject}&body=${encBody}`,
    );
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
