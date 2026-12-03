import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AiraAssistant } from "@/components/ai/aira-assistant";
import { DUPLICATE_PROMPT, TASK_TRUST_LINE } from "@/components/ai/aira-task-card";
import { WELCOME_SEEN_KEY } from "@/lib/assistant-presentation";
import { VOICE_LANGUAGE_KEY } from "@/lib/voice-input";

/**
 * The assistant upgrade in the panel (D178-D183): one table or chart per
 * answer, follow-up chips, the task card that saves only on "Create task",
 * thumbs up/down, voice input, and truthful copy. fetch is stubbed; no
 * request reaches the API.
 */

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const LEAD_ID = "3f2b8c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b";

function jsonResponse(status: number, body: unknown) {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const base = { links: [], toolsUsed: ["list_deals"], fallback: false, block: null, followUps: [], action: null };

const TABLE_ANSWER = {
  data: {
    ...base,
    reply: "You have 12 open deals; here are the first 10.",
    block: {
      kind: "table",
      title: "Open deals",
      columns: [
        { key: "deal", label: "Deal", align: "start" },
        { key: "value", label: "Value", align: "end" },
      ],
      rows: [
        { cells: ["Acme rollout", "₹ 2,50,000.00"], link: { type: "deal", id: "d1", label: "Acme rollout" } },
        { cells: ["Beta upgrade", "₹ 90,000.00"], link: { type: "deal", id: "d2", label: "Beta upgrade" } },
      ],
      note: "Showing 2 of 12 deals.",
    },
    followUps: ["Which deals close this month?", "Show overdue tasks"],
  },
};

const CHART = {
  kind: "chart",
  chart: "bar",
  title: "Open pipeline value by stage",
  valueLabel: "Value",
  categoryLabel: "Stage",
  unit: "money",
  points: [
    { label: "Qualification", value: 250000, display: "₹ 2,50,000.00" },
    { label: "Proposal", value: 100000.5, display: "₹ 1,00,000.50" },
    { label: "Negotiation", value: 0, display: "₹ 0.00" },
  ],
  note: null,
};

const LINE = {
  ...CHART,
  chart: "line",
  title: "Won revenue by month",
  categoryLabel: "Month",
  points: [
    { label: "Oct 2026", value: 50000, display: "₹ 50,000.00" },
    { label: "Nov 2026", value: 70000, display: "₹ 70,000.00" },
  ],
};

const TASK_ANSWER = {
  data: {
    ...base,
    toolsUsed: ["propose_task"],
    reply: "I prepared a task for tomorrow. Check the card, then click Create task.",
    action: {
      kind: "task",
      title: "Follow up on the proposal",
      date: "2099-12-04",
      time: "10:00",
      dueAt: "2099-12-04T04:30:00.000Z",
      timeZone: "Asia/Kolkata",
      record: { type: "lead", id: LEAD_ID, label: "Meera Iyer" },
    },
  },
};

type Reply = () => Promise<Response>;
interface Call {
  url: string;
  method: string;
  body: unknown;
}

function stubFetch(answers: Reply[], other: { activities?: Reply; activitiesList?: Reply; feedback?: Reply } = {}) {
  const calls: Call[] = [];
  const queue = [...answers];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith("/auth/me")) {
        return Promise.resolve(
          jsonResponse(200, {
            data: { user: { id: "u1", email: "a@b.c", name: "Priya Shah", role: "STAFF" }, organization: { name: "Org", timezone: "Asia/Kolkata", currency: "INR" }, permissions: ["ai:use"] },
          }),
        );
      }
      if (url.endsWith("/ai/status")) return Promise.resolve(jsonResponse(200, { data: { enabled: true, features: { followUp: true, leadScore: true, assistant: true } } }));
      if (url.endsWith("/ai/assistant")) return (queue.length > 1 ? queue.shift()! : queue[0]!)();
      if (url.endsWith("/ai/assistant/feedback")) return (other.feedback ?? (() => Promise.resolve(jsonResponse(204, null))))();
      if (url.endsWith("/activities") && init?.method === "POST") return (other.activities ?? (() => Promise.resolve(jsonResponse(201, { data: { id: "t1" } }))))();
      if (url.includes("/activities?") && other.activitiesList) return other.activitiesList();
      return Promise.resolve(jsonResponse(200, { data: [] }));
    }),
  );
  return calls;
}

