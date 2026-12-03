import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AI_ASSISTANT_NAME } from "@growspark/shared";
import { AiraAssistant } from "@/components/ai/aira-assistant";
import { COPIED_MS } from "@/components/ai/aira-conversation";
import { ASK_LABEL, ASSISTANT_GREETING, WELCOME_SEEN_KEY } from "@/lib/assistant-presentation";
import { WELCOME_DELAY_MS } from "@/components/ai/aira-launcher";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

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

const LEAD_ID = "3f2b8c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b";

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
          jsonResponse(200, { data: { user: { id: "u1", email: "a@b.c", name: "Priya Shah", role: "STAFF" }, organization: { name: "Org", timezone: "Asia/Kolkata", currency: "INR" }, permissions } }),
        );
      }
      if (url.endsWith("/ai/status")) return Promise.resolve(jsonResponse(200, { data: { enabled, features: { followUp: true, leadScore: true, assistant } } }));
      if (url.endsWith("/ai/assistant")) return (queue.length > 1 ? queue.shift()! : queue[0]!)();
      return Promise.resolve(jsonResponse(200, { data: [] }));
    }),
  );
  return calls;
}

function renderAssistant() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AiraAssistant />
    </QueryClientProvider>,
  );
}

const topBarButton = () => screen.findByTestId("aira-topbar-button");
const launcher = () => screen.findByTestId("aira-launcher");

async function openPanel() {
  fireEvent.click(await topBarButton());
  return screen.findByRole("dialog");
}

const assistantCalls = (calls: { url: string; body: unknown }[]) => calls.filter((call) => call.url.endsWith("/ai/assistant"));

