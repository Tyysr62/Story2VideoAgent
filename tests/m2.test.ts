import { test, expect, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { Repository } from '../src/storage/repository.js';
import { CharacterService } from '../src/characters/service.js';
import { M2Service, fingerprint, type M2Backend } from '../src/production/m2.js';
import { MockMedia, FfmpegComposer } from '../src/media/ffmpeg.js';
import { board } from './fixtures.js';
import { UncertainSubmission } from '../src/media/openrouter.js';
import { silentAudio } from '../src/domain/audio.js';

test('voice and dialogue edits reuse all keyframes and unrelated videos, archive actual compiled prompts and revoke approval', async () => {
  const { repo, service, id } = await setup();
  await service.frames(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'frames-audio', acceptCost: true });
  await service.approve(id, 2, service.view(id).manifestHash);
  await service.videos(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'video-silent', acceptCost: true, manifestHash: service.view(id).manifestHash });
  const b = repo.getProject(id).storyboard!;
  b.audioProfile = { narratorVoice: '温暖女声', characterVoices: [{ characterId: 'fox', description: '清澈少年声' }] };
  b.shots[0].audio = { ...silentAudio(), mode: 'speech', dialogue: [{ characterId: 'fox', text: '原来，你一直都记得。', delivery: '轻声', placement: 'on_screen' }] };
  repo.saveStoryboard(id, 2, b);
  expect(service.view(id).shots.map(s => s.current)).toEqual([true, true]);
  expect(service.view(id).shots.map(s => s.videoCurrent)).toEqual([false, true]); expect(service.view(id).approved).toBe(false);
  await service.approve(id, 3, service.view(id).manifestHash);
  await service.videos(id, { revision: 3, shotIds: ['shot-1', 'shot-2'], requestId: 'video-spoken', acceptCost: true, manifestHash: service.view(id).manifestHash });
  const videos = repo.production.list(id).filter(e => e.kind === 'video'); expect(videos).toHaveLength(3);
  expect(videos.at(-1)?.prompt).toContain('原来，你一直都记得。'); expect(videos.at(-1)?.prompt).toContain('清澈少年声');
  b.audioProfile.characterVoices[0].description = '低沉男声'; repo.saveStoryboard(id, 3, b);
  expect(service.view(id).shots.map(s => s.current)).toEqual([true, true]); expect(service.view(id).shots.map(s => s.videoCurrent)).toEqual([false, true]);
});

test('an older unfinished cloud task blocks a new submission after prompt compilation changes', async () => {
  const { repo, service, id } = await setup();
  await service.frames(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'legacy-frames', acceptCost: true });
  await service.approve(id, 2, service.view(id).manifestHash);
  repo.production.create({ projectId: id, kind: 'video', shotId: 'shot-1', label: '上个版本的云任务', status: 'failed', inputHash: 'legacy-compiler-hash', providerTaskId: 'already-paid-old-task' });
  await expect(service.videos(id, { revision: 2, shotIds: ['shot-1'], requestId: 'changed-input', acceptCost: true, manifestHash: service.view(id).manifestHash })).rejects.toThrow(/旧版本云任务/);
});

test('a requested voice clip without an audio track is retained as failed and never automatically regenerated', async () => {
  const { root, repo, service, id, backend } = await setup(); const b = repo.getProject(id).storyboard!;
  b.shots[0].audio = { ...silentAudio(), mode: 'speech', narration: { text: '四十年后。', delivery: '' } }; repo.saveStoryboard(id, 2, b);
  await service.frames(id, { revision: 3, shotIds: ['shot-1', 'shot-2'], requestId: 'no-audio-frames', acceptCost: true });
  await service.approve(id, 3, service.view(id).manifestHash); let calls = 0;
  const silent = new MockMedia(); const broken = new M2Service(repo, root, { ...backend, video: async (shot, path, task) => { calls++; task!.persistTaskId('completed-without-audio'); await silent.video({ ...shot, audio: undefined }, path); } }, new FfmpegComposer());
  const result = await broken.videos(id, { revision: 3, shotIds: ['shot-1'], requestId: 'no-audio-video', acceptCost: true, manifestHash: broken.view(id).manifestHash });
  expect(result.shots[0].videoCurrent).toBe(false); expect(result.shots[0].videoError).toContain('音轨'); expect(calls).toBe(1);
  const request = repo.production.list(id).find(e => e.kind === 'video' && e.providerTaskId); expect(request?.status).toBe('failed'); expect(request?.providerTerminal).toBe(true);
  expect(repo.production.list(id).some(e => e.kind === 'video' && e.file?.mime === 'video/mp4')).toBe(true);
});

