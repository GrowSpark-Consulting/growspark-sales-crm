try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch {
  // No .env file present; rely on whatever is already in the environment.
}

// AI (D106): no test may ever reach Gemini or need a key, whatever the real
// .env says. Force the fake provider and drop any key BEFORE src/env.ts is
// imported below, and pin the limits to their documented defaults.
process.env.AI_ENABLED = 'true';
process.env.AI_PROVIDER = 'fake';
process.env.AI_USER_HOURLY_LIMIT = '30';
process.env.AI_ORG_DAILY_LIMIT = '400';
process.env.AI_ORG_MINUTE_LIMIT = '12';
process.env.AI_TIMEOUT_MS = '20000';
delete process.env.GEMINI_API_KEY;
delete process.env.GEMINI_MODEL;

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

// Dynamic imports, not static ones: a static `import` is hoisted above the
// DATABASE_URL override above, which would make src/env.ts (and the prisma
// singleton it feeds) capture the un-overridden crm_dev URL instead.
const { beforeEach } = await import('vitest');
const { resetDatabase } = await import('./helpers/reset-database.js');
const { resetLoginRateLimiters, resetIntakeRateLimiters } = await import('../src/lib/rate-limit.js');

// Every test in every file starts from a known-empty database. Existing
// per-test cleanup (cleanupOrganization in afterEach hooks) still runs and
// stays harmless — this just adds a safety net for a test that throws before
// its own cleanup executes, so one test's leftover rows can never leak into
// the next.
beforeEach(resetDatabase);

// Same principle for the login rate limiters: they are in-memory module
// singletons, so without this, one test's login attempts would count
// towards another test's limit.
beforeEach(resetLoginRateLimiters);

// Same again for the intake rate limiters (D71).
beforeEach(resetIntakeRateLimiters);

// AI module state is process-wide (the fake provider's call log and queue, the
// per-test config override); reset it so one test can never leak into the next.
const { fakeAiProvider } = await import('../src/modules/ai/provider/fake.js');
const { setAiConfigOverride } = await import('../src/modules/ai/config.js');
const { assistantRetry } = await import('../src/modules/ai/assistant/assistant.service.js');
beforeEach(() => {
  fakeAiProvider.reset();
  setAiConfigOverride(null);
  // The assistant's retry pause (D185): none in tests, so a retry costs no wall time.
  assistantRetry.retryDelayMs = 0;
});
