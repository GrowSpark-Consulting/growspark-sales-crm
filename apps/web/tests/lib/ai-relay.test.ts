// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_RELAY_SECRET_HEADER } from "@growspark/shared";
import * as route from "@/app/ai-relay/[...path]/route";
import { GEMINI_ORIGIN, UPSTREAM_TIMEOUT_MS, relaySecretMatches, upstreamUrlFor } from "@/lib/ai-relay";

/**
 * The Gemini relay (D198): only POST with the shared secret, only
 * generateContent for the configured model, the key added here, Gemini's
 * answer returned unchanged, and nothing secret in the logs. Gemini itself is
 * a fetch mock: no network.
 */

const SECRET = "relay-secret-for-tests-0123456789abcdef";
const KEY = "AIzaWEB-SIDE-KEY-FOR-TESTS-000000000000";
const MODEL = "gemini-3.5-flash-lite";
const PROMPT = "PROMPT-MARKER the customer asked about pricing";
const GOOD_PATH = ["v1", "models", `${MODEL}:generateContent`];
const BODY = JSON.stringify({ contents: [{ role: "user", parts: [{ text: PROMPT }] }] });
const GEMINI_OK = JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "Hello!" }] } }] });

function relayRequest(options: { secret?: string | null; url?: string; signal?: AbortSignal } = {}): Request {
  const headers = new Headers({ "content-type": "application/json", "x-goog-api-key": "relay-adds-the-key" });
  const secret = options.secret === undefined ? SECRET : options.secret;
  if (secret !== null) headers.set(AI_RELAY_SECRET_HEADER, secret);
  return new Request(options.url ?? `http://localhost/ai-relay/${GOOD_PATH.join("/")}`, {
    method: "POST",
    headers,
    body: BODY,
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

const post = (request: Request, path: string[] = GOOD_PATH) => route.POST(request, { params: Promise.resolve({ path }) });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv("AI_RELAY_SECRET", SECRET);
  vi.stubEnv("GEMINI_API_KEY", KEY);
  vi.stubEnv("GEMINI_MODEL", MODEL);
  fetchMock = vi.fn(async () => new Response(GEMINI_OK, { status: 200, headers: { "content-type": "application/json; charset=UTF-8" } }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function errorOf(response: Response) {
  return ((await response.json()) as { error: { code: number; status: string; message: string } }).error;
}

describe("relaySecretMatches", () => {
  it("matches only the configured secret, whatever the lengths", () => {
    expect(relaySecretMatches(SECRET, SECRET)).toBe(true);
    expect(relaySecretMatches(`${SECRET.slice(0, -1)}X`, SECRET)).toBe(false);
    expect(relaySecretMatches(SECRET.slice(0, 10), SECRET)).toBe(false);
    expect(relaySecretMatches(`${SECRET}extra`, SECRET)).toBe(false);
    expect(relaySecretMatches("", SECRET)).toBe(false);
    expect(relaySecretMatches(null, SECRET)).toBe(false);
  });

  it("fails closed when no secret, or a too short one, is configured", () => {
    expect(relaySecretMatches("", undefined)).toBe(false);
    expect(relaySecretMatches("x".repeat(31), "x".repeat(31))).toBe(false);
    expect(relaySecretMatches("x".repeat(32), "x".repeat(32))).toBe(true);
  });
});

describe("POST without the right secret: 401, and Gemini is never called", () => {
  it.each([
    ["no secret header", null],
    ["a wrong secret of the same length", `${SECRET.slice(0, -1)}X`],
    ["a wrong secret of another length", "nope"],
    ["an empty secret", ""],
  ])("%s", async (_label, secret) => {
    const response = await post(relayRequest({ secret }));
    expect(response.status).toBe(401);
    expect(await errorOf(response)).toEqual({ code: 401, status: "UNAUTHENTICATED", message: "AI relay: missing or wrong relay secret." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses everyone when the web app has no secret, or a too short one, and says no more than for a wrong one", async () => {
    vi.stubEnv("AI_RELAY_SECRET", undefined);
    const unset = await post(relayRequest({ secret: "" }));
    vi.stubEnv("AI_RELAY_SECRET", "x".repeat(31));
    const short = await post(relayRequest({ secret: "x".repeat(31) }));
    vi.stubEnv("AI_RELAY_SECRET", SECRET);
    const wrong = await post(relayRequest({ secret: "nope" }));

    for (const response of [unset, short, wrong]) expect(response.status).toBe(401);
    const bodies = await Promise.all([unset, short, wrong].map((response) => response.text()));
    expect(new Set(bodies).size).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("every method but POST: 401, even with the right secret", () => {
  it.each(["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"] as const)("%s", async (method) => {
    const response = route[method]();
    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("only generateContent for the configured model is relayed (not an open proxy)", () => {
  it.each([
    ["another model", ["v1", "models", "gemini-2.5-pro:generateContent"]],
    ["streaming", ["v1", "models", `${MODEL}:streamGenerateContent`]],
    ["another method", ["v1", "models", `${MODEL}:countTokens`]],
    ["another API version", ["v1beta", "models", `${MODEL}:generateContent`]],
    ["another collection", ["v1", "tunedModels", `${MODEL}:generateContent`]],
    ["an extra segment", ["v1", "models", MODEL, "x:generateContent"]],
    ["a missing segment", ["models", `${MODEL}:generateContent`]],
    ["a path climbing out", ["v1", "models", "..", "..", `${MODEL}:generateContent`]],
    ["the model alone", ["v1", "models", MODEL]],
  ])("%s -> 404, Gemini never called", async (_label, path) => {
    const response = await post(relayRequest(), path);
    expect(response.status).toBe(404);
    const error = await errorOf(response);
    expect(error.status).toBe("NOT_FOUND");
    expect(error.message).toContain(`v1/models/${MODEL}:generateContent`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("builds Gemini's URL from constants and its own settings only", () => {
    expect(upstreamUrlFor(GOOD_PATH, MODEL)).toBe(`${GEMINI_ORIGIN}/v1/models/${MODEL}:generateContent`);
    expect(upstreamUrlFor(["v1", "models", `${MODEL}:generateContent`, ""], MODEL)).toBeNull();
  });

  it("ignores the request's query string: nothing from it reaches Gemini", async () => {
    await post(relayRequest({ url: `http://localhost/ai-relay/${GOOD_PATH.join("/")}?key=other&alt=sse` }));
    expect(fetchMock.mock.calls[0]![0]).toBe(`${GEMINI_ORIGIN}/v1/models/${MODEL}:generateContent`);
  });

  it("reads the model as typed by hand (quotes, spaces, a models/ prefix)", async () => {
    vi.stubEnv("GEMINI_MODEL", ` "models/${MODEL}" `);
    const response = await post(relayRequest());
    expect(response.status).toBe(200);
  });
});

describe("the web app's own settings", () => {
  it.each([
    ["GEMINI_API_KEY missing", "GEMINI_API_KEY", undefined],
    ["GEMINI_MODEL missing", "GEMINI_MODEL", undefined],
    ["GEMINI_MODEL not a model id", "GEMINI_MODEL", "gemini 3/../x"],
  ])("%s -> 500 after the secret check, Gemini never called", async (_label, name, value) => {
    vi.stubEnv(name, value);
    const response = await post(relayRequest());
    expect(response.status).toBe(500);
    expect((await errorOf(response)).status).toBe("FAILED_PRECONDITION");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("forwarding", () => {
  it("sends the body unchanged to Gemini's URL with this app's key, and nothing from the request's headers", async () => {
    await post(relayRequest());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${GEMINI_ORIGIN}/v1/models/${MODEL}:generateContent`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "content-type": "application/json", "x-goog-api-key": KEY });
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe(BODY);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("returns Gemini's answer unchanged: status, body and content type", async () => {
    const response = await post(relayRequest());
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(GEMINI_OK);
    expect(response.headers.get("content-type")).toBe("application/json; charset=UTF-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns Gemini's own error unchanged (the API logs it)", async () => {
    const location = JSON.stringify({ error: { code: 400, message: "User location is not supported for the API use.", status: "FAILED_PRECONDITION" } });
    fetchMock.mockImplementation(async () => new Response(location, { status: 400, headers: { "content-type": "application/json; charset=UTF-8" } }));

    const response = await post(relayRequest());

    expect(response.status).toBe(400);
    expect(await response.text()).toBe(location);
  });

  it("Gemini too slow -> 504 in Gemini's error shape (the API maps it to AI_TIMEOUT)", async () => {
    fetchMock.mockImplementation(async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    const response = await post(relayRequest());
    expect(response.status).toBe(504);
    expect((await errorOf(response)).status).toBe("DEADLINE_EXCEEDED");
  });

  it("Gemini unreachable -> 502", async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError("fetch failed");
    });
    const response = await post(relayRequest());
    expect(response.status).toBe(502);
    expect((await errorOf(response)).status).toBe("UNAVAILABLE");
  });

  it("stops waiting for Gemini when the API hangs up", async () => {
    const hangUp = new AbortController();
    await post(relayRequest({ signal: hangUp.signal }));
    const { signal } = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(signal!.aborted).toBe(false);
    hangUp.abort();
    expect(signal!.aborted).toBe(true);
  });
});

describe("logging", () => {
  it("never logs the key, the secret or the prompt, on any path", async () => {
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      });
    }

    await post(relayRequest()); // forwarded, 200
    await post(relayRequest({ secret: `${SECRET}-wrong` })); // 401
    await post(relayRequest(), ["v1", "models", "other:generateContent"]); // 404
    fetchMock.mockImplementation(async () => new Response(`{"error":{"message":"${PROMPT}"}}`, { status: 400 }));
    await post(relayRequest()); // Gemini's error, which here even echoes the prompt
    vi.stubEnv("GEMINI_API_KEY", undefined);
    await post(relayRequest()); // 500
    route.GET();

    expect(lines.length).toBeGreaterThan(0);
    const logged = lines.join("\n");
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain("PROMPT-MARKER");
  });
});

describe("route settings", () => {
  it("its time limit covers the relay's own wait for Gemini", () => {
    expect(route.maxDuration).toBe(60);
    expect(route.maxDuration * 1000).toBeGreaterThan(UPSTREAM_TIMEOUT_MS);
  });

  it("declares no runtime: Next.js refuses that segment config with cacheComponents on", () => {
    expect("runtime" in route).toBe(false);
  });
});