const close: (() => Promise<void>)[] = []; afterEach(async () => { for (const f of close.splice(0)) await f(); });
async function setup(fail = false, count = 2) {
  const root = await mkdtemp(join(tmpdir(), 'story-m2-')); const repo = new Repository(join(root, 'app.db')); const mock = new MockMedia(); let calls = 0;
  const backend: M2Backend = { ...mock, simulated: true, generationConfig: (kind: string) => ({ model: `fixture-${kind}`, parameters: { resolution: '1K' } }),
    validateKeyframe: async () => ({ provider: 'fixture' }),
    keyframe: async (input: any, output: string) => { calls++; if (fail) throw new UncertainSubmission(); await mock.image({ ...board(1).shots[0], imagePrompt: input.prompt }, output); },
    image: mock.image.bind(mock), video: mock.video.bind(mock),
  };
  const p = repo.createProject('旧信重逢', 2); repo.saveStoryboard(p.id, 0, board(count), true);
  const c = repo.characters.snapshot(p.id).characters[0]; const look = c.looks[0];
  const portrait = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#5890ab' } }).png().toBuffer();
  const chars = new CharacterService(repo, root, { simulated: true, portrait: async () => {} });
  await chars.upload(p.id, repo.characters.snapshot(p.id).revision, c.id, look.id, portrait, 'image/png');
  const b = repo.getProject(p.id).storyboard!; const v = repo.characters.snapshot(p.id).characters[0].looks[0].selectedVersionId;
  b.shots.forEach(s => s.characterRefs![0].lookVersionId = v); repo.saveStoryboard(p.id, 1, b); repo.characters.approve(p.id, repo.characters.snapshot(p.id).revision);
  const service = new M2Service(repo, root, backend, new FfmpegComposer());
  close.push(async () => { await service.idle(); repo.close(); await rm(root, { recursive: true, force: true }); });
  return { root, repo, service, id: p.id, calls: () => calls, backend };
}

const gate = () => { let release!: () => void; const promise = new Promise<void>(r => { release = r; }); return { promise, release }; };

test('keyframes overlap up to three calls and retain every selection when finishing out of order', async () => {
  const { service, id, backend, repo } = await setup(false, 4); const gates = Array.from({ length: 4 }, gate); const started: number[] = []; let active = 0; let peak = 0;
  const original = backend.keyframe!;
  backend.keyframe = async (input, output) => { const n = started.length; started.push(n); peak = Math.max(peak, ++active); try { await gates[n].promise; await original(input, output); } finally { active--; } };
  const work = service.frames(id, { revision: 2, shotIds: board(4).shots.map(s => s.id), requestId: 'parallel-frames', acceptCost: true });
  try {
    await vi.waitFor(() => expect(started).toHaveLength(3)); expect(peak).toBe(3); expect(repo.getProject(id).status).toBe('generating');
    gates[1].release(); await vi.waitFor(() => expect(started).toHaveLength(4));
    gates[3].release(); gates[2].release();
  } finally { gates.forEach(g => g.release()); await work; }
  expect(service.view(id).shots.map(s => s.current)).toEqual([true, true, true, true]);
  expect(Object.keys(repo.m2.get(id).keyframes)).toHaveLength(4); expect(peak).toBe(3);
});

