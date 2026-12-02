// Fails the API build unless `@growspark/shared`, as the API resolves it,
// is the workspace's own packages/shared folder (the one built a moment ago).
//
// Why: pnpm links workspace packages into node_modules. If a build cache ever
// restores node_modules with that link replaced by an old copy, the API would
// compile and run against stale shared code, and nothing else would say so.
// See docs/PROJECT-STATE.md §10 (Gotchas). Runs from apps/api ("build").
import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

const apiDir = process.cwd();
const expected = realpathSync(resolve(apiDir, '../../packages/shared'));
let actual;
try {
  actual = realpathSync(join(apiDir, 'node_modules/@growspark/shared'));
} catch {
  console.error(
    'check-shared-link: apps/api/node_modules/@growspark/shared is missing. Run pnpm install.',
  );
  process.exit(1);
}
if (actual !== expected) {
  console.error(
    `check-shared-link: @growspark/shared resolves to ${actual}, expected ${expected}.`,
  );
  console.error(
    'node_modules is stale (for example restored from a build cache). Reinstall or clear the build cache.',
  );
  process.exit(1);
}
