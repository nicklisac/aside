import * as esbuild from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const watch = process.argv.includes('--watch');

const distDir = resolve(rootDir, 'dist');
const popupOutDir = resolve(rootDir, 'popup');

mkdirSync(distDir, { recursive: true });
mkdirSync(popupOutDir, { recursive: true });

function copyStaticAssets() {
  cpSync(resolve(rootDir, 'src/popup/popup.html'), resolve(popupOutDir, 'popup.html'));
  cpSync(resolve(rootDir, 'src/popup/popup.css'), resolve(popupOutDir, 'popup.css'));
}

/** @type {import('esbuild').BuildOptions} */
const commonOptions = {
  bundle: true,
  format: 'iife',
  target: ['chrome120'],
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'info',
};

const targets = [
  {
    ...commonOptions,
    entryPoints: [resolve(rootDir, 'src/main-world/scroll-lock.ts')],
    outfile: resolve(distDir, 'scroll-lock.js'),
  },
  {
    ...commonOptions,
    entryPoints: [resolve(rootDir, 'src/content/index.ts')],
    outfile: resolve(distDir, 'content.js'),
  },
  {
    ...commonOptions,
    entryPoints: [resolve(rootDir, 'src/popup/popup.ts')],
    outfile: resolve(popupOutDir, 'popup.js'),
  },
];

async function run() {
  copyStaticAssets();
  if (watch) {
    const contexts = await Promise.all(targets.map((opts) => esbuild.context(opts)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('[build] Watching for changes...');
  } else {
    await Promise.all(targets.map((opts) => esbuild.build(opts)));
    console.log('[build] Build complete.');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