test('parallel videos preserve all selections and compose once in storyboard order after draining', async () => {
  const { root, service, id, backend, repo } = await setup(false, 4); const shotIds = board(4).shots.map(s => s.id);
  await service.frames(id, { revision: 2, shotIds, requestId: 'video-parallel-frames', acceptCost: true });
  await service.approve(id, 2, service.view(id).manifestHash);
  const gates = Array.from({ length: 4 }, gate); const started: string[] = []; const original = backend.video; let active = 0; let peak = 0; const compositions: string[][] = [];
  backend.video = async (shot, output, task) => { const n = shotIds.indexOf(shot.id); started.push(shot.id); peak = Math.max(peak, ++active); try { task!.persistTaskId(`paid-${shot.id}`); await gates[n].promise; await original(shot, output, task); } finally { active--; } };
  const videos = new M2Service(repo, root, backend, { compose: async (paths, output) => { expect(active).toBe(0); compositions.push(paths); await writeFile(output, 'composed'); } });
  const work = videos.videos(id, { revision: 2, shotIds, requestId: 'parallel-videos', acceptCost: true, manifestHash: videos.view(id).manifestHash });
  try {
    await vi.waitFor(() => expect(started).toHaveLength(3)); expect(compositions).toHaveLength(0);
    gates[2].release(); await vi.waitFor(() => expect(started).toHaveLength(4)); gates[3].release(); gates[1].release();
  } finally { gates.forEach(g => g.release()); await work; }
  expect(peak).toBe(3); expect(videos.view(id).shots.every(s => s.videoCurrent)).toBe(true);
  expect(compositions).toEqual([shotIds.map(s => join(root, repo.production.get(id, repo.m2.get(id).videos[s]).file!.path))]);
  expect(repo.getProject(id).status).toBe('ready');
});

test('a parallel failure stops unstarted videos, keeps the project busy while draining and resumes saved IDs', async () => {
  const { root, service, id, backend, repo } = await setup(false, 4); const shotIds = board(4).shots.map(s => s.id);
  await service.frames(id, { revision: 2, shotIds, requestId: 'drain-frames', acceptCost: true }); await service.approve(id, 2, service.view(id).manifestHash);
  const gates = Array.from({ length: 4 }, gate); const started: string[] = []; const original = backend.video; let submits = 0;
  backend.video = async (shot, output, task) => { started.push(shot.id); if (!task!.providerTaskId) { submits++; task!.persistTaskId(`cloud-${shot.id}`); } await gates[shotIds.indexOf(shot.id)].promise; if (shot.id === 'shot-1') throw Error('poll timeout'); await original(shot, output, task); };
  const videos = new M2Service(repo, root, backend, new FfmpegComposer()); const manifestHash = videos.view(id).manifestHash;
  const cleanup = gate(); const outputFile = (videos as any).outputFile.bind(videos);
  vi.spyOn(videos as any, 'outputFile').mockImplementation(async (...args: unknown[]) => {
    if (args[1] === 'application/octet-stream') { await cleanup.promise; throw Error('no partial output'); }
    return outputFile(...args);
  });
  let settled = false;
  const work = videos.videos(id, { revision: 2, shotIds, requestId: 'drain-videos', acceptCost: true, manifestHash }).finally(() => { settled = true; });
  try {
    await vi.waitFor(() => expect(started).toHaveLength(3)); gates[0].release();
    await vi.waitFor(() => expect(repo.production.list(id).find(e => e.providerTaskId === 'cloud-shot-1')?.status).toBe('failed'));
    gates[1].release(); gates[2].release();
    await vi.waitFor(() => expect(videos.view(id).shots.filter(s => s.videoCurrent)).toHaveLength(2));
    expect([...started].sort()).toEqual(shotIds.slice(0, 3));
    expect(settled).toBe(false); expect(repo.getProject(id).status).toBe('generating');
    await expect(videos.videos(id, { revision: 2, shotIds: ['shot-2'], requestId: 'overlap', acceptCost: true, manifestHash })).rejects.toThrow(/正在生产/);
  } finally { gates.forEach(g => g.release()); cleanup.release(); await work; }
  expect([...started].sort()).toEqual(shotIds.slice(0, 3)); expect(repo.getProject(id).status).toBe('awaiting_approval');
  backend.video = async (shot, path, task) => { expect(task!.providerTaskId).toBe('cloud-shot-1'); await original(shot, path, task); };
  await videos.videos(id, { revision: 2, shotIds: ['shot-1'], requestId: 'resume-parallel', acceptCost: true, manifestHash });
  expect(submits).toBe(3); expect(videos.view(id).shots.slice(0, 3).every(s => s.videoCurrent)).toBe(true);
  expect(repo.production.list(id).filter(e => e.kind === 'video' && e.shotId === 'shot-1')).toHaveLength(1);
});