const answer = (body: unknown): Reply => () => Promise.resolve(jsonResponse(200, body));
const withBlock = (block: unknown) => answer({ data: { ...base, reply: "Here it is.", block } });

function renderAssistant() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AiraAssistant />
    </QueryClientProvider>,
  );
}

async function openPanel() {
  fireEvent.click(await screen.findByTestId("aira-topbar-button"));
  return screen.findByRole("dialog");
}

async function askQuestion(dialog: HTMLElement, text: string) {
  const input = within(dialog).getByRole("textbox", { name: "Your question" });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
}

const posts = (calls: Call[], suffix: string) => calls.filter((call) => call.method === "POST" && call.url.endsWith(suffix));

function setReducedMotion(reduce: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: reduce && query.includes("prefers-reduced-motion"), media: query, addEventListener: () => {}, removeEventListener: () => {} }),
  });
}

/** A stand-in for the browser's SpeechRecognition. */
class FakeRecognition {
  static instances: FakeRecognition[] = [];
  lang = "";
  continuous = true;
  interimResults = false;
  maxAlternatives = 0;
  started = false;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start() {
    this.started = true;
  }
  stop() {
    this.started = false;
    this.onend?.();
  }
  abort() {
    this.stop();
  }
  hear(text: string, isFinal = false) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] });
  }
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  nav.pathname = "/";
  window.localStorage.setItem(WELCOME_SEEN_KEY, "1");
  FakeRecognition.instances = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.localStorage.clear();
  delete (window as { matchMedia?: unknown }).matchMedia;
  delete (window as { SpeechRecognition?: unknown }).SpeechRecognition;
  delete (window as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
});

