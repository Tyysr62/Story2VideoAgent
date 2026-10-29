import { config as dotenv } from 'dotenv';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createServer } from 'node:net';
import { Repository } from '../storage/repository.js';
import { Workflow } from '../workflow/workflow.js';
import { PiDirector } from '../director/pi-director.js';
import { FfmpegComposer, MockMedia } from '../media/ffmpeg.js';
import { OpenRouterMedia, DEFAULT_IMAGE_MODEL, DEFAULT_IMAGE_RESOLUTION, DEFAULT_VIDEO_MODEL } from '../media/openrouter.js';
import { createApp } from './app.js';
import { resolveDirectorConfig } from '../config/providers.js';
import { CharacterService } from '../characters/service.js';
import { M2Service } from '../production/m2.js';
import { createFrameTransport } from '../media/frame-transport.js';
import { MediaQueue, resolveConcurrency } from '../media/queue.js';
import { runtimeEnvFile, resolveRuntimePaths } from '../config/runtime.js';
import { writeDesktopReady, removeDesktopReady, acquireDesktopInstance } from './desktop-runtime.js';

dotenv({ path: runtimeEnvFile(process.env), quiet: true });
const desktopToken = process.env.STORY_AGENT_DESKTOP_TOKEN;
const readyFile = process.env.STORY_AGENT_READY_FILE;
if (Boolean(desktopToken) !== Boolean(readyFile) || desktopToken && desktopToken.length < 32) throw new Error('Desktop launch configuration is incomplete');
const mediaQueue = new MediaQueue(resolveConcurrency(process.env));
const host = '127.0.0.1'; const port = Number(process.env.PORT || 4310);
// Reject an already occupied port before opening the live database or recovering jobs.
await new Promise<void>((resolve, reject) => {
  const probe = createServer(); probe.once('error', reject);
  probe.listen({ host, port }, () => probe.close(error => error ? reject(error) : resolve()));
});
const demo = process.argv.includes('--demo');
const { dataRoot: root, staticRoot } = resolveRuntimePaths(process.env, process.cwd(), demo); await mkdir(root, { recursive: true });
// The desktop profile also owns runtime.json, regardless of demo/live data isolation.
const releaseProfile = process.env.STORY_AGENT_USER_HOME ? acquireDesktopInstance(resolve(process.env.STORY_AGENT_USER_HOME), 'profile') : () => {};
const releaseInstance = acquireDesktopInstance(root);
const repo = new Repository(join(root, 'story.db'));
const orKey = process.env.OPENROUTER_API_KEY || '';
const director = resolveDirectorConfig(process.env);
let planner = new PiDirector({ ...director, allowedDurations: Array.from({ length: 11 }, (_, i) => i + 5) });
if (demo) {
  const { board } = await import('../../tests/fixtures.js'); const { scriptedStream } = await import('../../tests/scripted-model.js');
  planner = new PiDirector({ apiKey: 'test-fixture', stream: (...args) => demoStream(...args) });
  let demoStream = scriptedStream(board(Number(process.env.STORY_AGENT_DEMO_SHOTS || 3)));
  const original = planner.plan.bind(planner); planner.plan = (...args) => { demoStream = scriptedStream(board(Number(process.env.STORY_AGENT_DEMO_SHOTS || 3))); return original(...args); };
}
const media = demo ? new MockMedia() : new OpenRouterMedia({ apiKey: orKey, videoModel: process.env.VIDEO_MODEL, imageModel: process.env.IMAGE_MODEL, resolution: process.env.VIDEO_RESOLUTION || '480p', imageResolution: process.env.IMAGE_RESOLUTION, diagnosticRoot: join(root, 'diagnostics') });
const workflow = new Workflow(repo, planner, media, new FfmpegComposer(), root, mediaQueue);
const m2 = new M2Service(repo, root, media, new FfmpegComposer(), demo ? undefined : createFrameTransport(), mediaQueue);
const characters = new CharacterService(repo, root, demo ? { simulated: true, validatePortraitReference: async () => ({}), portrait: (prompt, output) => media.image({ id: 'portrait-fixture', title: '测试角色图', description: prompt, camera: '正面', imagePrompt: prompt, videoPrompt: prompt, duration: 1, characterIds: [] }, output) } : media as OpenRouterMedia, mediaQueue);
let stopping = false;
const app = await createApp({ repo, workflow, characters, m2, dataRoot: root, staticRoot,
  ...(desktopToken && readyFile ? { desktop: { token: desktopToken, mode: demo ? 'demo' : 'live', stop: () => shutdown() } } : {}), publicConfig: {
  plannerConfigured: demo || Boolean(director.apiKey), mediaConfigured: demo || Boolean(orKey), simulated: demo,
  plannerProvider: demo ? 'offline-fixture' : director.provider,
  plannerModel: demo ? 'Pi 脚本模型替身（非真实 AI）' : director.model, imageModel: demo ? '测试色卡' : process.env.IMAGE_MODEL || DEFAULT_IMAGE_MODEL, imageResolution: demo ? '测试色卡尺寸' : process.env.IMAGE_RESOLUTION || DEFAULT_IMAGE_RESOLUTION,
  videoModel: demo ? '测试片段' : process.env.VIDEO_MODEL || DEFAULT_VIDEO_MODEL, resolution: process.env.VIDEO_RESOLUTION || '480p', maxShots: 20, characterLibraryEnabled: true, m2Enabled: true,
  imageConcurrency: mediaQueue.limits.image, videoConcurrency: mediaQueue.limits.video,
  desktopMode: Boolean(desktopToken && readyFile),
} });
await characters.recover();
await m2.recover();
await workflow.recover();
const address = await app.listen({ host, port });
if (readyFile && desktopToken) await writeDesktopReady(readyFile, { url: address, pid: process.pid, token: desktopToken, mode: demo ? 'demo' : 'live' });
console.log(`Story Agent: ${address}${demo ? ' [OFFLINE TEST FIXTURES — NOT AI MEDIA]' : ''}`);
async function shutdown() {
  if (stopping) return; stopping = true;
  await app.close(); await characters.idle(); await m2.idle(); await workflow.idle(); repo.close();
  if (readyFile && desktopToken) await removeDesktopReady(readyFile, process.pid, desktopToken);
  releaseInstance();
  releaseProfile();
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void shutdown(); });