test('local directory failure closes parallel production records without any generation call', async () => {
  const { root, service, id, repo, calls } = await setup(false, 4);
  await mkdir(join(root, 'production'), { recursive: true }); await writeFile(join(root, 'production', id), 'blocked directory');
  await service.frames(id, { revision: 2, shotIds: board(4).shots.map(s => s.id), requestId: 'disk-failure', acceptCost: true });
  const entries = repo.production.list(id).filter(e => e.kind === 'keyframe');
  expect(entries.length).toBeGreaterThan(0); expect(entries.every(e => e.status === 'failed')).toBe(true); expect(calls()).toBe(0);
  expect(repo.getProject(id).status).toBe('awaiting_approval');
});
test('keyframes use role images, keep every candidate and prompt, and reject stale group approval', async () => {
  const { repo, service, id, calls } = await setup();
  const input = service.compile(id, 'shot-1'); expect(input.references).toHaveLength(1); expect(input.prompt).toContain('参考图 1');
  await service.frames(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'first', acceptCost: true });
  expect(calls()).toBe(2); const first = service.view(id); expect(first.shots.every((s: any) => s.current)).toBe(true);
  await service.frames(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'first', acceptCost: true }); expect(calls()).toBe(2);
  await expect(service.frames(id, { revision: 2, shotIds: ['shot-1'], requestId: 'first', acceptCost: true })).rejects.toThrow(/请求编号/);
  await service.approve(id, 2, first.manifestHash); expect(service.view(id).approved).toBe(true);
  await service.frames(id, { revision: 2, shotIds: ['shot-1'], requestId: 'redo', acceptCost: true, force: true });
  expect(calls()).toBe(3); expect(service.view(id).approved).toBe(false); expect(repo.production.list(id).filter(e => e.kind === 'keyframe' && e.status === 'succeeded')).toHaveLength(3);
  await expect(service.approve(id, 2, first.manifestHash)).rejects.toThrow(/清单|过期/);
  const b = repo.getProject(id).storyboard!; b.shots[0].imagePrompt = '修改构图'; repo.saveStoryboard(id, 2, b);
  expect(service.view(id).shots.map((s: any) => s.current)).toEqual([false, true]);
});
test('unknown image submission retains input and blocks another POST for that same input', async () => {
  const { repo, service, id, calls } = await setup(true);
  await service.frames(id, { revision: 2, shotIds: ['shot-1'], requestId: 'unknown', acceptCost: true });
  expect(repo.production.list(id).find(e => e.kind === 'keyframe')).toMatchObject({ status: 'unknown' });
  await expect(service.frames(id, { revision: 2, shotIds: ['shot-1'], requestId: 'again', acceptCost: true })).rejects.toThrow(/未知|核实/); expect(calls()).toBe(1);
});
test('preflight rejects a missing role image before any generation', async () => {
  const { root, repo, service, id, calls } = await setup(); const asset = repo.characters.images(id)[0]; await rm(join(root, asset.path));
  await expect(service.frames(id, { revision: 2, shotIds: ['shot-1'], requestId: 'missing', acceptCost: true })).rejects.toThrow(/丢失/); expect(calls()).toBe(0);
});