describe("rich answers (D178)", () => {
  it("a table: tinted header, real rows with record links, numbers right-aligned, the note", async () => {
    stubFetch([answer(TABLE_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Show my open deals");

    const table = await within(dialog).findByTestId("aira-block-table");
    expect(within(table).getByRole("table", { name: "Open deals" })).toBeTruthy();
    expect(table.querySelector("thead")!.className).toContain("bg-surface-sunken");
    const link = within(table).getByRole("link", { name: /^View deal:\s?Acme rollout$/ });
    expect(link.getAttribute("href")).toBe("/deals/d1");
    const value = within(table).getByText("₹ 90,000.00");
    expect(value.closest("td")!.className).toContain("text-right");
    expect(value.closest("td")!.className).toContain("tabular-nums");
    expect(within(table).getByText("Showing 2 of 12 deals.")).toBeTruthy();
    // Exactly one display per answer.
    expect(within(dialog).queryByTestId("aira-block-chart")).toBeNull();
    // A row link closes the panel, like the record chips.
    fireEvent.click(link);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("a bar chart: one bar per point, labelled with the server's figures; Show data reveals the exact table", async () => {
    stubFetch([withBlock(CHART)]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Chart my pipeline");

    const chart = await within(dialog).findByTestId("aira-block-chart");
    const img = within(chart).getByRole("img");
    expect(img.getAttribute("aria-label")).toBe(
      "Bar chart, Open pipeline value by stage. Qualification: ₹ 2,50,000.00; Proposal: ₹ 1,00,000.50; Negotiation: ₹ 0.00.",
    );
    // A zero has no bar; the others are scaled to the largest.
    const bars = chart.querySelectorAll("[data-testid='aira-bar']");
    expect(bars).toHaveLength(2);
    expect(bars[0]!.getAttribute("width")).toBe("100.00%");
    expect(bars[1]!.getAttribute("width")).toBe("40.00%");
    expect(bars[0]!.getAttribute("fill")).toBe("var(--data-1)");
    expect(bars[0]!.getAttribute("class")).toContain("gs-aira-bar-grow");

    const toggle = within(chart).getByRole("button", { name: "Show data" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    const data = within(chart).getByTestId("aira-chart-data");
    const rows = within(data).getAllByRole("row").slice(1).map((row) => row.textContent);
    expect(rows).toEqual(["Qualification₹ 2,50,000.00", "Proposal₹ 1,00,000.50", "Negotiation₹ 0.00"]);
    expect(within(chart).getByRole("button", { name: "Hide data" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("a line chart draws in; under reduced motion nothing animates", async () => {
    stubFetch([withBlock(LINE)]);
    const { unmount } = renderAssistant();
    let dialog = await openPanel();
    await askQuestion(dialog, "Revenue by month");
    let line = await within(dialog).findByTestId("aira-line");
    expect(line.getAttribute("class")).toContain("gs-aira-line-draw");
    expect(line.getAttribute("stroke")).toBe("var(--data-1)");
    expect(within(dialog).getByTestId("aira-line-chart").getAttribute("aria-label")).toContain("Oct 2026: ₹ 50,000.00; Nov 2026: ₹ 70,000.00");
    unmount();

    setReducedMotion(true);
    stubFetch([withBlock(LINE)]);
    renderAssistant();
    dialog = await openPanel();
    await askQuestion(dialog, "Revenue by month");
    line = await within(dialog).findByTestId("aira-line");
    expect(line.getAttribute("class") ?? "").not.toContain("gs-aira-line-draw");
    expect(dialog.querySelector(".gs-aira-bar-grow, .gs-aira-line-draw, .gs-aira-pop, .gs-aira-listen")).toBeNull();
  });

  it("no block, no display", async () => {
    stubFetch([answer({ data: { ...base, reply: "Nothing to show." } })]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Hi");
    await within(dialog).findByText("Nothing to show.");
    expect(within(dialog).queryByTestId("aira-block-table")).toBeNull();
    expect(within(dialog).queryByTestId("aira-block-chart")).toBeNull();
  });
});

describe("follow-up chips (D178)", () => {
  it("show under the latest answer, send on click, hide while loading and on older answers", async () => {
    let resolveSecond!: (response: Response) => void;
    const calls = stubFetch([answer(TABLE_ANSWER), () => new Promise<Response>((resolve) => (resolveSecond = resolve))]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Show my open deals");

    const chips = await within(dialog).findByRole("list", { name: "Suggested follow-up questions" });
    expect(within(chips).getAllByRole("button").map((button) => button.textContent)).toEqual(["Which deals close this month?", "Show overdue tasks"]);
    fireEvent.click(within(chips).getByRole("button", { name: "Show overdue tasks" }));

    // Sent as a normal question; the chips go away while it loads.
    await waitFor(() => expect(posts(calls, "/ai/assistant")).toHaveLength(2));
    expect((posts(calls, "/ai/assistant")[1]!.body as { messages: { content: string }[] }).messages.at(-1)).toEqual({ role: "user", content: "Show overdue tasks" });
    expect(within(dialog).queryByRole("list", { name: "Suggested follow-up questions" })).toBeNull();

    await act(async () => resolveSecond(jsonResponse(200, { data: { ...base, reply: "No overdue tasks." } })));
    await within(dialog).findByText("No overdue tasks.");
    // The older answer's chips do not come back.
    expect(within(dialog).queryByRole("list", { name: "Suggested follow-up questions" })).toBeNull();
  });

  it("never on an error card", async () => {
    stubFetch([answer(TABLE_ANSWER), () => Promise.resolve(jsonResponse(503, { error: { code: "AI_PROVIDER_BUSY", message: "Busy" } }))]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Show my open deals");
    await within(dialog).findByRole("list", { name: "Suggested follow-up questions" });
    await askQuestion(dialog, "And lost ones?");
    await within(dialog).findByRole("alert");
    expect(within(dialog).queryByRole("list", { name: "Suggested follow-up questions" })).toBeNull();
  });
});

describe("task card (D179)", () => {
  it("shows the proposal with the trust line; nothing is sent until Create task, then the activities API is called once", async () => {
    nav.pathname = `/leads/${LEAD_ID}`;
    const calls = stubFetch([answer(TASK_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Add a follow-up task for tomorrow");

    const card = await within(dialog).findByTestId("aira-task-card");
    expect(within(card).getByText(TASK_TRUST_LINE)).toBeTruthy();
    expect(TASK_TRUST_LINE).toBe("Nothing is saved until you confirm.");
    expect((within(card).getByLabelText("Title") as HTMLInputElement).value).toBe("Follow up on the proposal");
    expect((within(card).getByLabelText("Due date") as HTMLInputElement).value).toBe("2099-12-04");
    expect((within(card).getByLabelText("Time") as HTMLInputElement).value).toBe("10:00");
    expect(within(card).getByRole("link", { name: /Meera Iyer/ }).getAttribute("href")).toBe(`/leads/${LEAD_ID}`);
    // "Sources" does not list preparing a task.
    expect(within(dialog).queryByText(/Sources:/)).toBeNull();
    expect(posts(calls, "/activities")).toHaveLength(0);

    fireEvent.change(within(card).getByLabelText("Title"), { target: { value: "Call Meera about pricing" } });
    fireEvent.change(within(card).getByLabelText("Time"), { target: { value: "15:30" } });
    fireEvent.click(within(card).getByRole("button", { name: "Create task" }));

    await within(dialog).findByText("Task created");
    const created = posts(calls, "/activities");
    expect(created).toHaveLength(1);
    expect(created[0]!.body).toEqual({ type: "TASK", subject: "Call Meera about pricing", dueAt: "2099-12-04T10:00:00.000Z", leadId: LEAD_ID });
    expect(within(dialog).getByRole("link", { name: "Open My Tasks" }).getAttribute("href")).toBe("/tasks");
  });

  it("Cancel saves nothing", async () => {
    const calls = stubFetch([answer(TASK_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    const card = await within(dialog).findByTestId("aira-task-card");
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(await within(dialog).findByText("Cancelled. No task was created.")).toBeTruthy();
    expect(posts(calls, "/activities")).toHaveLength(0);
  });

  it("a refused create explains kindly and keeps the card", async () => {
    const calls = stubFetch([answer(TASK_ANSWER)], {
      activities: () => Promise.resolve(jsonResponse(403, { error: { code: "FORBIDDEN", message: "Forbidden" } })),
    });
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    const card = await within(dialog).findByTestId("aira-task-card");
    fireEvent.click(within(card).getByRole("button", { name: "Create task" }));
    expect(await within(card).findByText("Your role can't create tasks. Ask an admin if you need to.")).toBeTruthy();
    expect(posts(calls, "/activities")).toHaveLength(1);
    expect(within(card).getByRole("button", { name: "Create task" })).toBeTruthy();
  });

  it("an empty title is caught before anything is sent", async () => {
    const calls = stubFetch([answer(TASK_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    const card = await within(dialog).findByTestId("aira-task-card");
    fireEvent.change(within(card).getByLabelText("Title"), { target: { value: "  " } });
    fireEvent.click(within(card).getByRole("button", { name: "Create task" }));
    expect(within(card).getByRole("alert").textContent).toBe("Give the task a title.");
    expect(posts(calls, "/activities")).toHaveLength(0);
  });
});

describe("task card and thumbs survive closing the panel (D190)", () => {
  async function closeAndReopen(dialog: HTMLElement) {
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    return openPanel();
  }

  it("a created card stays created after closing and reopening, and after moving to another page; Create task never comes back", async () => {
    nav.pathname = `/leads/${LEAD_ID}`;
    const calls = stubFetch([answer(TASK_ANSWER)]);
    const view = renderAssistant();
    let dialog = await openPanel();
    await askQuestion(dialog, "Add a follow-up task for tomorrow");
    let card = await within(dialog).findByTestId("aira-task-card");
    fireEvent.click(within(card).getByRole("button", { name: "Create task" }));
    await within(dialog).findByText("Task created");

    dialog = await closeAndReopen(dialog);
    card = within(dialog).getByTestId("aira-task-card");
    expect(card.getAttribute("data-state")).toBe("created");
    expect(within(card).getByText("Task created")).toBeTruthy();
    expect(within(card).getByText("Follow up on the proposal")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Open My Tasks" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Create task" })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    nav.pathname = "/deals";
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AiraAssistant />
      </QueryClientProvider>,
    );
    dialog = await openPanel();
    expect(within(dialog).getByTestId("aira-task-card").getAttribute("data-state")).toBe("created");
    expect(within(dialog).queryByRole("button", { name: "Create task" })).toBeNull();
    expect(posts(calls, "/activities")).toHaveLength(1);
  });

  it("a request still in flight when the panel closes finishes, and the reopened card shows it created", async () => {
    let finish: (response: Response) => void = () => {};
    const calls = stubFetch([answer(TASK_ANSWER)], { activities: () => new Promise<Response>((resolve) => (finish = resolve)) });
    renderAssistant();
    let dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    const card = await within(dialog).findByTestId("aira-task-card");
    fireEvent.click(within(card).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(posts(calls, "/activities")).toHaveLength(1));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => finish(jsonResponse(201, { data: { id: "t9" } })));
    dialog = await openPanel();
    expect(within(dialog).getByTestId("aira-task-card").getAttribute("data-state")).toBe("created");
    expect(posts(calls, "/activities")).toHaveLength(1);
  });

  it("a cancelled card stays a quiet \"Cancelled\" after reopening", async () => {
    const calls = stubFetch([answer(TASK_ANSWER)]);
    renderAssistant();
    let dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    fireEvent.click(within(await within(dialog).findByTestId("aira-task-card")).getByRole("button", { name: "Cancel" }));
    await within(dialog).findByText("Cancelled. No task was created.");
    dialog = await closeAndReopen(dialog);
    expect(within(dialog).getByTestId("aira-task-card").getAttribute("data-state")).toBe("cancelled");
    expect(within(dialog).getByText("Cancelled. No task was created.")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Create task" })).toBeNull();
    expect(posts(calls, "/activities")).toHaveLength(0);
  });

  it("typed edits to an unconfirmed card survive closing and reopening", async () => {
    stubFetch([answer(TASK_ANSWER)]);
    renderAssistant();
    let dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    let card = await within(dialog).findByTestId("aira-task-card");
    fireEvent.change(within(card).getByLabelText("Title"), { target: { value: "Send Meera the pricing sheet" } });
    fireEvent.change(within(card).getByLabelText("Due date"), { target: { value: "2099-12-07" } });
    fireEvent.change(within(card).getByLabelText("Time"), { target: { value: "16:15" } });
    dialog = await closeAndReopen(dialog);
    card = within(dialog).getByTestId("aira-task-card");
    expect((within(card).getByLabelText("Title") as HTMLInputElement).value).toBe("Send Meera the pricing sheet");
    expect((within(card).getByLabelText("Due date") as HTMLInputElement).value).toBe("2099-12-07");
    expect((within(card).getByLabelText("Time") as HTMLInputElement).value).toBe("16:15");
    expect(within(card).getByRole("button", { name: "Create task" })).toBeTruthy();
  });

  it("New chat clears the card state and the thumbs with the conversation", async () => {
    stubFetch([answer(TASK_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    fireEvent.click(within(await within(dialog).findByTestId("aira-task-card")).getByRole("button", { name: "Create task" }));
    await within(dialog).findByText("Task created");
    fireEvent.click(within(dialog).getByRole("button", { name: "Good answer" }));
    await within(dialog).findByText("Thanks for the feedback.");

    fireEvent.click(within(dialog).getByRole("button", { name: "New chat" }));
    expect(within(dialog).queryByTestId("aira-task-card")).toBeNull();
    expect(within(dialog).queryByTestId("aira-feedback-done")).toBeNull();
    await askQuestion(dialog, "Add a task");
    const card = await within(dialog).findByTestId("aira-task-card");
    expect(card.getAttribute("data-state")).toBe("editing");
    expect((within(card).getByLabelText("Title") as HTMLInputElement).value).toBe("Follow up on the proposal");
    expect(within(dialog).getByTestId("aira-feedback")).toBeTruthy();
  });

  it("a double click creates one task: the button is disabled while the request is in flight", async () => {
    let finish: (response: Response) => void = () => {};
    const calls = stubFetch([answer(TASK_ANSWER)], { activities: () => new Promise<Response>((resolve) => (finish = resolve)) });
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    const card = await within(dialog).findByTestId("aira-task-card");
    const button = within(card).getByRole("button", { name: "Create task" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(posts(calls, "/activities")).toHaveLength(1));
    expect((within(card).getByRole("button", { name: "Create task" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(card).getByRole("button", { name: "Create task" }));
    await act(async () => finish(jsonResponse(201, { data: { id: "t1" } })));
    await within(dialog).findByText("Task created");
    expect(posts(calls, "/activities")).toHaveLength(1);
  });

  it("asks before creating a task like one this person created in the last 10 minutes", async () => {
    const recent = {
      id: "t-old", type: "TASK", subject: "follow up on the proposal", description: null, status: "OPEN", priority: "MEDIUM",
      dueAt: "2099-12-04T04:30:00.000Z", startAt: null, endAt: null, reminderAt: null, completedAt: null, assigneeId: "u1", createdById: "u1",
      leadId: LEAD_ID, contactId: null, companyId: null, dealId: null, createdAt: new Date(Date.now() - 60_000).toISOString(), updatedAt: new Date().toISOString(),
    };
    const calls = stubFetch([answer(TASK_ANSWER)], { activitiesList: () => Promise.resolve(jsonResponse(200, { data: [recent], meta: { page: 1, pageSize: 20, total: 1 } })) });
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    let card = await within(dialog).findByTestId("aira-task-card");
    await waitFor(() => expect(within(dialog).getByTestId("aira-feedback")).toBeTruthy());
    fireEvent.click(within(card).getByRole("button", { name: "Create task" }));

    const prompt = await within(card).findByTestId("aira-task-duplicate");
    expect(prompt.textContent).toContain(DUPLICATE_PROMPT);
    const check = calls.find((call) => call.method === "GET" && call.url.includes("/activities?"))!;
    const query = new URL(check.url, "http://x").searchParams;
    expect(Object.fromEntries(query)).toMatchObject({ type: "TASK", status: "OPEN", dueFrom: "2099-12-04T04:30:00.000Z", dueTo: "2099-12-04T04:30:00.000Z", leadId: LEAD_ID, assigneeId: "u1" });
    expect(posts(calls, "/activities")).toHaveLength(0);

    fireEvent.click(within(prompt).getByRole("button", { name: "Go back" }));
    card = within(dialog).getByTestId("aira-task-card");
    expect(card.getAttribute("data-state")).toBe("editing");
    expect(posts(calls, "/activities")).toHaveLength(0);

    fireEvent.click(within(card).getByRole("button", { name: "Create task" }));
    fireEvent.click(within(await within(card).findByTestId("aira-task-duplicate")).getByRole("button", { name: "Create another" }));
    await within(dialog).findByText("Task created");
    expect(posts(calls, "/activities")).toHaveLength(1);
  });

  it("an older or someone else's similar task does not prompt", async () => {
    const old = { id: "t-old", subject: "Follow up on the proposal", dueAt: "2099-12-04T04:30:00.000Z", createdById: "u1", createdAt: new Date(Date.now() - 11 * 60_000).toISOString() };
    const theirs = { ...old, id: "t-2", createdById: "u2", createdAt: new Date().toISOString() };
    const calls = stubFetch([answer(TASK_ANSWER)], { activitiesList: () => Promise.resolve(jsonResponse(200, { data: [old, theirs] })) });
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    fireEvent.click(within(await within(dialog).findByTestId("aira-task-card")).getByRole("button", { name: "Create task" }));
    await within(dialog).findByText("Task created");
    expect(within(dialog).queryByTestId("aira-task-duplicate")).toBeNull();
    expect(posts(calls, "/activities")).toHaveLength(1);
  });

  it("the date and time stack on a narrow card and sit side by side, with a wider time column, from 20rem (D191)", async () => {
    stubFetch([answer(TASK_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Add a task");
    const card = await within(dialog).findByTestId("aira-task-card");
    expect(card.className).toContain("@container");
    const when = within(card).getByTestId("aira-task-when");
    expect(when.className).toContain("grid-cols-1");
    expect(when.className).toContain("@xs:grid-cols-[minmax(0,1fr)_9rem]");
    expect(when.className).not.toContain("7rem");
    expect(within(card).getByLabelText("Time").className).toContain("min-w-[8.5rem]");
  });

  it("the chosen thumb stays selected after closing and reopening, and is not sent twice", async () => {
    const calls = stubFetch([answer(TABLE_ANSWER)]);
    renderAssistant();
    let dialog = await openPanel();
    await askQuestion(dialog, "Show my open deals");
    await within(dialog).findByTestId("aira-block-table");
    fireEvent.click(within(dialog).getByRole("button", { name: "Bad answer" }));
    fireEvent.click(within(within(dialog).getByTestId("aira-feedback-reasons")).getByRole("button", { name: "Too long" }));
    await within(dialog).findByText("Thanks for the feedback.");

    dialog = await closeAndReopen(dialog);
    const done = within(dialog).getByTestId("aira-feedback-done");
    expect(done.getAttribute("data-rating")).toBe("DOWN");
    expect(within(done).getByRole("img", { name: "You rated this a bad answer" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Good answer" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Bad answer" })).toBeNull();
    expect(posts(calls, "/ai/assistant/feedback")).toHaveLength(1);
  });
});

describe("feedback (D180)", () => {
  it("thumbs up sends the rating and metadata only, then thanks", async () => {
    const calls = stubFetch([answer(TABLE_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Show my open deals");
    await within(dialog).findByTestId("aira-block-table");

    const quiet = within(dialog).getByTestId("aira-feedback");
    expect(quiet.className).toContain("opacity-0");
    expect(quiet.className).toContain("group-hover:opacity-100");
    expect(quiet.className).toContain("group-focus-within:opacity-100");
    expect(quiet.className).toContain("[@media(hover:none)]:opacity-100");

    fireEvent.click(within(dialog).getByRole("button", { name: "Good answer" }));
    await within(dialog).findByText("Thanks for the feedback.");
    const sent = posts(calls, "/ai/assistant/feedback");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({ rating: "UP", reason: null, questionLength: "Show my open deals".length, toolsUsed: ["list_deals"] });
    expect(JSON.stringify(sent[0]!.body)).not.toContain("open deals");
  });

  it("thumbs down offers an optional reason", async () => {
    const calls = stubFetch([answer(TABLE_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    await askQuestion(dialog, "Show my open deals");
    await within(dialog).findByTestId("aira-block-table");
    fireEvent.click(within(dialog).getByRole("button", { name: "Bad answer" }));
    const reasons = within(dialog).getByTestId("aira-feedback-reasons");
    expect(within(reasons).getAllByRole("button").map((button) => button.textContent)).toEqual(["Wrong numbers", "Not helpful", "Too long", "Other", "Skip"]);
    expect(posts(calls, "/ai/assistant/feedback")).toHaveLength(0);
    fireEvent.click(within(reasons).getByRole("button", { name: "Wrong numbers" }));
    await within(dialog).findByText("Thanks for the feedback.");
    expect(posts(calls, "/ai/assistant/feedback")[0]!.body).toMatchObject({ rating: "DOWN", reason: "WRONG_NUMBERS" });
  });
});

describe("voice input (D182)", () => {
  it("no microphone where the browser cannot recognise speech", async () => {
    stubFetch([answer(TABLE_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    expect(within(dialog).queryByTestId("aira-mic")).toBeNull();
    expect(within(dialog).queryByLabelText("Speech language")).toBeNull();
  });

  it("fills the composer as it hears, never sends by itself, and stops on a second click", async () => {
    (window as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition = FakeRecognition;
    const calls = stubFetch([answer(TABLE_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    const mic = within(dialog).getByTestId("aira-mic");
    expect(mic.getAttribute("aria-label")).toBe("Speak your question (English (India))");

    fireEvent.click(mic);
    const recognition = FakeRecognition.instances[0]!;
    expect(recognition.started).toBe(true);
    expect(recognition.lang).toBe("en-IN");
    expect(recognition.interimResults).toBe(true);
    expect(mic.getAttribute("aria-pressed")).toBe("true");
    expect(within(dialog).getByTestId("aira-mic-ring").className).toContain("gs-aira-listen");

    act(() => recognition.hear("show my open"));
    const input = within(dialog).getByRole("textbox", { name: "Your question" }) as HTMLTextAreaElement;
    expect(input.value).toBe("show my open");
    act(() => recognition.hear("show my open deals", true));
    expect(input.value).toBe("show my open deals");

    fireEvent.click(within(dialog).getByRole("button", { name: "Stop listening" }));
    expect(recognition.started).toBe(false);
    expect(within(dialog).queryByTestId("aira-mic-ring")).toBeNull();
    expect(posts(calls, "/ai/assistant")).toHaveLength(0);
  });

  it("Esc stops listening first and keeps the panel open", async () => {
    (window as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition;
    stubFetch([answer(TABLE_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByTestId("aira-mic"));
    fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "Your question" }), { key: "Escape" });
    expect(FakeRecognition.instances[0]!.started).toBe(false);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("remembers the language and uses it next time", async () => {
    (window as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition;
    stubFetch([answer(TABLE_ANSWER)]);
    const { unmount } = renderAssistant();
    let dialog = await openPanel();
    fireEvent.change(within(dialog).getByLabelText("Speech language"), { target: { value: "ta-IN" } });
    expect(window.localStorage.getItem(VOICE_LANGUAGE_KEY)).toBe("ta-IN");
    unmount();

    stubFetch([answer(TABLE_ANSWER)]);
    renderAssistant();
    dialog = await openPanel();
    expect((within(dialog).getByLabelText("Speech language") as HTMLSelectElement).value).toBe("ta-IN");
    fireEvent.click(within(dialog).getByTestId("aira-mic"));
    expect(FakeRecognition.instances.at(-1)!.lang).toBe("ta-IN");
  });

  it("explains a blocked microphone and silence; no pulse under reduced motion", async () => {
    setReducedMotion(true);
    (window as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition;
    stubFetch([answer(TABLE_ANSWER)]);
    renderAssistant();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByTestId("aira-mic"));
    expect(within(dialog).getByTestId("aira-mic-ring").className).not.toContain("gs-aira-listen");
    const recognition = FakeRecognition.instances[0]!;
    act(() => {
      recognition.onerror?.({ error: "not-allowed" });
      recognition.onend?.();
    });
    expect(within(dialog).getByTestId("aira-voice-message").textContent).toContain("Microphone access is blocked");

    fireEvent.click(within(dialog).getByTestId("aira-mic"));
    const second = FakeRecognition.instances[1]!;
    act(() => {
      second.onerror?.({ error: "no-speech" });
      second.onend?.();
    });
    expect(within(dialog).getByTestId("aira-voice-message").textContent).toContain("didn't catch anything");
  });
});

describe("truthful copy (D183)", () => {
  const WEB = join(import.meta.dirname, "..", "..");
  const ROOT = join(WEB, "..", "..");

  function files(dir: string, pattern: RegExp): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) return files(path, pattern);
      return pattern.test(entry) ? [path] : [];
    });
  }

  it('no user-facing copy says the assistant is "read-only" or "never changes your data"', () => {
    const claim = /read-only assistant|assistant is read-only|is \*\*read-only\*\*|aira is read-only|never changes your data|you can only read/i;
    const sources = [
      ...["components/ai", "lib"].flatMap((dir) => files(join(WEB, dir), /\.tsx?$/)),
      ...files(join(ROOT, "apps", "api", "src", "modules", "ai"), /\.ts$/),
      join(ROOT, "README.md"),
      join(ROOT, "docs", "USER-GUIDE.md"),
    ];
    const offenders = sources.filter((file) => claim.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("the new assistant files use theme tokens, never hard-coded colours", () => {
    const fresh = ["aira-blocks.tsx", "aira-task-card.tsx", "aira-feedback.tsx", "aira-voice.tsx"].map((file) => join(WEB, "components", "ai", file));
    for (const file of fresh) expect(readFileSync(file, "utf8"), file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
