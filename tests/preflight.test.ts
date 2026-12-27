import { expect, test } from 'vitest';
import { board } from './fixtures.js';
import { requestedSeconds, inspectPlan, durationProblem } from '../src/domain/preflight.js';
import { silentAudio } from '../src/domain/audio.js';
import type { Storyboard } from '../src/domain/storyboard.js';

test('explicit duration detection avoids interpreting scene action as the target', () => {
  expect(requestedSeconds('老爷爷看到信，建议时长30S左右')).toBe(30);
  expect(requestedSeconds('一封旧信。建议时长1min左右')).toBe(60);
  expect(requestedSeconds('建议时长：1 min 30 s')).toBe(90);
  expect(requestedSeconds('全片约 1分30秒')).toBe(90);
  expect(requestedSeconds('制作一个一分钟短片')).toBe(60);
  expect(requestedSeconds('持续3秒后镜头切到家中')).toBeUndefined();
  expect(requestedSeconds('第一个镜头时长6秒')).toBeUndefined();
  expect(requestedSeconds('30秒的短片，停顿2秒。')).toBe(30);
  expect(requestedSeconds('建议时长30-60秒')).toBeUndefined();
});

test('visual and speech checks isolate the affected shot and respect off-screen dialogue', () => {
  const b: Storyboard = board();
  b.shots[1].characterIds = [];
  b.shots[1].audio = { ...silentAudio(), mode: 'speech', dialogue: [
    { characterId: 'fox', text: '原来你也在这里啊', placement: 'on_screen', delivery: '' }
  ] };
  const first = inspectPlan(b, { target: 30, durations: [1, 2] });
  expect(first.some(i => i.code === 'pace' && i.shotId === 'shot-2')).toBe(true);
  expect(first.some(i => i.code === 'speaker' && i.level === 'error')).toBe(true);
  expect(first.some(i => i.code === 'target' && i.level === 'warning')).toBe(true);
  b.shots[1].audio.dialogue[0].placement = 'off_screen';
  b.shots[1].duration = 2;
  expect(inspectPlan(b, { target: 3, durations: [1, 2] })).toEqual([]);
  expect(durationProblem(2, [5, 6])).toContain('5 / 6');
  expect(durationProblem(0)).toBeTruthy();
});

test('missing frames prevent video, reusable clips and invalid model durations are separate', () => {
  const issues = inspectPlan(board(), { durations: [5], frames: [
    { shotId: 'shot-1', current: false, videoCurrent: false },
    { shotId: 'shot-2', current: true, videoCurrent: true }
  ] });
  expect(issues.some(i => i.code === 'frame' && i.shotId === 'shot-1')).toBe(true);
  expect(issues.filter(i => i.code === 'duration').map(i => i.shotId)).toEqual(['shot-1']);
});

test('bind each on-screen role to its selected look and require a reference image', () => {
  const draft: Storyboard = board(1);
  const library = { revision: 1, approval: null, characters: [{ ...draft.characters[0], aliases: [], looks: [
    { id: 'default', name: '默认', selectedVersionId: 'v2', versions: [
      { id: 'v2', createdAt: '', description: '橙色皮毛', imageAssetId: null as string | null }
    ] }
  ] }] };
  expect(inspectPlan(draft, { library })[0].message).toMatch(/缺少角色/);
  draft.shots[0].characterRefs = [{ characterId: 'fox', lookId: 'default', lookVersionId: 'v1' }];
  expect(inspectPlan(draft, { library })[0].message).toMatch(/更新镜头/);
  draft.shots[0].characterRefs[0].lookVersionId = 'v2';
  expect(inspectPlan(draft, { library })[0].message).toMatch(/参考图/);
  library.characters[0].looks[0].versions[0].imageAssetId = 'fox.png';
  expect(inspectPlan(draft, { library })).toEqual([]);
});