test('approved first frames drive selected videos, reuse valid clips, compose in order and remain exportable', async () => {
  const { root, repo, service, id, backend } = await setup();
  await service.frames(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'frames', acceptCost: true });
  await service.approve(id, 2, service.view(id).manifestHash);
  const frames: string[] = []; const mock = new MockMedia();
  backend.video = async (shot, path, task) => { frames.push(task!.firstFrameUrl!); await mock.video(shot, path); };
  const transport = { configured: true, frame: async () => 'https://storage.example/first.png?signature=private-fixture' };
  const videos = new M2Service(repo, root, backend, new FfmpegComposer(), transport);
  await videos.videos(id, { revision: 2, shotIds: ['shot-1'], requestId: 'video-one', acceptCost: true, manifestHash: service.view(id).manifestHash });
  expect(repo.getProject(id).finalArtifactId).toBeNull(); expect(frames).toHaveLength(1);
  await videos.videos(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'video-all', acceptCost: true, manifestHash: service.view(id).manifestHash });
  expect(frames).toHaveLength(2); expect(repo.getProject(id).status).toBe('ready'); expect(repo.getProject(id).finalArtifactId).toBeTruthy();
  expect(JSON.stringify(repo.production.list(id))).not.toContain('private-fixture');
  const before = service.view(id).manifestHash; const b = repo.getProject(id).storyboard!; b.shots[0].videoPrompt = '新运镜'; repo.saveStoryboard(id, 2, b);
  await expect(videos.videos(id, { revision: 3, shotIds: ['shot-1'], requestId: 'stale-video', acceptCost: true, manifestHash: before })).rejects.toThrow(/确认|清单/); expect(frames).toHaveLength(2);
});

test('missing object storage blocks a real billed video before any POST', async () => {
  const { root, repo, service, id, backend } = await setup(); await service.frames(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'frames', acceptCost: true }); await service.approve(id, 2, service.view(id).manifestHash);
  let calls = 0; const real = { ...backend, simulated: false, video: async () => { calls++; } };
  const videos = new M2Service(repo, root, real, new FfmpegComposer());
  await expect(videos.videos(id, { revision: 2, shotIds: ['shot-1'], requestId: 'no-store', acceptCost: true, manifestHash: videos.view(id).manifestHash })).rejects.toThrow(/对象存储/); expect(calls).toBe(0);
});

test('video polling resumes the saved cloud ID after interruption without uploading or submitting again', async () => {
  const { root, repo, service, id, backend } = await setup(); await service.frames(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'frames', acceptCost: true }); await service.approve(id, 2, service.view(id).manifestHash);
  let submits = 0; let fail = true; const mock = new MockMedia();
  backend.video = async (shot, output, task) => { if (!task!.providerTaskId) { submits++; task!.persistTaskId('cloud-saved'); } if (fail) { fail = false; throw Error('poll timeout'); } await mock.video(shot, output); };
  const videos = new M2Service(repo, root, backend, new FfmpegComposer()); const manifestHash = videos.view(id).manifestHash;
  await videos.videos(id, { revision: 2, shotIds: ['shot-1'], requestId: 'first', acceptCost: true, manifestHash });
  await videos.recover(); await videos.videos(id, { revision: 2, shotIds: ['shot-1'], requestId: 'resume', acceptCost: true, manifestHash });
  expect(submits).toBe(1); expect(repo.production.list(id).filter(e => e.kind === 'video')).toHaveLength(1); expect(videos.view(id).shots[0].videoCurrent).toBe(true);
});

test('renaming display labels does not change the actual visual prompt or its fingerprint', async () => {
  const { repo, service, id } = await setup(); const before = service.compile(id, 'shot-1'); const lib = repo.characters.snapshot(id); const c = lib.characters[0];
  repo.characters.updateLook(id, lib.revision, c.id, c.looks[0].id, { name: '青年造型' });
  const after = service.compile(id, 'shot-1'); expect(after.hash).toBe(before.hash); expect(after.prompt).toBe(before.prompt);
});

