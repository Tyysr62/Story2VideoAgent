import { test, expect } from 'vitest';
import { resolve, join } from 'node:path';
import { runtimeEnvFile, resolveRuntimePaths } from '../src/config/runtime.js';

test('retains development paths and accepts an explicit configuration file', () => {
  const cwd = resolve('data/runtime-fixture');
  expect(runtimeEnvFile({}, cwd)).toBe(join(cwd, '.env.local'));
  expect(runtimeEnvFile({ STORY_AGENT_ENV_FILE: 'settings/.env.local' }, cwd)).toBe(resolve(cwd, 'settings/.env.local'));
  expect(resolveRuntimePaths({}, cwd, false)).toEqual({ dataRoot: join(cwd, 'data/live'), staticRoot: join(cwd, 'dist') });
  expect(resolveRuntimePaths({}, cwd, true).dataRoot).toBe(join(cwd, 'data/demo'));
});

test('installed user data and static files are independent of the working directory', () => {
  const cwd = resolve('data/arbitrary-cwd'), home = resolve('data/user-home'), assets = resolve('data/app/dist');
  const env = { STORY_AGENT_USER_HOME: home, STORY_AGENT_STATIC_DIR: assets };
  expect(resolveRuntimePaths(env, cwd, false)).toEqual({ dataRoot: join(home, 'data'), staticRoot: assets });
  expect(resolveRuntimePaths({ ...env, STORY_AGENT_DATA_DIR: join(home, 'custom') }, cwd, false).dataRoot).toBe(join(home, 'custom'));
});

test('installed demo cannot reuse the configured real project data directory', () => {
  const home = resolve('data/desktop-fixture');
  expect(resolveRuntimePaths({ STORY_AGENT_USER_HOME: home, STORY_AGENT_DATA_DIR: join(home, 'real') }, resolve('.'), true).dataRoot).toBe(join(home, 'demo'));
});
