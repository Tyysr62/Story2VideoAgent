import { test, expect } from 'vitest';
import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertManagedPath, cleanTemplate, payloadRoots } from '../packaging/policy.mjs';

test('packaging mutations stay in a managed child directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'story-package-'));
  try {
    expect(assertManagedPath(root, join(root, 'build/windows-x64'))).toBe(join(root, 'build/windows-x64'));
    expect(() => assertManagedPath(root, root)).toThrow();
    expect(() => assertManagedPath(root, join(root, 'data/live'))).toThrow();
    expect(() => assertManagedPath(root, join(root, 'build'))).toThrow();
    expect(() => assertManagedPath(root, join(root, 'build/../../other'))).toThrow();
    await mkdir(join(root, 'other')); await symlink(join(root, 'other'), join(root, 'release'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => assertManagedPath(root, join(root, 'release/output'))).toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('the distributed template contains no credentials and uses an automatic local port', () => {
  expect(cleanTemplate('OPENROUTER_API_KEY=\nDEEPSEEK_API_KEY=\nPORT=4310\n')).toContain('PORT=0');
  expect(() => cleanTemplate('OPENROUTER_API_KEY=should-never-ship\n')).toThrow();
  expect(() => cleanTemplate('MEDIA_OSS_ACCESS_KEY_SECRET=private\n')).toThrow();
});

test('only application resources, runtime and licensing roots are distributed', () => {
  expect(payloadRoots).toContain('app'); expect(payloadRoots).toContain('runtime');
  for (const forbidden of ['data', '.env.local', 'logs', '.git', 'test-results']) expect(payloadRoots).not.toContain(forbidden);
});
