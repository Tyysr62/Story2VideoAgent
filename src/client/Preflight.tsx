import { useRef, useState } from 'react';
import type { Storyboard } from '../domain/storyboard.js';
import type { CharacterLibrary } from '../domain/characters.js';
import type { BudgetChecks } from './BatchBudget.js';
import type { M2View } from './Keyframes.js';
import { inspectPlan, requestedSeconds, type PlanIssue } from '../domain/preflight.js';
import { draftChanges } from './shot-state.js';
import { api } from './api.js';
import './preflight.css';

interface Props {
  board: Storyboard;
  budgets: BudgetChecks;
  saved: Storyboard | null;
  dirty: boolean;
  story: string;
  library?: CharacterLibrary;
  view?: M2View;
  projectId: string;
  live: boolean;
  durations?: number[];
  onDurations(values: number[]): void;
  onLocate(id: string, tab: '画面' | '声音'): void;
  onRoles(): void;
}
export function Preflight(props: Props) {
  const { board, library, view, durations } = props;
  const details = useRef<HTMLDetailsElement>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const target = requestedSeconds(props.story);
  const total = Number(board.shots.reduce((n, shot) => n + shot.duration, 0).toFixed(2));
  const frames = view?.shots.map(frame => {
    const shot = board.shots.find(s => s.id === frame.shotId);
    if (!shot || !props.dirty) return frame;
    const { draftImage, draftVideo } = draftChanges(props, shot);
    return { ...frame, blocked: draftImage ? undefined : frame.blocked, current: !draftImage && frame.current,
      videoCurrent: !draftVideo && frame.videoCurrent, videoResumable: !draftVideo && frame.videoResumable };
  });
  const issues = inspectPlan(board, { target, durations, library, frames });
  const checks = props.dirty ? [] : Object.values(props.budgets).filter(c => c !== undefined);
  const errors = issues.filter(i => i.level === 'error').length + checks.filter(c => c.error).length;
  const warnings = issues.filter(i => i.level === 'warning').length + checks.filter(c => c.unknown && !c.error).length;
  const reuse = frames?.filter(f => f.videoCurrent).length;
  function locate(issue: PlanIssue) {
    if (details.current) details.current.open = false;
    props.onLocate(issue.shotId ?? board.shots[0].id, issue.tab ?? '画面');
  }
  async function checkModel() {
    setChecking(true);
    setError('');
    try {
      const data = await api<{ durations: number[] }>(`/projects/${props.projectId}/m2/video-limits`);
      props.onDurations(data.durations);
    } catch (e) { setError(e instanceof Error ? e.message : '无法查询模型时长'); }
    finally { setChecking(false); }
  }
  return <section className="preflight" aria-label="生成前检查">
    <details ref={details}>
      <summary>
        <strong>生成前检查</strong>
        <span>计划 {total} 秒{target && `　·　目标 ${target} 秒`}{frames && `　·　可复用 ${reuse} / ${frames.length} 镜视频`}</span>
        {checks.map(c => <span key={c.summary} className={c.error ? 'bad' : c.unknown ? 'warn' : ''}>{c.summary}</span>)}
        <b className={errors ? 'bad' : warnings ? 'warn' : ''}>
          {errors ? `${errors} 项待解决` : warnings ? '建议调整' : '基础检查通过'}{warnings > 0 && ` · ${warnings} 条建议`}
        </b>
      </summary>
      <div className="check-body">
        {checks.map(c => c.error && <p className="bad" key={c.summary}>{c.summary} · {c.error}</p>)}
        {props.dirty && <p>按当前草稿检查，保存后再核对可复用素材和费用。</p>}
        {library && !library.approval && <p>生成首帧前，请先确认角色和参考图。 <button onClick={props.onRoles}>前往角色库</button></p>}
        {view && props.live && <p>
          {durations?.length ? `新视频可选时长 · ${durations.join(' / ')} 秒` : durations ? '模型未提供可选时长，提交前将再次校验。' : '估算新视频费用时会自动核对模型时长。'}
          {' '}<button disabled={checking} onClick={() => void checkModel()}>{checking ? '查询中…' : '核对模型时长'}</button>
          {error && <span className="bad" role="alert">{error}</span>}
        </p>}
        <p>台词按每秒 4 字估算。{target ? '计划时长偏差超过 10% 且超过 1 秒时提醒。' : '未识别到明确的全片目标时长。'}
          {view && '新增费用和预算上限按生成中心所选镜头核算。'}</p>
        {!!issues.length && <div className="check-list">
          {issues.map(i => <button key={`${i.shotId}-${i.code}`} onClick={() => locate(i)}>
            <span className={i.level === 'error' ? 'bad' : 'warn'}>{i.level === 'error' ? '待解决' : '建议'}</span>
            <strong>{i.index !== undefined ? `镜头 ${i.index + 1}` : '全片'}</strong>
            <span>{i.message}</span><span aria-hidden="true">→</span>
          </button>)}
        </div>}
      </div>
    </details>
  </section>;
}
