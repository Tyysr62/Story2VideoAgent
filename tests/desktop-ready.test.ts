import { test, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeDesktopReady, removeDesktopReady } from '../src/server/desktop-runtime.js';

test('readiness is persisted atomically and only the owning process can clear it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'story-ready-')); const path = join(root, 'runtime.json');
  try {
    const state = { url: 'http://127.0.0.1:43210', pid: 123, token: 'fixture-token' };
    await writeDesktopReady(path, state); expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(state);
    await removeDesktopReady(path, 999, state.token); expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(state);
    await removeDesktopReady(path, state.pid, 'other'); expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(state);
    await removeDesktopReady(path, state.pid, state.token); await expect(readFile(path)).rejects.toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
});
