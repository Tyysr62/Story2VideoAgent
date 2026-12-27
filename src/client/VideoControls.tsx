import { useEffect, useState } from 'react';
import type { Target } from './Workbench.js';
import { BatchBudget } from './BatchBudget.js';
import { api } from './api.js';
import type { M2View } from './Keyframes.js';
export function VideoControls({ base, view, disabled, dirty, run, target, clearTarget }: { target?: Target; clearTarget(): void; base: string; view: M2View; disabled: boolean; dirty: boolean; run(fn: () => Promise<unknown>): Promise<void> }) {
  const [selected, setSelected] = useState<string[]>([]);
  const chosen = target ? [target.shotId] : selected;
  const force = !!target?.force;
  useEffect(() => { setSelected(current => current.length ? current.filter(id => view.shots.some(s => s.shotId === id)) : view.shots.filter(s => !s.videoCurrent).map(s => s.shotId)); }, [view.shots.map(s => `${s.shotId}:${s.videoCurrent}`).join(',')]);
  const locked = disabled || !view.approved; const canGenerate = !locked && (view.transportConfigured || !force && chosen.length > 0 && chosen.every(id => view.shots.some(s => s.shotId === id && (s.videoCurrent || s.videoResumable))));
  return <div className="video-controls">
    <h3>首帧驱动视频</h3>
    {!target && view.approved && view.shots.every(s => s.videoCandidates && s.videoCurrent) && <div className="local-compose">
      当前视频齐备，可直接拼接，不调用生成模型。
      <button disabled={locked} onClick={() => void run(() => api(`${base}/compose`, 'POST',
        { revision: view.revision, manifestHash: view.manifestHash }))}>仅本地合成</button>
    </div>}<p className="muted">模型：{view.videoModel}。可先选择一个镜头试跑。{force ? '本次将重新生成所选片段。' : '已有可用视频会复用。'}全部当前片段齐备后按分镜顺序合成。</p>
    <p className="muted">声音按已保存的分镜计划生成，修改台词后请重新确认清单。请试听中文发音与口型；原生音色描述尚不保证跨镜头固定声线。生产库保留云端原片，静音策略在最终合成时执行。</p>
    {!view.transportConfigured && <p className="notice">请在 .env.local 配置阿里云 OSS 或 S3 兼容对象存储并重启服务，再提交视频。首帧通过限时签名地址传给云端，密钥不进入页面。</p>}
    <div className="production-grid">{view.shots.filter(s => !target || target.shotId === s.shotId).map(s => <article className="production-entry" key={s.shotId}>{s.video?.url && <video src={s.video.url} preload="none" controls aria-label={`${s.title} 视频片段`}/>}<strong>{s.title}</strong><p className="muted">{s.videoCurrent ? '视频当前可用' : s.video ? '旧视频已过期' : '视频待生成'}</p>{s.videoError && <p className="notice error">{s.videoError}</p>}<label className="checkbox-label"><input type="checkbox" checked={chosen.includes(s.shotId)} disabled={locked || !!target} onChange={e => setSelected(current => e.target.checked ? [...current, s.shotId] : current.filter(id => id !== s.shotId))}/>选择{s.title}视频</label></article>)}</div>
    <p className="muted">已选 {chosen.length} 镜。{force ? '本次将重做所选片段。' : '复用与继续查询不计入本次新增费用。'}</p>
    <div className="actions">
      <button disabled={locked || !!target} onClick={() => setSelected(view.shots.filter(s => !s.videoCurrent).slice(0, 1).map(s => s.shotId))}>仅选择一个未完成镜头试跑</button>
      <button disabled={locked || !!target} onClick={() => setSelected(view.shots.map(s => s.shotId))}>选择全部镜头视频</button>
    </div>
    <BatchBudget kind="video" base={base} selected={chosen} force={force} revision={view.revision}
      manifest={view.manifestHash} locked={locked} canSubmit={canGenerate} run={run}
      resetKey={JSON.stringify([target?.shotId, dirty, view.approved, view.shots.map(s => [s.video?.id, s.videoCurrent, s.videoResumable])])}
      done={() => { setSelected([]); clearTarget(); }}/>
  </div>;
}