test('interruption recovers already-written bytes into the production library without a new request', async () => {
  const { root, repo, service, id, calls } = await setup();
  const path = `production/${id}/interrupted.image`; await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), 'already-produced-bytes');
  repo.production.create({ projectId: id, kind: 'keyframe', label: '中断首帧', status: 'running', prompt: '原始输入', outputPaths: [path] });
  repo.updateProject(id, { status: 'generating' }); await service.recover();
  expect(repo.production.list(id).some(e => e.file?.path === path)).toBe(true); expect(calls()).toBe(0);
});

test('a persisted cloud video can resume even if storage configuration is later unavailable', async () => {
  const { root, repo, service, id, backend } = await setup(); await service.frames(id, { revision: 2, shotIds: ['shot-1', 'shot-2'], requestId: 'frames', acceptCost: true }); await service.approve(id, 2, service.view(id).manifestHash);
  const mock = new MockMedia(); let submissions = 0; let pollFails = true;
  const real: M2Backend = { ...backend, simulated: false, validateImageToVideo: async () => {}, video: async (shot, path, task) => { if (!task!.providerTaskId) { submissions++; task!.persistTaskId('paid-existing'); } if (pollFails) { pollFails = false; throw Error('poll error'); } await mock.video(shot, path); } };
  const first = new M2Service(repo, root, real, new FfmpegComposer(), { configured: true, frame: async () => 'https://bucket.example/frame.png' }); const manifestHash = first.view(id).manifestHash;
  await first.videos(id, { revision: 2, shotIds: ['shot-1'], requestId: 'start', acceptCost: true, manifestHash });
  const restarted = new M2Service(repo, root, real, new FfmpegComposer());
  await restarted.videos(id, { revision: 2, shotIds: ['shot-1'], requestId: 'resume-without-upload', acceptCost: true, manifestHash });
  expect(submissions).toBe(1); expect(restarted.view(id).shots[0].videoCurrent).toBe(true);
});

test('M3 reuses a compatible clip and recomposes locally without paying for another generation', async () => {
  const { service, repo, id, backend } = await setup();
  const shots = ['shot-1', 'shot-2'];
  const calls = vi.spyOn(backend, 'video');
  await expect(service.compose(id, 2, service.view(id).manifestHash)).rejects.toThrow(/首帧|视频/);
  await service.frames(id, { revision: 2, shotIds: shots, requestId: 'frames', acceptCost: true });
  const manifestHash = service.view(id).manifestHash;
  await service.approve(id, 2, manifestHash);
  const args = { manifestHash, revision: 2, shotIds: shots, requestId: 'clips', acceptCost: true };
  const original = await service.videos(id, args);
  const previous = original.shots[0].video!.id;
  const finalId = repo.getProject(id).finalArtifactId;
  const next = await service.videos(id, { ...args, requestId: 'retake', force: true, shotIds: ['shot-1'] });
  expect(next.shots[0].videoCandidates).toContainEqual({ id: previous, current: true });
  expect(next.shots[0].video!.id).not.toBe(previous);
  const choose = { revision: 2, shotId: 'shot-1', entryId: previous, manifestHash, selectedId: next.shots[0].video!.id };
  await expect(service.selectVideo(id, { ...choose, entryId: original.shots[1].video!.id })).rejects.toThrow(/不匹配/);
  await expect(service.selectVideo(id, { ...choose, manifestHash: 'bad' })).rejects.toThrow(/清单/);
  const selected = await service.selectVideo(id, choose);
  expect(selected.shots[0].video!.id).toBe(previous);
  expect(selected.shots[1].video!.id).toBe(original.shots[1].video!.id);
  expect(repo.getProject(id).finalArtifactId).toBeNull();
  await expect(service.selectVideo(id, choose)).rejects.toThrow(/已变化/);
  await service.compose(id, 2, manifestHash);
  expect(repo.getProject(id).finalArtifactId).toBe(finalId);
  const b = repo.getProject(id).storyboard!;
  b.shots[0].videoPrompt = '改成跟拍';
  repo.saveStoryboard(id, 2, b);
  const changed = service.view(id);
  await service.approve(id, 3, changed.manifestHash);
  expect(changed.shots[0].videoCandidates.every(c => !c.current)).toBe(true);
  await expect(service.selectVideo(id, { ...choose, revision: 3, selectedId: previous, manifestHash: changed.manifestHash })).rejects.toThrow(/不匹配/);
  await expect(service.compose(id, 3, changed.manifestHash)).rejects.toThrow(/视频/);
  expect(calls).toHaveBeenCalledTimes(3);
});

