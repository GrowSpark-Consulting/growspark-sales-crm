import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ASSISTANT_FALLBACK_LEAD } from "@growspark/shared";
import { AiraAssistant } from "@/components/ai/aira-assistant";
import { AssistantBlockView } from "@/components/ai/aira-blocks";
import { TRY_AGAIN_LABEL, WELCOME_SEEN_KEY, blockHasData, canTryAgain } from "@/lib/assistant-presentation";

/**
 * D186: the fallback answer says why in plain words (busy, took too long,
 * usage limit, a problem), offers "Try again" that asks the same question
 * again, and never shows an empty table or chart. fetch is stubbed; no request
 * reaches the API.
 */

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const base = { links: [], toolsUsed: ["list_deals"], fallback: false, fallbackReason: null, block: null, followUps: [], action: null };

const EMPTY_TABLE = {
  kind: "table",
  title: "Open deals",
  columns: [{ key: "deal", label: "Deal", align: "start" }],
  rows: [],
  note: null,
};

const fallbackAnswer = (reason: "busy" | "slow" | "limit" | "error", block: unknown = null) => ({
  data: {
    ...base,
    fallback: true,
    fallbackReason: reason,
    reply: `${ASSISTANT_FALLBACK_LEAD[reason]}\n- No open deals are expected to close this month.`,
    block,
  },
});

type Reply = () => Promise<Response>;
const answer = (body: unknown): Reply => () => Promise.resolve(jsonResponse(200, body));

function stubFetch(answers: Reply[]) {
  const calls: { url: string; body: unknown }[] = [];
  const queue = [...answers];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith("/auth/me")) {
        return Promise.resolve(
          jsonResponse(200, {
            data: { user: { id: "u1", email: "a@b.c", name: "Priya Shah", role: "STAFF" }, organization: { name: "Org", timezone: "Asia/Kolkata", currency: "INR" }, permissions: ["ai:use"] },
          }),
        );
      }
      if (url.endsWith("/ai/status")) return Promise.resolve(jsonResponse(200, { data: { enabled: true, features: { followUp: true, leadScore: true, assistant: true } } }));
      if (url.endsWith("/ai/assistant")) return (queue.length > 1 ? queue.shift()! : queue[0]!)();
      return Promise.resolve(jsonResponse(200, { data: [] }));
    }),
  );
  return calls;
}

const assistantCalls = (calls: { url: string; body: unknown }[]) => calls.filter((call) => call.url.endsWith("/ai/assistant"));

function renderAssistant() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AiraAssistant />
    </QueryClientProvider>,
  );
}

