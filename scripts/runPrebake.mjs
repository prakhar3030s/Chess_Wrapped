import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = resolve(__dirname, '..');
const entryPoint = resolve(__dirname, 'prebakeLegends.ts');
const snapshotTsPath = resolve(rootDir, 'src', 'data', 'legendsSnapshot.ts');

async function formatGeneratedSnapshot() {
  try {
    const prettier = await import('prettier');
    const raw = await readFile(snapshotTsPath, 'utf8');
    const resolvedConfig = await prettier.resolveConfig(snapshotTsPath);
    const formatted = await prettier.format(raw, {
      ...(resolvedConfig ?? {}),
      filepath: snapshotTsPath,
    });
    if (formatted !== raw) {
      await writeFile(snapshotTsPath, formatted, 'utf8');
    }
  } catch {
    // Prettier is optional in production-only installs
  }
}

async function main() {
  const result = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    write: false,
    sourcemap: 'inline',
  });

  const outFile = result.outputFiles?.[0];
  if (!outFile) {
    throw new Error('esbuild produced no output for prebakeLegends.ts');
  }

  const tempDir = join(tmpdir(), `chess-wrapped-prebake-${process.pid}-${Date.now()}`);
  const tempEntry = join(tempDir, 'prebakeLegends.mjs');

  try {
    await mkdir(tempDir, { recursive: true });
    await writeFile(tempEntry, outFile.text, 'utf8');
    await import(pathToFileURL(tempEntry).href);
    if (!process.exitCode || process.exitCode === 0) {
      await formatGeneratedSnapshot();
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
