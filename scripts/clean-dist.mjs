// Deletes the `dist` folder of the package whose script is running (pnpm runs
// package scripts with that package's folder as the working directory), so the
// `tsc` that follows always writes a complete, fresh output.
//
// Why: on Render, a deploy that reused the build cache kept serving the old
// compiled API until "Clear build cache & deploy" (AI Day 2, 30 Nov 2026). A
// plain non-incremental `tsc` rewrites every file it emits, but it never
// deletes outputs whose source is gone, and anything restored from a cache
// sits next to the new output. Starting from an empty `dist` means everything
// in it came from this build. See docs/PROJECT-STATE.md §10 (Gotchas).
//
// Used by `apps/api` "build" and `packages/shared` "build:clean". Not used by
// `packages/shared` "build", which the Vercel web build runs unchanged.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const packageDir = process.cwd();
if (!existsSync(join(packageDir, 'package.json'))) {
  console.error(`clean-dist: ${packageDir} is not a package folder; nothing deleted.`);
  process.exit(1);
}
rmSync(join(packageDir, 'dist'), { recursive: true, force: true });
