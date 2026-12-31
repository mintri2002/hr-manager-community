import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'dist-electron');

fs.rmSync(outDir, { recursive: true, force: true });

await build({
  entryPoints: [path.join(rootDir, 'src/main/index.ts')],
  outfile: path.join(outDir, 'main/index.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', 'node:sqlite'],
  logLevel: 'info',
});

await build({
  entryPoints: [path.join(rootDir, 'src/preload/index.ts')],
  outfile: path.join(outDir, 'preload/index.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  logLevel: 'info',
});