test('v2.1 completed clips survive a template-only upgrade without re-submitting unchanged shots', async () => {
  const { repo, service, id, backend } = await setup();
  const board = repo.getProject(id).storyboard!;
  for (const shot of board.shots) shot.audio = { ...silentAudio(), mode: 'ambient', ambience: '雨声' };
  repo.saveStoryboard(id, 2, board);
  const originalConfig = backend.generationConfig!;
  let promptVersion = 'story-video-v2.1';
  let audioStrategy = 'explicit';
  backend.generationConfig = kind => kind === 'video'
    ? { model: 'fixture-video', parameters: { resolution: '480p', audioStrategy, promptVersion } }
    : originalConfig(kind);
  const args = { revision: 3, shotIds: ['shot-1', 'shot-2'], acceptCost: true };
  const { manifestHash } = await service.frames(id, { ...args, requestId: 'old-frames' });
  await service.approve(id, 3, manifestHash);
  const originals = await service.videos(id, { ...args, manifestHash, requestId: 'source-files' });
  // Keep the real media files but seed historical records independently of the compatibility code.
  const state = repo.m2.get(id);
  for (const row of originals.shots) {
    const shot = board.shots.find(s => s.id === row.shotId)!;
    const frame = row.entry!;
    const source = repo.production.get(id, row.video!.id);
    const prompt = source.prompt!.split('声音设计（唯一发声依据）：')[0] + [
      '声音设计（唯一发声依据）：', '仅环境声与音效，无人声、无对白、无旁白。', '无旁白。', '环境声：雨声。',
      '音效：无额外音效。', '无配乐，不添加其他说话、哼唱或背景人声。'
    ].join('\n');
    const inputHash = fingerprint({ prompt, duration: shot.duration, frameId: frame.id, frameSha: frame.file!.sha256, config: service.config('video') });
    const saved = repo.production.create({ ...source, id: 'v21-' + shot.id, prompt, inputHash, parameters: { ...source.parameters, promptVersion } });
    state.videos[shot.id] = saved.id;
  }
  repo.m2.save(id, state);
  const generate = vi.spyOn(backend, 'video');
  promptVersion = 'story-video-v2.2';
  const upgraded = service.view(id);
  expect(upgraded.shots.map(s => s.videoCurrent)).toEqual([true, true]);
  expect(upgraded.approved).toBe(true);
  expect(upgraded.shots[0].videoCandidates).toContainEqual({ id: 'v21-shot-1', current: true });
  expect(repo.m2.get(id).approval?.hash).toBe(manifestHash);
  await service.compose(id, 3, upgraded.manifestHash);
  await service.videos(id, { ...args, manifestHash: upgraded.manifestHash, requestId: 'no-charge' });
  expect(generate).not.toHaveBeenCalled();
  audioStrategy = 'different';
  expect(service.view(id).approved).toBe(false);
  expect(service.view(id).shots.some(s => s.videoCurrent)).toBe(false);
  audioStrategy = 'explicit';
  board.shots[0].audio!.ambience = '风声';
  repo.saveStoryboard(id, 3, board);
  const changed = service.view(id);
  expect(changed.approved).toBe(false);
  expect(changed.shots.map(s => s.videoCurrent)).toEqual([false, true]);
  await service.approve(id, 4, changed.manifestHash);
  await service.videos(id, { ...args, revision: 4, manifestHash: changed.manifestHash, requestId: 'one-change' });
  expect(generate).toHaveBeenCalledTimes(1);
  expect(repo.m2.get(id).videos['shot-2']).toBe('v21-shot-2');
});