function setReducedMotion(reduce: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

beforeAll(() => {
  // Radix tooltips measure their trigger; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  nav.pathname = "/";
  window.localStorage.setItem(WELCOME_SEEN_KEY, "1");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("assistant: visibility, launcher and shortcut", () => {
  it("the button and the launcher are hidden when AI is off, the assistant flag is off, or the user lacks ai:use", async () => {
    for (const stub of [{ enabled: false }, { assistant: false }, { permissions: ["leads:read"] }]) {
      stubFetch(stub);
      const { unmount } = renderAssistant();
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(screen.queryByTestId("aira-topbar-button")).toBeNull();
      expect(screen.queryByTestId("aira-launcher")).toBeNull();
      expect(screen.queryByRole("button", { name: ASK_LABEL })).toBeNull();
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it("both buttons read the name constant, expose aria-expanded, and the launcher hides while the panel is open", async () => {
    stubFetch();
    renderAssistant();
    const button = await topBarButton();
    const floating = await launcher();
    expect(button.getAttribute("aria-label")).toBe(`Ask ${AI_ASSISTANT_NAME}`);
    expect(floating.getAttribute("aria-label")).toBe(`Ask ${AI_ASSISTANT_NAME}`);
    expect(floating.getAttribute("aria-expanded")).toBe("false");
    const dock = screen.getByTestId("aira-dock");
    expect(dock.className).toContain("print:hidden");

    fireEvent.click(floating);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { level: 2 }).textContent).toBe(`${AI_ASSISTANT_NAME} AI`);
    expect(dock.hidden).toBe(true);
    expect(floating.getAttribute("aria-expanded")).toBe("true");

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(dock.hidden).toBe(false);
  });

  it("the launcher and the top-bar button open the same panel with one conversation", async () => {
    stubFetch();
    renderAssistant();
    fireEvent.click(await launcher());
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));
    await within(dialog).findByText("Sources: Deals");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const reopened = await openPanel();
    expect(within(reopened).getByText("Sources: Deals")).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("Ctrl+J toggles the panel (also from inside its own input) but not while typing in another field", async () => {
    stubFetch();
    renderAssistant();
    await launcher();

    const other = document.createElement("input");
    document.body.appendChild(other);
    fireEvent.keyDown(other, { key: "j", ctrlKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    other.remove();

    fireEvent.keyDown(document.body, { key: "j", ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.keyDown(document.body, { key: "j", ctrlKey: true });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Ctrl\+J to toggle/)).toBeTruthy();

    fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "Your question" }), { key: "j", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("Cmd+J on a Mac (and the hint says so)", async () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    stubFetch();
    renderAssistant();
    await launcher();
    fireEvent.keyDown(document.body, { key: "j", ctrlKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(document.body, { key: "j", metaKey: true });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/⌘J to toggle/)).toBeTruthy();
    platform.mockRestore();
  });

  it("the welcome card's chip opens the panel and sends its question; the card never opens the panel by itself", async () => {
    window.localStorage.removeItem(WELCOME_SEEN_KEY);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = stubFetch();
    renderAssistant();
    await launcher();
    await act(async () => {
      vi.advanceTimersByTime(WELCOME_DELAY_MS);
    });
    const card = await screen.findByTestId("aira-welcome");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "What's overdue for me?" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Sources: Deals");
    expect(assistantCalls(calls)[0]!.body).toEqual({ messages: [{ role: "user", content: "What's overdue for me?" }] });
    expect(screen.queryByTestId("aira-welcome")).toBeNull();
  });

  it("reduced motion: no animation classes on the launcher, the marks, the panel, the cards or the waiting skeleton", async () => {
    setReducedMotion(true);
    let resolve!: (response: Response) => void;
    stubFetch({ replies: [() => new Promise<Response>((r) => (resolve = r))] });
    renderAssistant();
    const floating = await launcher();
    expect(floating.className).not.toMatch(/transition|translate/);
    expect(screen.getByTestId("aira-dock").className).not.toContain("gs-aira-launcher-enter");

    const dialog = await openPanel();
    expect(dialog.className).not.toContain("gs-aira-panel");
    const card = within(dialog).getByRole("button", { name: "Which deals close this month?" });
    expect(card.className).not.toMatch(/translate|transition/);
    fireEvent.click(card);
    expect(await within(dialog).findByTestId("assistant-thinking")).toBeTruthy();
    expect(within(dialog).queryByTestId("assistant-shimmer")).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/gs-aira-blink|gs-aira-glance|gs-aira-tilt|gs-aira-dot|gs-aira-radar/);
    // Thinking is still visible without motion: the straight mouth, and still dots.
    expect(within(dialog).getByTestId("aira-header-mark").querySelector(".gs-aira-mouth")!.getAttribute("d")).toBe("M21 33.5 L27 33.5");
    expect(within(dialog).getByTestId("aira-header-working").textContent).toBe(`${AI_ASSISTANT_NAME} is working on it`);
    resolve(jsonResponse(200, ANSWER));
    await within(dialog).findByText("Sources: Deals");
  });

  it("with motion allowed, the launcher rises in and the panel slides", async () => {
    setReducedMotion(false);
    stubFetch();
    renderAssistant();
    await launcher();
    expect(screen.getByTestId("aira-dock").className).toContain("gs-aira-launcher-enter");
    const dialog = await openPanel();
    expect(dialog.className).toContain("gs-aira-panel");
  });
});

describe("assistant: the mascot in every place (D153, D154)", () => {
  const blinks = (mark: Element) => mark.querySelector(".gs-aira-blink") !== null;

  it("top bar (static), launcher, panel header and empty state (blinking)", async () => {
    setReducedMotion(false);
    stubFetch();
    renderAssistant();
    const topBarMark = await screen.findByTestId("aira-topbar-mark");
    expect(blinks(topBarMark)).toBe(false);
    expect(topBarMark.getAttribute("width")).toBe("20");
    expect(blinks(screen.getByTestId("aira-launcher-mark"))).toBe(true);
    expect(screen.queryByTestId("aira-topbar-button")!.querySelector(".lucide-sparkles")).toBeNull();

    const dialog = await openPanel();
    const header = within(dialog).getByTestId("aira-header-mark");
    expect(header.getAttribute("width")).toBe("32");
    expect(blinks(header)).toBe(true);
    const empty = within(dialog).getByTestId("aira-empty-mark");
    expect(empty.getAttribute("width")).toBe("104");
    expect(empty.getAttribute("stroke-width")).toBe("1.5");
    expect(blinks(empty)).toBe(true);
  });

  it("while a question loads: the header mark and the skeleton's avatar think; the answer's avatar is static", async () => {
    setReducedMotion(false);
    let resolve!: (response: Response) => void;
    stubFetch({ replies: [() => new Promise<Response>((r) => (resolve = r))] });
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));
    await within(dialog).findByTestId("assistant-thinking");

    const header = within(dialog).getByTestId("aira-header-mark");
    expect(header.getAttribute("data-state")).toBe("thinking");
    expect(header.querySelector(".gs-aira-tilt")).not.toBeNull();
    expect(header.querySelector(".gs-aira-glance")).not.toBeNull();
    expect(header.querySelector(".gs-aira-mouth")!.getAttribute("d")).toBe("M21 33.5 L27 33.5");
    expect(blinks(header)).toBe(false);
    // Next to the header mark: the working line with its dots, in place of the subtitle (still there for screen readers).
    const working = within(dialog).getByTestId("aira-header-working");
    expect(working.textContent).toBe(`${AI_ASSISTANT_NAME} is working on it`);
    expect(working.querySelectorAll(".gs-aira-dot")).toHaveLength(3);
    expect(within(dialog).getByText("Insights, answers and tasks").className).toContain("sr-only");

    const thinking = within(dialog).getByTestId("aira-thinking-mark");
    expect(thinking.getAttribute("width")).toBe("32");
    expect(thinking.querySelector(".gs-aira-tilt")).not.toBeNull();
    expect(thinking.querySelector(".gs-aira-glance")).not.toBeNull();
    const status = within(dialog).getByRole("status");
    expect(status.textContent).toBe(`${AI_ASSISTANT_NAME} is working on it`);
    expect(status.querySelectorAll(".gs-aira-dot")).toHaveLength(3);

    resolve(jsonResponse(200, ANSWER));
    await within(dialog).findByText("Sources: Deals");
    expect(within(dialog).getByTestId("aira-header-mark").getAttribute("data-state")).toBe("idle");
    expect(within(dialog).queryByTestId("aira-header-working")).toBeNull();
    const avatar = within(dialog).getByTestId("aira-avatar-mark");
    expect(avatar.getAttribute("width")).toBe("24");
    expect(avatar.querySelector(".gs-aira-blink, .gs-aira-glance")).toBeNull();
  });
});

describe("assistant: starters by page (D150)", () => {
  it.each([
    ["/leads", "Which leads need attention today?"],
    ["/deals", "Which deals close this month?"],
    ["/tasks", "What's overdue for me?"],
    ["/reports", "How much revenue did we win last quarter?"],
    ["/", "What's overdue for me?"],
  ])("on %s the first data starter is %s", async (path, question) => {
    nav.pathname = path;
    stubFetch();
    renderAssistant();
    const dialog = await openPanel();
    const cards = within(within(dialog).getByRole("list", { name: "Suggested questions: Your data" })).getAllByRole("button");
    expect(cards[0]!.textContent).toBe(question);
    expect(cards).toHaveLength(4);
    expect(new Set(cards.map((card) => card.textContent)).size).toBe(4);
  });

  it("on a lead page: 'Catch me up on this lead', and the request carries only the record type and id", async () => {
    nav.pathname = `/leads/${LEAD_ID}`;
    const calls = stubFetch();
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Catch me up on this lead" }));
    await within(dialog).findByText("Sources: Deals");
    expect(assistantCalls(calls)[0]!.body).toEqual({
      messages: [{ role: "user", content: "Catch me up on this lead" }],
      context: { recordType: "lead", recordId: LEAD_ID },
    });
  });

  it("on a deal page: 'Catch me up on this deal' and a task starter; on /leads/import there is no record context", async () => {
    nav.pathname = `/deals/${LEAD_ID}`;
    stubFetch();
    const { unmount } = renderAssistant();
    let dialog = await openPanel();
    expect(within(dialog).getByRole("button", { name: "Catch me up on this deal" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Add a follow-up task for tomorrow" })).toBeTruthy();
    unmount();

    nav.pathname = "/leads/import";
    const calls = stubFetch();
    renderAssistant();
    dialog = await openPanel();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Which leads need attention today?" })[0]!);
    await within(dialog).findByText("Sources: Deals");
    expect(assistantCalls(calls)[0]!.body).toEqual({ messages: [{ role: "user", content: "Which leads need attention today?" }] });
  });
});

describe("assistant panel", () => {
  it("opens with a greeting by first name, the subtitle, the introduction, both starter groups and the disclaimer; the input has focus", async () => {
    stubFetch();
    renderAssistant();
    const dialog = await openPanel();
    expect(within(dialog).getByRole("heading", { name: `Hi Priya, I'm ${AI_ASSISTANT_NAME}` })).toBeTruthy();
    expect(within(dialog).getByText("Insights, answers and tasks")).toBeTruthy();
    expect(within(dialog).getByText(ASSISTANT_GREETING)).toBeTruthy();
    expect(within(dialog).queryByTestId("aira-header-working")).toBeNull();
    expect(within(dialog).getByText("AI-generated, please review.")).toBeTruthy();
    const howTo = within(within(dialog).getByRole("list", { name: "Suggested questions: How to use the CRM" })).getAllByRole("button");
    expect(howTo.map((button) => button.textContent)).toEqual(["How do I convert a lead?", "What is the Reports module for?"]);
    const input = within(dialog).getByRole("textbox", { name: "Your question" });
    expect(input.getAttribute("placeholder")).toBe(`Ask ${AI_ASSISTANT_NAME} about your CRM…`);
    expect(document.activeElement).toBe(input);
  });

  it("a starter sends, shows the skeleton and the working line, then the answer with record chips and sources", async () => {
    let resolve!: (response: Response) => void;
    const calls = stubFetch({ replies: [() => new Promise<Response>((r) => (resolve = r))] });
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));

    expect(await within(dialog).findByTestId("assistant-thinking")).toBeTruthy();
    expect(within(dialog).getAllByTestId("assistant-shimmer")).toHaveLength(3);
    expect(within(dialog).getByRole("status").textContent).toBe(`${AI_ASSISTANT_NAME} is working on it`);
    expect(within(dialog).getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    resolve(jsonResponse(200, ANSWER));

    const log = await within(dialog).findByRole("log", { name: "Conversation" });
    await within(log).findByText("Acme rollout", { selector: "li" });
    expect(within(log).getByText("You asked:", { exact: false })).toBeTruthy();
    const chips = within(within(log).getByRole("list", { name: "Records in this answer" })).getAllByRole("link");
    expect(chips.map((chip) => chip.getAttribute("href"))).toEqual(["/deals/d1", "/deals/d2"]);
    expect(chips[0]!.getAttribute("data-type")).toBe("deal");
    expect(within(log).getByText("Sources: Deals")).toBeTruthy();
    expect(within(dialog).queryByTestId("assistant-thinking")).toBeNull();
    expect(assistantCalls(calls)[0]!.body).toEqual({ messages: [{ role: "user", content: "Which deals close this month?" }] });
  });

  it("Enter sends, Shift+Enter does not; follow-up questions carry the earlier turns", async () => {
    const calls = stubFetch();
    renderAssistant();
    const dialog = await openPanel();
    const input = within(dialog).getByRole("textbox", { name: "Your question" });

    fireEvent.change(input, { target: { value: "First question" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(assistantCalls(calls)).toHaveLength(0);
    fireEvent.keyDown(input, { key: "Enter" });
    await within(dialog).findByText("Sources: Deals");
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

  it("renders bold, bullets and numbered steps, and shows HTML from the model as text, never as markup", async () => {
    const reply = 'To convert:\n1. Set the lead to **Qualified**.\n2. Click Convert.\nNote: <b>bold</b> <img src=x onerror="alert(1)"> <script>alert(2)</script>';
    stubFetch({ replies: [() => Promise.resolve(jsonResponse(200, { data: { reply, links: [], toolsUsed: [], fallback: false } }))] });
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "How do I convert a lead?" }));
    const log = await within(dialog).findByRole("log", { name: "Conversation" });
    await within(log).findByText("Click Convert.");
    const steps = log.querySelector("ol ol, li ol");
    expect(steps?.tagName).toBe("OL");
    expect(within(log).getByText("Qualified").tagName).toBe("STRONG");
    expect(within(log).getByText(/<b>bold<\/b>/).textContent).toContain('<img src=x onerror="alert(1)">');
    expect(log.querySelector("b, img, script")).toBeNull();
    // No records, no tools: no chips, no sources line.
    expect(within(log).queryByRole("list", { name: "Records in this answer" })).toBeNull();
    expect(within(log).queryByText(/Sources:/)).toBeNull();
  });

  it("Copy turns into 'Copied' for a moment; New chat clears the conversation", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    stubFetch();
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));
    await within(dialog).findByText("Sources: Deals");

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy answer" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(ANSWER.data.reply));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Copied" }).textContent).toContain("Copied"));
    await act(async () => {
      vi.advanceTimersByTime(COPIED_MS + 50);
    });
    expect(within(dialog).getByRole("button", { name: "Copy answer" })).toBeTruthy();
    vi.useRealTimers();

    fireEvent.click(within(dialog).getByRole("button", { name: "New chat" }));
    expect(within(dialog).queryByRole("log")).toBeNull();
    expect(within(dialog).getByRole("list", { name: "Suggested questions: Your data" })).toBeTruthy();
  });

  it("'Jump to latest' appears only when the reader has scrolled up, and takes them back", async () => {
    stubFetch();
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));
    await within(dialog).findByText("Sources: Deals");
    expect(within(dialog).queryByRole("button", { name: "Jump to latest" })).toBeNull();

    const scroller = within(dialog).getByTestId("aira-scroll");
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 300 });
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    const jump = await within(dialog).findByRole("button", { name: "Jump to latest" });

    fireEvent.click(jump);
    expect(scroller.scrollTop).toBe(1000);
    expect(within(dialog).queryByRole("button", { name: "Jump to latest" })).toBeNull();

    // Scrolled to the end by hand: no button either.
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    await within(dialog).findByRole("button", { name: "Jump to latest" });
    scroller.scrollTop = 700;
    fireEvent.scroll(scroller);
    expect(within(dialog).queryByRole("button", { name: "Jump to latest" })).toBeNull();
  });

  it("error cards: limit and busy offer Retry, AI off does not, and a network failure says so", async () => {
    const error = (status: number, code: string, message: string) => () => Promise.resolve(jsonResponse(status, { error: { code, message } }));
    const calls = stubFetch({
      replies: [
        error(429, "AI_RATE_LIMITED", "x"),
        error(429, "AI_ORG_BUSY", "x"),
        () => Promise.reject(new TypeError("Failed to fetch")),
        () => Promise.resolve(jsonResponse(200, ANSWER)),
        error(503, "AI_DISABLED", "x"),
      ],
    });
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "What's overdue for me?" }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain("You've reached the AI limit for now. Try again later.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toContain("AI is busy. Try again in a minute."));
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toContain("Couldn't reach the server. Check your connection and try again."));
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await within(dialog).findByText("Sources: Deals");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    const bodies = assistantCalls(calls).map((call) => JSON.stringify(call.body));
    expect(new Set(bodies).size).toBe(1);

    const input = within(dialog).getByRole("textbox", { name: "Your question" });
    fireEvent.change(input, { target: { value: "Anything else?" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toContain("AI features are turned off."));
    expect(within(dialog).queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("an answer our server wrote from the tool results offers Try again (D186)", async () => {
    stubFetch({ replies: [() => Promise.resolve(jsonResponse(200, { data: { ...ANSWER.data, fallback: true, fallbackReason: "busy" } }))] });
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));
    expect(await within(dialog).findByTestId("aira-try-again")).toBeTruthy();
  });

  it("closes with Esc and keeps the conversation for the next open; focus returns to the button that opened it", async () => {
    stubFetch();
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Which deals close this month?" }));
    await within(dialog).findByText("Sources: Deals");

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("aira-topbar-button")));
    const reopened = await openPanel();
    expect(within(reopened).getByText("Sources: Deals")).toBeTruthy();
  });

  it("caps the question at 1,000 characters and shows the count only near the limit", async () => {
    stubFetch();
    renderAssistant();
    const dialog = await openPanel();
    const input = within(dialog).getByRole("textbox", { name: "Your question" }) as HTMLTextAreaElement;
    expect(input.maxLength).toBe(1000);
    fireEvent.change(input, { target: { value: "x".repeat(700) } });
    expect(within(dialog).queryByText("700/1000")).toBeNull();
    fireEvent.change(input, { target: { value: "x".repeat(850) } });
    expect(within(dialog).getByText("850/1000")).toBeTruthy();
  });
});
