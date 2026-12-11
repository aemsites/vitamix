/**
 * Browsers can keep a base `recaptcha.js` or `commerce-api.js` cached for up to
 * two hours after a deployment. A static named import of an export the base
 * module lacks fails at link time and stops the importing block from loading,
 * so new exports must be read through a namespace import with a fallback.
 */
import { readdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const ROOT = new URL('../../', import.meta.url);

/** Exports that are absent from the base module at each path. */
const NEW_EXPORTS = {
  'scripts/recaptcha.js': [
    'mintRecaptchaTokenDetailed',
    'RECAPTCHA_MINT_TIMEOUT_MS',
    'RECAPTCHA_RETRY_MINT_TIMEOUT_MS',
    'warmRecaptchaOnInteraction',
  ],
  'scripts/commerce-api.js': ['isRecaptchaError'],
};

async function sourceFiles(dir) {
  const entries = await readdir(new URL(dir, ROOT), { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(`${path}/`);
    return entry.name.endsWith('.js') ? [path] : [];
  }));
  return nested.flat();
}

/** Resolve an import specifier relative to the importing file's repo path. */
function resolveImport(file, specifier) {
  return new URL(specifier, new URL(file, ROOT)).href.slice(ROOT.href.length);
}

test('blocks and scripts do not statically import exports a cached base module lacks', async () => {
  const files = [...await sourceFiles('blocks/'), ...await sourceFiles('scripts/')];
  const violations = [];
  await Promise.all(files.map(async (file) => {
    const source = await readFile(new URL(file, ROOT), 'utf8');
    [...source.matchAll(/import\s*{([^}]*)}\s*from\s*['"]([^'"]+)['"]/g)].forEach(([, names, specifier]) => {
      const missing = NEW_EXPORTS[resolveImport(file, specifier)];
      if (!missing) return;
      names.split(',')
        .map((name) => name.trim().split(/\s+as\s+/)[0])
        .filter((name) => missing.includes(name))
        .forEach((name) => violations.push(`${file}: ${name}`));
    });
  }));
  assert.deepEqual(violations, []);
});
