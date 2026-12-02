import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { AskAiPanel } from "@/components/ai/ask-ai-panel";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const ANSWER = {
  data: {
    reply: "Two deals close this month:\n- Acme rollout\n- Beta upgrade",
    links: [
      { type: "deal", id: "d1", label: "Acme rollout" },
      { type: "deal", id: "d2", label: "Beta upgrade" },
    ],
    toolsUsed: ["list_deals"],
    fallback: false,
  },
};

interface Stub {
  enabled?: boolean;
  assistant?: boolean;
  permissions?: string[];
  replies?: (() => Promise<Response>)[];
}

function stubFetch(options: Stub = {}) {
  const { enabled = true, assistant = true, permissions = ["ai:use"], replies = [() => Promise.resolve(jsonResponse(200, ANSWER))] } = options;
  const calls: { url: string; body: unknown }[] = [];
  const queue = [...replies];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith("/auth/me")) {
        return Promise.resolve(
          jsonResponse(200, { data: { user: { id: "u1", email: "a@b.c", name: "A", role: "STAFF" }, organization: { name: "Org", timezone: "Asia/Kolkata", currency: "INR" }, permissions } }),
        );
      }
      if (url.endsWith("/ai/status")) return Promise.resolve(jsonResponse(200, { data: { enabled, features: { followUp: true, leadScore: true, assistant } } }));
      if (url.endsWith("/ai/assistant")) return (queue.length > 1 ? queue.shift()! : queue[0]!)();
      return Promise.resolve(jsonResponse(200, { data: [] }));
    }),
  );
  return calls;
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AskAiPanel />
    </QueryClientProvider>,
  );
}

async function openPanel() {
  fireEvent.click(await screen.findByRole("button", { name: "Ask AI" }));
  return screen.findByRole("dialog");
}

