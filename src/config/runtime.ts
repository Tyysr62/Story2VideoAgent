import { resolve, join } from 'node:path';

type Environment = Record<string, string | undefined>;
export function runtimeEnvFile(env: Environment, cwd = process.cwd()) {
  return resolve(cwd, env.STORY_AGENT_ENV_FILE || '.env.local');
}
export function resolveRuntimePaths(env: Environment, cwd = process.cwd(), demo = false) {
  const home = env.STORY_AGENT_USER_HOME ? resolve(cwd, env.STORY_AGENT_USER_HOME) : undefined;
  const dataRoot = home && demo ? join(home, 'demo')
    : env.STORY_AGENT_DATA_DIR ? resolve(cwd, env.STORY_AGENT_DATA_DIR)
      : home ? join(home, 'data') : resolve(cwd, demo ? 'data/demo' : 'data/live');
  return { dataRoot, staticRoot: resolve(cwd, env.STORY_AGENT_STATIC_DIR || 'dist') };
}
