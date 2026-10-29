import { test, expect, vi, afterEach } from 'vitest';
import Fastify from 'fastify';
import { Repository } from '../src/storage/repository.js';
import { registerDesktopControl } from '../src/server/desktop.js';

const resources: (() => Promise<unknown> | void)[] = [];
afterEach(async () => { for (const dispose of resources.splice(0).reverse()) await dispose(); });
async function setup() {
  const repo = new Repository(':memory:'); resources.push(() => repo.close());
  const app = Fastify(); resources.push(() => app.close()); const stop = vi.fn();
  registerDesktopControl(app, repo, { token: 'a'.repeat(64), stop });
  app.get('/probe', async () => ({ ok: true }));
  return { repo, app, stop, headers: { authorization: `Bearer ${'a'.repeat(64)}` } };
}

test('desktop status and stop require the exact local token', async () => {
  const { app, stop } = await setup();
  for (const authorization of ['', 'Bearer wrong']) {
    expect((await app.inject({ url: '/api/desktop/status', headers: { authorization } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/desktop/stop', method: 'POST', headers: { authorization } })).statusCode).toBe(403);
  }
  expect(stop).not.toHaveBeenCalled();
});

test('idle stop closes admission immediately and schedules shutdown after the response', async () => {
  const { app, headers, stop } = await setup();
  expect((await app.inject({ url: '/api/desktop/status', headers })).json()).toEqual({ status: 'ok', busy: false, mode: 'live' });
  expect((await app.inject({ url: '/api/desktop/stop', method: 'POST', headers })).statusCode).toBe(200);
  expect((await app.inject({ url: '/probe' })).statusCode).toBe(503);
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
});

test.each(['planning', 'generating'] as const)('never stops a %s project', async status => {
  const { repo, app, headers, stop } = await setup(); const project = repo.createProject('正在处理'); repo.updateProject(project.id, { status });
  expect((await app.inject({ url: '/api/desktop/status', headers })).json().busy).toBe(true);
  expect((await app.inject({ url: '/api/desktop/stop', method: 'POST', headers })).statusCode).toBe(409);
  expect(stop).not.toHaveBeenCalled(); expect((await app.inject({ url: '/probe' })).statusCode).toBe(200);
});

test('a running production record also blocks shutdown', async () => {
  const { repo, app, headers, stop } = await setup(); const project = repo.createProject('生产中');
  repo.production.create({ projectId: project.id, kind: 'keyframe', label: '在途镜头', status: 'running' });
  expect((await app.inject({ url: '/api/desktop/stop', method: 'POST', headers })).statusCode).toBe(409); expect(stop).not.toHaveBeenCalled();
});
