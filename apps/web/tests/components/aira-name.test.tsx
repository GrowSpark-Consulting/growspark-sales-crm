import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * D147: the assistant's name lives only in AI_ASSISTANT_NAME
 * (packages/shared). Here the constant is swapped for another name: every
 * label in the UI must follow, which proves nothing hard-codes it. A source
 * scan also fails on the old "Ask AI" label or a literal name.
 */

vi.mock("@growspark/shared", async (importOriginal) => ({ ...(await importOriginal<object>()), AI_ASSISTANT_NAME: "Nova" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn() }) }));

const { AiraAssistant } = await import("@/components/ai/aira-assistant");
const REAL_NAME = (await vi.importActual<typeof import("@growspark/shared")>("@growspark/shared")).AI_ASSISTANT_NAME;

const WEB = join(import.meta.dirname, "..", "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(entry) ? [path] : [];
  });
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("assistant name (D147)", () => {
  it('neither "Ask AI" nor the name itself is written in the web source (components, lib, hooks, app)', () => {
    const name = new RegExp(`\\b${REAL_NAME}\\b`);
    const offenders = ["components", "lib", "hooks", "app"]
      .flatMap((dir) => sourceFiles(join(WEB, dir)))
      .filter((file) => {
        const text = readFileSync(file, "utf8");
        return text.includes("Ask AI") || name.test(text);
      });
    expect(offenders).toEqual([]);
  });

  it("every label follows the constant: buttons, panel title, greeting, placeholder, working line", async () => {
    let resolve!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/auth/me")) {
          return Promise.resolve(jsonResponse({ data: { user: { id: "u1", email: "a@b.c", name: "Priya Shah", role: "STAFF" }, organization: { name: "Org" }, permissions: ["ai:use"] } }));
        }
        if (url.endsWith("/ai/status")) return Promise.resolve(jsonResponse({ data: { enabled: true, features: { followUp: true, leadScore: true, assistant: true } } }));
        return new Promise<Response>((r) => (resolve = r));
      }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AiraAssistant />
      </QueryClientProvider>,
    );

    const button = await screen.findByTestId("aira-topbar-button");
    expect(button.getAttribute("aria-label")).toBe("Ask Nova");
    expect(button.textContent).toContain("Ask Nova");
    expect((await screen.findByTestId("aira-launcher")).getAttribute("aria-label")).toBe("Ask Nova");

    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { level: 2 }).textContent).toBe("Nova AI");
    expect(within(dialog).getByRole("heading", { name: "Hi Priya, I'm Nova" })).toBeTruthy();
    expect(within(dialog).getByRole("textbox", { name: "Your question" }).getAttribute("placeholder")).toBe("Ask Nova about your CRM…");
    fireEvent.click(within(dialog).getByRole("button", { name: "How do I convert a lead?" }));
    expect((await within(dialog).findByRole("status")).textContent).toBe("Nova is working on it");
    expect(dialog.textContent).not.toContain(REAL_NAME);
    resolve(jsonResponse({ data: { reply: "ok", links: [], toolsUsed: [], fallback: false } }));
  });
});
