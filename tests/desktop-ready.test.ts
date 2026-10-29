import { test, expect } from 'vitest';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { writeDesktopReady, removeDesktopReady, acquireDesktopInstance } from '../src/server/desktop-runtime.js';

test('readiness is persisted atomically and only the owning process can clear it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'story-ready-')); const path = join(root, 'runtime.json');
  try {
    const state = { url: 'http://127.0.0.1:43210', pid: 123, token: 'fixture-token', mode: 'live' as const };
    await writeDesktopReady(path, state); expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(state);
    await removeDesktopReady(path, 999, state.token); expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(state);
    await removeDesktopReady(path, state.pid, 'other'); expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(state);
    await removeDesktopReady(path, state.pid, state.token); await expect(readFile(path)).rejects.toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a second backend is rejected before reading the business database even on an automatic port', async () => {
  const root = await mkdtemp(join(tmpdir(), 'story-instance-process-')); const database = join(root, 'story.db');
  await writeFile(database, 'untouched-business-database'); const release = acquireDesktopInstance(root);
  try {
    const result = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/server/main.ts', '--demo'], { cwd: process.cwd(), env: { ...process.env, PORT: '0', STORY_AGENT_DATA_DIR: root }, timeout: 20000 }).catch(error => error);
    expect(result.stderr).toContain('占用'); expect(await readFile(database, 'utf8')).toBe('untouched-business-database');
  } finally { release(); await rm(root, { recursive: true, force: true }); }
}, 30000);

test('an abruptly terminated owner releases the instance lock without stale lock cleanup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'story-instance-crash-'));
  const module = fileURLToPath(new URL('../src/server/desktop-runtime.ts', import.meta.url));
  const code = `import { acquireDesktopInstance } from ${JSON.stringify(pathToFileURL(module).href)}; acquireDesktopInstance(${JSON.stringify(root)}); console.log('locked'); setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
  try {
    await new Promise<void>((resolve, reject) => { child.stdout.on('data', bytes => { if (bytes.toString().includes('locked')) resolve(); }); child.once('error', reject); child.once('exit', code => { if (code !== null) reject(Error('Lease owner exited early')); }); });
    expect(() => acquireDesktopInstance(root)).toThrow(/占用/);
    child.kill(); await closed;
    const release = acquireDesktopInstance(root); release();
  } finally { if (child.exitCode === null) child.kill(); await closed; await rm(root, { recursive: true, force: true }); }
}, 30000);

test('a desktop profile lock rejects another mode before it can open a separate data database', async () => {
  const home = await mkdtemp(join(tmpdir(), 'story-profile-process-')); await mkdir(join(home, 'demo'));
  const database = join(home, 'demo/story.db'); await writeFile(database, 'untouched-demo-database');
  const release = acquireDesktopInstance(home, 'profile');
  try {
    const result = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/server/main.ts', '--demo'], { cwd: process.cwd(), env: { ...process.env, PORT: '0', STORY_AGENT_USER_HOME: home, STORY_AGENT_DATA_DIR: '' }, timeout: 20000 }).catch(error => error);
    expect(result.stderr).toContain('占用'); expect(await readFile(database, 'utf8')).toBe('untouched-demo-database');
  } finally { release(); await rm(home, { recursive: true, force: true }); }
}, 30000);

test('the backend owns an exclusive OS-released data-directory lock before opening the business database', async () => {
  const root = await mkdtemp(join(tmpdir(), 'story-instance-'));
  let release: (() => void) | undefined;
  try {
    release = acquireDesktopInstance(root);
    expect(() => acquireDesktopInstance(root)).toThrow(/占用/);
    release(); release = undefined;
    const next = acquireDesktopInstance(root); next();
  } finally { release?.(); await rm(root, { recursive: true, force: true }); }
});
