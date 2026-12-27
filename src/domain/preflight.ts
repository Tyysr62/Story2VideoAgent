import { speechLengthWarning } from './audio.js';
import type { CharacterLibrary } from './characters.js';
import type { Storyboard } from './storyboard.js';

export interface PlanIssue {
  code: 'target' | 'duration' | 'pace' | 'speaker' | 'role' | 'frame';
  level: 'warning' | 'error';
  message: string;
  shotId?: string;
  index?: number;
  tab?: '声音' | '画面';
}
export interface CheckOptions {
  target?: number;
  durations?: number[];
  library?: CharacterLibrary;
  frames?: { shotId: string; current: boolean; videoCurrent: boolean; videoResumable?: boolean; blocked?: string }[];
}

// Only match an explicit whole-film brief. Pauses, ranges and shot directions are ambiguous.
export function requestedSeconds(story: string): number | undefined {
  const normalized = story.normalize('NFKC').replace(/\s/g, '')
    .replace(/(?<=\d)min(?:ute)?s?(?![a-z])/giu, '分钟')
    .replace(/(?<=\d)sec(?:ond)?s?(?![a-z])/giu, '秒')
    .replace(/[一二两三四五六七八九](?=分钟)/gu,
      c => String(c === '两' ? 2 : '零一二三四五六七八九'.indexOf(c)));
  const candidates: number[] = [];
  for (const clause of normalized.split(/[，,。；;！!?？]/u)) {
    if (/镜头|分镜|停顿|持续|\d(?:秒|分钟|分|s)?[-~至到–—]\d/iu.test(clause)) continue;
    const match = clause.match(/(?:(\d+)分(?:钟)?(\d+(?:\.\d+)?(?:秒|s))?|(\d+(?:\.\d+)?)(?:秒|s\b))/iu);
    if (!match) continue;
    const before = clause.slice(0, match.index);
    const after = clause.slice(match.index! + match[0].length);
    if (!/(?:时长|片长|全片|总长|视频长度|成片)(?:建议|控制在|在|为|约|大约|是|:)*$/u.test(before)
      && !/^(?:左右|钟|的)*(?:短片|影片|动画|视频|电影)/u.test(after)
      && !(/^(?:约|大约)?$/u.test(before) && /^(?:左右|钟)?$/u.test(after))) continue;
    const seconds = Number(match[1] ?? 0) * 60 + parseFloat(match[2] ?? match[3] ?? '0');
    if (Number.isFinite(seconds) && seconds > 0) candidates.push(seconds);
  }
  return new Set(candidates).size === 1 ? candidates[0] : undefined;
}

export function durationProblem(seconds: number, supported?: number[]) {
  if (!(seconds > 0 && Number.isFinite(seconds))) return '镜头时长需要大于 0 秒';
  if (supported?.length && !supported.includes(seconds)) return `当前模型不支持 ${seconds} 秒，请改为 ${supported.join(' / ')} 秒`;
}

export function inspectPlan(board: Storyboard, options: CheckOptions = {}): PlanIssue[] {
  const { target, durations, library, frames } = options;
  const issues: PlanIssue[] = [];
  const total = board.shots.reduce((sum, shot) => sum + shot.duration, 0);
  if (target && Math.abs(total - target) > Math.max(1, target * 0.1)) {
    issues.push({ code: 'target', level: 'warning', message: `时长偏差 · 比目标${total > target ? '长' : '短'} ${Number(Math.abs(total - target).toFixed(2))} 秒，可逐镜调整` });
  }
  const ids = new Set((library?.characters ?? board.characters).map(c => c.id));
  board.shots.forEach((shot, index) => {
    const at = { shotId: shot.id, index };
    const frame = frames?.find(f => f.shotId === shot.id);
    const problem = durationProblem(shot.duration, frame?.videoCurrent || frame?.videoResumable ? undefined : durations);
    if (problem) issues.push({ ...at, code: 'duration', level: 'error', message: problem });
    const pace = speechLengthWarning(shot.audio, shot.duration);
    if (pace) issues.push({ ...at, code: 'pace', tab: '声音', level: 'warning', message: pace });
    for (const line of shot.audio?.dialogue ?? []) {
      if (!ids.has(line.characterId) || (line.placement === 'on_screen' && !shot.characterIds.includes(line.characterId))) {
        issues.push({ ...at, code: 'speaker', tab: '声音', level: 'error', message: !ids.has(line.characterId)
          ? '台词角色已失效，请重新选择说话人' : '画内说话人没有出镜，请绑定角色或改为画外发声' });
        break;
      }
    }
    const refs = shot.characterRefs ?? [];
    let roleError = shot.characterIds.some(id => !ids.has(id)) ? '出镜角色不存在，请重新绑定' : '';
    if (library && !roleError) {
      if (shot.characterIds.some(id => !refs.some(r => r.characterId === id))) roleError = '缺少角色造型引用，请重新绑定';
      for (const ref of refs) {
        const person = library.characters.find(c => c.id === ref.characterId);
        const look = person?.looks.find(l => l.id === ref.lookId);
        const version = look?.versions.find(v => v.id === ref.lookVersionId);
        if (!person || !shot.characterIds.includes(ref.characterId) || !version || look?.selectedVersionId !== version.id) {
          roleError = '角色或造型版本已变化，请更新镜头引用';
        } else if (!version.imageAssetId) roleError = `${person.name} 尚无参考图，请到角色库定稿`;
        if (roleError) break;
      }
    }
    if (roleError || frame?.blocked) issues.push({ ...at, code: 'role', level: 'error', message: roleError || frame!.blocked! });
    else if (frames && !frame?.current && !frame?.videoCurrent) issues.push({ ...at, code: 'frame', level: 'error', message: '视频缺少有效首帧，请先补齐或选择可用版本' });
  });
  return issues;
}
