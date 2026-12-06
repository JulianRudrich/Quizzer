// Bundles the server into dist/. Workspace packages (@quizzer/*, devDependencies) ship
// TypeScript sources and are bundled in; everything in `dependencies` stays external and is
// installed in the runtime image (`pnpm deploy --prod`).
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies ?? {}).filter((dep) => !dep.startsWith('@quizzer/'));

await build({
  entryPoints: ['src/main.ts', 'src/db/migrate-cli.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external,
  logLevel: 'info',
});