async function openAndAsk(question: string) {
  fireEvent.click(await screen.findByTestId("aira-topbar-button"));
  const dialog = await screen.findByRole("dialog");
  const input = within(dialog).getByRole("textbox", { name: "Your question" });
  fireEvent.change(input, { target: { value: question } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
  return dialog;
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  window.localStorage.setItem(WELCOME_SEEN_KEY, "1");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe("fallback answers (D186)", () => {
  it("says why in plain words, shows the plain finding, and no empty table", async () => {
    stubFetch([answer(fallbackAnswer("busy", EMPTY_TABLE))]);
    renderAssistant();
    const dialog = await openAndAsk("Which deals close this month?");
    expect(await within(dialog).findByText("I could not finish that one, the AI service was busy. Here is what I found:")).toBeTruthy();
    expect(within(dialog).getByText("No open deals are expected to close this month.")).toBeTruthy();
    expect(within(dialog).queryByTestId("aira-block-table")).toBeNull();
    // The old, colder line is gone.
    expect(within(dialog).queryByText(/AI could not finish/)).toBeNull();
  });

  it.each([
    ["busy", "the AI service was busy"],
    ["slow", "the AI service took too long"],
    ["limit", "the AI service has reached its usage limit for now"],
    ["error", "the AI service had a problem"],
  ] as const)("wording for %s", async (reason, words) => {
    stubFetch([answer(fallbackAnswer(reason))]);
    renderAssistant();
    const dialog = await openAndAsk("Which deals close this month?");
    expect(await within(dialog).findByText(new RegExp(`^I could not finish that one, ${words}\\. Here is what I found:$`))).toBeTruthy();
  });

  it("Try again removes the fallback answer and sends the same question again", async () => {
    const calls = stubFetch([answer(fallbackAnswer("busy")), answer({ data: { ...base, reply: "No open deals are expected to close this month." } })]);
    renderAssistant();
    const dialog = await openAndAsk("Which deals close this month?");
    const tryAgain = await within(dialog).findByRole("button", { name: /Try again/ });
    expect(tryAgain.textContent).toContain(TRY_AGAIN_LABEL);

    fireEvent.click(tryAgain);

    await waitFor(() => expect(assistantCalls(calls)).toHaveLength(2));
    const [first, second] = assistantCalls(calls);
    expect(second!.body).toEqual(first!.body);
    expect(second!.body).toEqual({ messages: [{ role: "user", content: "Which deals close this month?" }] });
    await waitFor(() => expect(within(dialog).queryByText(/the AI service was busy/)).toBeNull());
    expect(await within(dialog).findByText("No open deals are expected to close this month.")).toBeTruthy();
    // One question, one answer: the question is not repeated in the conversation.
    expect(within(dialog).getAllByText("Which deals close this month?")).toHaveLength(1);
    expect(within(dialog).queryByRole("button", { name: /Try again/ })).toBeNull();
  });

  it("no Try again after a usage limit, nor under a normal answer", async () => {
    stubFetch([answer(fallbackAnswer("limit")), answer({ data: { ...base, reply: "All good." } })]);
    renderAssistant();
    const dialog = await openAndAsk("Which deals close this month?");
    await within(dialog).findByText(/reached its usage limit/);
    expect(within(dialog).queryByRole("button", { name: /Try again/ })).toBeNull();
  });

  it("Try again shows only under the latest answer", async () => {
    stubFetch([answer(fallbackAnswer("slow")), answer({ data: { ...base, reply: "All good." } })]);
    renderAssistant();
    const dialog = await openAndAsk("Which deals close this month?");
    await within(dialog).findByRole("button", { name: /Try again/ });
    const input = within(dialog).getByRole("textbox", { name: "Your question" });
    fireEvent.change(input, { target: { value: "Anything else?" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await within(dialog).findByText("All good.");
    expect(within(dialog).queryByRole("button", { name: /Try again/ })).toBeNull();
  });
});

describe("empty displays are never drawn (D186)", () => {
  it("blockHasData and the block view", () => {
    const chart = { kind: "chart", chart: "bar", title: "T", valueLabel: "V", categoryLabel: "C", unit: "count", note: null } as const;
    expect(blockHasData(null)).toBe(false);
    expect(blockHasData(EMPTY_TABLE as never)).toBe(false);
    expect(blockHasData({ ...chart, points: [{ label: "A", value: 1, display: "1" }] })).toBe(false);
    expect(blockHasData({ ...chart, points: [{ label: "A", value: 1, display: "1" }, { label: "B", value: 2, display: "2" }] })).toBe(true);
    const { container } = render(<AssistantBlockView block={EMPTY_TABLE as never} onNavigate={() => {}} reducedMotion />);
    expect(container.innerHTML).toBe("");
  });

  it("canTryAgain", () => {
    expect(canTryAgain({ fallback: true, fallbackReason: "busy" })).toBe(true);
    expect(canTryAgain({ fallback: true, fallbackReason: "slow" })).toBe(true);
    expect(canTryAgain({ fallback: true, fallbackReason: "error" })).toBe(true);
    expect(canTryAgain({ fallback: true, fallbackReason: "limit" })).toBe(false);
    expect(canTryAgain({ fallback: false, fallbackReason: null })).toBe(false);
  });
});