test('batch quotes distinguish new, reused, resumed and forced shots, and enforce caps before submission', async () => {
  const { service, backend, id, calls, repo } = await setup();
  const shotIds = ['shot-1', 'shot-2'];
  const args = { revision: 2, shotIds, acceptCost: true };
  backend.estimatePortrait = async () => ({ imageUsd: 0.1 });
  const frames = await service.estimateFrames(id, shotIds);
  expect(frames.totalUsd).toBe(0.2);
  await expect(service.frames(id, { ...args, requestId: 'too-high', maxUsd: 0.19, quoteId: frames.quoteId })).rejects.toThrow(/超出/);
  expect(calls()).toBe(0);
  await service.frames(id, { ...args, requestId: 'exact', maxUsd: 0.2, quoteId: frames.quoteId });
  expect((await service.estimateFrames(id, shotIds)).totalUsd).toBe(0);
  expect((await service.estimateFrames(id, shotIds, true)).totalUsd).toBe(0.2);
  const { manifestHash } = service.view(id);
  await service.approve(id, 2, manifestHash);
  const submit = vi.spyOn(backend, 'video');
  const estimate = vi.fn(async () => ({ videoUsd: 0.5 as number | null }));
  backend.estimateImageToVideo = estimate;
  await service.videos(id, { ...args, manifestHash, shotIds: ['shot-1'], requestId: 'first' });
  const mixed = await service.estimateVideos(id, shotIds);
  expect(mixed.items.map(row => [row.action, row.usd])).toEqual([['reuse', 0], ['generate', 0.5]]);
  expect(mixed.totalUsd).toBe(0.5);
  expect((await service.estimateVideos(id, shotIds, true)).items[0].action).toBe('redo');
  const batch = { ...args, manifestHash, quoteId: mixed.quoteId, maxUsd: 0.4, requestId: 'blocked' };
  await expect(service.videos(id, batch)).rejects.toThrow(/超出/);
  estimate.mockResolvedValue({ videoUsd: 0.55 });
  await expect(service.videos(id, { ...batch, maxUsd: 1 })).rejects.toThrow(/重新估算/);
  estimate.mockResolvedValue({ videoUsd: null });
  const unknown = await service.estimateVideos(id, shotIds);
  expect(unknown.totalUsd).toBeNull();
  await expect(service.videos(id, { ...batch, quoteId: unknown.quoteId })).rejects.toThrow(/未知/);
  expect(submit).toHaveBeenCalledTimes(1);
  const selected = service.view(id).shots[0].video!;
  repo.production.update(id, selected.id, { status: 'failed', providerTaskId: 'saved-id', providerTerminal: false });
  const resumed = await service.estimateVideos(id, ['shot-1']);
  expect(resumed.items[0].action).toBe('resume');
  expect(resumed.totalUsd).toBe(0);
});

test('preflight checks model durations for new submissions before spending or starting any video', async () => {
  const { service, backend, id } = await setup();
  const shotIds = ['shot-1', 'shot-2'];
  const args = { revision: 2, shotIds, acceptCost: true };
  await service.frames(id, { ...args, requestId: 'generate-frames' });
  const { manifestHash } = service.view(id);
  await service.approve(id, 2, manifestHash);
  await service.videos(id, { ...args, shotIds: ['shot-1'], manifestHash, requestId: 'original' });
  const submit = vi.spyOn(backend, 'video');
  backend.capabilities = vi.fn(async () => ({ supported_durations: [6, 5, 6] }));
  expect((await service.estimateVideos(id, ['shot-1'])).totalUsd).toBe(0);
  expect(backend.capabilities).not.toHaveBeenCalled();
  const mixed = await service.estimateVideos(id, shotIds);
  expect(mixed.durations).toEqual([5, 6]);
  expect(mixed.items[0].problem).toBeUndefined();
  expect(mixed.items[1].problem).toContain('5 / 6');
  await expect(service.videos(id, { ...args, quoteId: mixed.quoteId, manifestHash, requestId: 'bad-time' })).rejects.toThrow(/镜头 2.*5 \/ 6/);
  expect(submit).not.toHaveBeenCalled();
});