const assistantCalls = (calls: { url: string; body: unknown }[]) => calls.filter((call) => call.url.endsWith("/ai/assistant"));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Ask AI panel", () => {
  it("is hidden when AI is off, the assistant has not shipped, or the user lacks ai:use", async () => {
    for (const stub of [{ enabled: false }, { assistant: false }, { permissions: ["leads:read"] }]) {
      stubFetch(stub);
      const { unmount } = renderPanel();
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(screen.queryByRole("button", { name: "Ask AI" })).toBeNull();
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it("opens with starter questions, the read-only line and the disclaimer; the input has focus", async () => {
    stubFetch();
    renderPanel();
    const dialog = await openPanel();
    expect(within(dialog).getByText(/Read-only/)).toBeTruthy();
    expect(within(dialog).getByText(/AI-generated, please review/)).toBeTruthy();
    const starters = within(within(dialog).getByRole("list", { name: "Suggested questions: Your data" })).getAllByRole("button");
    expect(starters.length).toBeGreaterThanOrEqual(4);
    const howTo = within(within(dialog).getByRole("list", { name: "Suggested questions: How to" })).getAllByRole("button");
    expect(howTo.map((button) => button.textContent)).toEqual(["How do I convert a lead?", "What is the Reports module for?"]);
    expect(document.activeElement).toBe(within(dialog).getByRole("textbox", { name: "Your question" }));
  });

  it("a starter question sends, shows the thinking state, then the answer with record chips and sources", async () => {
    let resolve!: (response: Response) => void;
    const calls = stubFetch({ replies: [() => new Promise<Response>((r) => (resolve = r))] });
    renderPanel();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));

    expect(await within(dialog).findByTestId("assistant-thinking")).toBeTruthy();
    expect(within(dialog).getByRole("status").textContent).toMatch(/Looking through your CRM/);
    expect(within(dialog).getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    resolve(jsonResponse(200, ANSWER));

    const log = await within(dialog).findByRole("log", { name: "Conversation" });
    await within(log).findByText("Acme rollout", { selector: "li" });
    expect(within(log).getByText("You asked:", { exact: false })).toBeTruthy();
    const chips = within(within(log).getByRole("list", { name: "Records in this answer" })).getAllByRole("link");
    expect(chips.map((chip) => chip.getAttribute("href"))).toEqual(["/deals/d1", "/deals/d2"]);
    expect(within(log).getByText("Based on: Deals")).toBeTruthy();
    expect(within(dialog).queryByTestId("assistant-thinking")).toBeNull();
    expect(assistantCalls(calls)[0]!.body).toEqual({ messages: [{ role: "user", content: "Which deals close this month?" }] });
  });

  it("Enter sends, Shift+Enter does not; follow-up questions carry the earlier turns", async () => {
    const calls = stubFetch();
    renderPanel();
    const dialog = await openPanel();
    const input = within(dialog).getByRole("textbox", { name: "Your question" });

    fireEvent.change(input, { target: { value: "First question" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(assistantCalls(calls)).toHaveLength(0);
    fireEvent.keyDown(input, { key: "Enter" });
    await within(dialog).findByText("Based on: Deals");
    expect((input as HTMLTextAreaElement).value).toBe("");

    fireEvent.change(input, { target: { value: "And next month?" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(assistantCalls(calls)).toHaveLength(2));
    expect(assistantCalls(calls)[1]!.body).toEqual({
      messages: [
        { role: "user", content: "First question" },
        { role: "assistant", content: ANSWER.data.reply },
        { role: "user", content: "And next month?" },
      ],
    });
  });

  it("shows the friendly limit, busy and off messages, and Retry sends the same question again", async () => {
    const error = (status: number, code: string, message: string) => () => Promise.resolve(jsonResponse(status, { error: { code, message } }));
    const calls = stubFetch({
      replies: [
        error(429, "AI_RATE_LIMITED", "x"),
        error(429, "AI_ORG_BUSY", "x"),
        error(503, "AI_DISABLED", "x"),
        () => Promise.resolve(jsonResponse(200, ANSWER)),
      ],
    });
    renderPanel();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "What's overdue for me?" }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain("You've reached the AI limit for now. Try again later.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toContain("AI is busy. Try again in a minute."));
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toContain("AI features are turned off."));
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await within(dialog).findByText("Based on: Deals");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    const bodies = assistantCalls(calls).map((call) => JSON.stringify(call.body));
    expect(new Set(bodies).size).toBe(1);
  });

  it("a how-to starter sends that question; an answer with no records shows no chips or sources", async () => {
    const calls = stubFetch({
      replies: [() => Promise.resolve(jsonResponse(200, { data: { reply: "1. Set the lead to Qualified.\n2. Click Convert.", links: [], toolsUsed: [], fallback: false } }))],
    });
    renderPanel();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "How do I convert a lead?" }));
    const log = await within(dialog).findByRole("log", { name: "Conversation" });
    await within(log).findByText("Click Convert.");
    expect(within(log).queryByRole("list", { name: "Records in this answer" })).toBeNull();
    expect(within(log).queryByText(/Based on/)).toBeNull();
    expect(assistantCalls(calls)[0]!.body).toEqual({ messages: [{ role: "user", content: "How do I convert a lead?" }] });
  });

  it("marks an answer our server wrote from the tool results", async () => {
    stubFetch({ replies: [() => Promise.resolve(jsonResponse(200, { data: { ...ANSWER.data, fallback: true } }))] });
    renderPanel();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));
    expect(await within(dialog).findByText(/AI could not finish/)).toBeTruthy();
  });

  it("Copy copies the answer; New chat clears the conversation", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    stubFetch();
    renderPanel();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));
    await within(dialog).findByText("Based on: Deals");

    fireEvent.click(within(dialog).getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(ANSWER.data.reply));
    expect(toast.success).toHaveBeenCalledWith("Answer copied.");

    fireEvent.click(within(dialog).getByRole("button", { name: "New chat" }));
    expect(within(dialog).queryByRole("log")).toBeNull();
    expect(within(dialog).getByRole("list", { name: "Suggested questions: Your data" })).toBeTruthy();
  });

  it("closes with Esc and keeps the conversation for the next open", async () => {
    stubFetch();
    renderPanel();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));
    await within(dialog).findByText("Based on: Deals");

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const reopened = await openPanel();
    expect(within(reopened).getByText("Based on: Deals")).toBeTruthy();
  });

  it("caps the question at 1,000 characters and shows the count near the limit", async () => {
    stubFetch();
    renderPanel();
    const dialog = await openPanel();
    const input = within(dialog).getByRole("textbox", { name: "Your question" }) as HTMLTextAreaElement;
    expect(input.maxLength).toBe(1000);
    fireEvent.change(input, { target: { value: "x".repeat(850) } });
    expect(within(dialog).getByText("850/1000")).toBeTruthy();
  });
});
