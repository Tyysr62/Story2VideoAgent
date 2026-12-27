import { useEffect, useRef, useState } from 'react';
import type { Project, Job, Artifact, ProjectEvent, Storyboard } from '../domain/storyboard.js';
import type { CharacterLibrary } from '../domain/characters.js';
import type { PortraitJob } from '../storage/portrait-jobs.js';
import { Characters } from './Characters.js';
import { BudgetFeedback, type BudgetChecks } from './BatchBudget.js';
import { Preflight } from './Preflight.js';
import { Workbench, type Destination, type Target } from './Workbench.js';
import { api } from './api.js';
import { describeEvent } from './event-labels.js';
import type { HistoryFocus } from './catalog.js';
import { ProductionLibrary } from './ProductionLibrary.js';
import { Keyframes, type M2View } from './Keyframes.js';


type Asset = Omit<Artifact, 'path'> & { url: string };
type Detail = { project: Project; jobs: Job[]; artifacts: Asset[]; events: ProjectEvent[]; characterLibrary?: CharacterLibrary; portraitJobs?: PortraitJob[] };
type Config = { plannerConfigured: boolean; mediaConfigured: boolean; simulated: boolean; plannerModel: string; imageModel: string; imageResolution: string; videoModel: string; resolution: string; m2Enabled?: boolean; desktopMode?: boolean };
type Estimate = { videoUsd: number | null; imageUsd: number | null; seconds: number; checkedAt?: string; note?: string; simulated?: boolean };
const statuses: Record<string, string> = { draft: '草稿', planning: '规划中', awaiting_approval: '待确认', approved: '已确认', generating: '生成中', ready: '已成片', failed: '执行失败', queued: '等待', running: '执行中', succeeded: '完成', unknown: '状态待核实' };
const clone = <T,>(value: T): T => structuredClone(value);
export function App() {
  const [config, setConfig] = useState<Config>(); const [projects, setProjects] = useState<Project[]>([]);
  const [id, setId] = useState<string | null>(null); const [detail, setDetail] = useState<Detail>();
  const [draft, setDraft] = useState<Storyboard | null>(null); const [dirty, setDirty] = useState(false);
  const [draftSession, setDraftSession] = useState(0);
  const [story, setStory] = useState(''); const [busy, setBusy] = useState(''); const [error, setError] = useState('');
  const [estimate, setEstimate] = useState<Estimate>();
  const [newV2, setNewV2] = useState<boolean | null>(null);
  const [roleBusy, setRoleBusy] = useState(false); const [roleDraft, setRoleDraft] = useState(false); const selectedProject = useRef<string | null>(null);
  const [projectSession, setProjectSession] = useState(0);
  const [historyFocus, setHistoryFocus] = useState<HistoryFocus>();
  const [page, setPage] = useState<Destination>('work');
  const [shotId, setShotId] = useState<string>();
  const [focusIssue, setFocusIssue] = useState<{ id: string; tab: '画面' | '声音' }>();
  const [budgets, setBudgets] = useState<BudgetChecks>({});
  const [limits, setLimits] = useState<{ projectId: string; durations: number[] }>();
  function locate(id: string, tab: '画面' | '声音' = '画面') {
    navigate('work');
    setShotId(id);
    setFocusIssue({ id, tab });
  }
  const [target, setTarget] = useState<Target>();
  const [view, setView] = useState<M2View>();
  const [draftRevision, setDraftRevision] = useState<number>();
  function navigate(destination: Destination, scope?: Target) {
    document.querySelectorAll('main video').forEach(el => (el as HTMLVideoElement).pause());
    setHistoryFocus(undefined);
    setPage(destination);
    setTarget(scope);
    window.scrollTo(0, 0);
  }
  function leaveProject() {
    if ((dirty || roleDraft) && !window.confirm('存在未保存的分镜或角色修改，确定放弃并离开吗？')) return false;
    setProjectSession(n => n + 1);
    setShotId(undefined);
    setFocusIssue(undefined);
    setLimits(undefined);
    setBudgets({});
    setView(undefined);
    navigate('work');
    return true;
  }
  useEffect(() => {
    if (!dirty && !roleDraft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, roleDraft]);
  const refreshList = async () => setProjects(await api<Project[]>('/projects'));
  async function load(projectId: string, reset = false) {
    const d = await api<Detail>(`/projects/${projectId}`); if (selectedProject.current !== projectId) return d; setDetail(d);
    if (reset) { setDraftRevision(d.project.revision); setDraft(d.project.storyboard ? clone(d.project.storyboard) : null); setDraftSession(value => value + 1); setDirty(false); setEstimate(undefined); }
    return d;
  }
  useEffect(() => { Promise.all([api<Config>('/config').then(setConfig), refreshList()]).catch(e => setError(e.message)); }, []);
  useEffect(() => {
    if (!id) return;
    let stopped = false;
    const timer = setInterval(() => {
      api<Detail>(`/projects/${id}`).then(d => { if (!stopped && selectedProject.current === id) { setDetail(d); void refreshList(); } }).catch(e => { if (!stopped && selectedProject.current === id) setError(e.message); });
    }, 1500);
    return () => { stopped = true; clearInterval(timer); };
  }, [id]);
  async function action(label: string, fn: () => Promise<void>) {
    if (busy) return; setBusy(label); setError('');
    try { await fn(); await refreshList(); } catch (e) { setError(e instanceof Error ? e.message : '操作失败'); }
    finally { setBusy(''); }
  }
  async function select(projectId: string) { if (!leaveProject()) return; await action('加载', async () => { selectedProject.current = projectId; await load(projectId, true); setId(projectId); }); }
  function edit(change: (b: Storyboard) => void) { if (!draft) return; const b = clone(draft); change(b); setDraft(b); setDirty(true); setEstimate(undefined); }
  const project = detail?.project;
  const active = project?.status === 'generating' || project?.status === 'planning' || detail?.portraitJobs?.some(j => j.status === 'running');
  const locked = Boolean(busy || active || roleBusy);
  const currentJobs = detail?.jobs.filter(j => j.revision === project?.revision) || [];
  const completed = currentJobs.filter(j => j.status === 'succeeded').length;
  const final = detail?.artifacts.find(a => a.id === project?.finalArtifactId);
  const asset = (shotId: string, kind: string) => detail?.artifacts.find(a => a.revision === project?.revision && a.shotId === shotId && a.kind === kind);
  const v2 = project?.workflowVersion === 2;
  const library = detail?.characterLibrary;
  const currentBoard = () => draft && v2 && library ? { ...draft, characters: library.characters.map(c => ({ id: c.id, name: c.name, description: c.description })), ...(draft.audioProfile ? { audioProfile: { ...draft.audioProfile, characterVoices: draft.audioProfile.characterVoices.filter(v => library.characters.some(c => c.id === v.characterId)) } } : {}) } : draft;
  const stale = draft && draftRevision !== project?.revision;
  const m2 = Boolean(v2 && project?.storyboard && config?.m2Enabled);
  const frames = view?.revision === project?.revision ? view : undefined;
  const missing = frames?.shots.filter(s => !s.current).length;
  const next = final && !roleDraft ? '查看成片' : roleDraft ? '保存角色修改' : !library?.approval ? '前往角色定稿' :
    !frames ? '查看生成进度' : missing ? `补齐 ${missing} 个首帧` :
    !frames.approved ? '审阅并确认首帧' : frames.shots.every(s => s.videoCurrent) ? '合成视频' : '前往生成视频';
  const nextPage = final && !roleDraft ? 'film' : roleDraft || !library?.approval ? 'roles' : 'generate';
  const sections: [Destination, string][] = [['work', '分镜工作台'], ['story', '故事设定']];
  if (v2) sections.push(['roles', '角色库']);
  if (m2) sections.push(['generate', '生成中心']);
  sections.push(['assets', '资产库'], ['film', '成片']);
  return <div className={project ? 'studio editing' : 'studio'}>
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="Story Agent 首页"><span className="brand-icon">S<span>✦</span></span><span>STORY AGENT<small>让故事，发生。</small></span></a>
      <button className="new-project" disabled={Boolean(busy || roleBusy)} onClick={() => { if (!leaveProject()) return; selectedProject.current = null; setId(null); setDetail(undefined); setDraft(null); setDirty(false); setError(''); setEstimate(undefined); }}>＋ 新建故事</button>
      {project && <nav className="tool-nav" aria-label="创作工具">
        {sections.map(([key, title], i) => <button key={key} aria-current={page === key ? 'page' : undefined}
          disabled={!draft && key !== 'story' && key !== 'assets'}
          onClick={() => navigate(key)}><span aria-hidden="true">0{i + 1}</span>{title}{key === 'film' && final && <i className="dot ready"/>}</button>)}
      </nav>}
      <p className="eyebrow">你的创作</p>
      <nav className="project-list" aria-label="故事列表">{projects.length ? projects.map(p => <button key={p.id} className={id === p.id ? 'selected' : ''} disabled={Boolean(busy || roleBusy)} onClick={() => void select(p.id)}><span>{p.storyboard?.title || p.story.slice(0, 22)}</span><small><i className={`dot ${p.status}`}/>{statuses[p.status]} · V{p.revision}</small></button>) : <p className="empty-list">第一个故事，从这里开始。</p>}</nav>
      <div className="sidebar-bottom"><span className="pill">M3 · 故事工作台</span><p>Pi Agent 驱动规划<br/>云端生成 · 本地合成</p></div>
    </aside>
    <main>
      {!project && <header className="topbar"><span>创作工作室 <span className="slash">/</span> 新建故事</span><span className="connection"><i className="dot ready"/>{config?.simulated ? '离线演示' : 'OpenRouter API'}</span></header>}
      <div className="workspace">
        {config?.simulated && <div className="notice demo">离线联调模式：分镜由固定脚本返回，画面是测试色卡，有声镜头使用测试音，均非真实 AI 生成或配音。</div>}
        {config && (!config.plannerConfigured || !config.mediaConfigured) && <div className="notice">尚未配置 API 密钥。{config.desktopMode ? <>请从开始菜单的“打开配置”编辑本地 <code>.env.local</code>，填写导演与媒体生成所需密钥；保存后停止服务并重新启动。</> : <>请在项目的 <code>.env.local</code> 中填写 <code>DEEPSEEK_API_KEY</code> / <code>OPENROUTER_API_KEY</code>，然后重启服务。</>}密钥只保留在本地。</div>}
        {error && <div className="notice error" role="alert">{error}<button onClick={() => setError('')} aria-label="关闭错误">×</button></div>}
        {!project ? <section className="intro">
          <div className="section-kicker">FROM A SPARK TO A STORY</div>
          <h1>每一个故事，<br/>都值得被看见<span>。</span></h1>
          <p className="lead">写下一个灵感。导演 Agent 会安排节奏、角色与镜头，<br className="desktop-break"/>由你确认分镜，再把文字变成画面。</p>
          <div className="story-input"><label htmlFor="story">你的故事 / 创作要求</label><textarea id="story" value={story} maxLength={20000} onChange={e => setStory(e.target.value)} placeholder="例如：一只小狐狸在月光下经营邮局，某天收到一封寄给太阳的信。温暖的手绘风格，适合一分钟短片。" rows={6}/><div className="input-bottom"><span>AI 自主决定镜头数量，最多 20 个</span><button className="primary" disabled={locked || !story.trim() || !config?.plannerConfigured} onClick={() => void action('规划分镜', async () => {
            const p = await api<Project>('/projects', 'POST', { story, workflowVersion: (newV2 ?? !config?.simulated) ? 2 : 1 }); selectedProject.current = p.id; setId(p.id); await load(p.id, true);
            await api(`/projects/${p.id}/plan`, 'POST', { revision: p.revision }); await load(p.id, true);
          })}>{busy ? `${busy}…` : '开始规划分镜 ↗'}</button></div></div>
          <label className="checkbox-label workflow-choice"><input type="checkbox" checked={newV2 ?? !config?.simulated} onChange={e => setNewV2(e.target.checked)} disabled={locked}/>启用角色参考（V2）<small>角色参考 → 首帧审阅 → 图生视频；取消选择可使用原 V1 成片流程。</small></label>
          <div className="steps"><div><b>01</b><span>写下故事<small>描述情节与创作意图</small></span></div><div><b>02</b><span>打磨分镜<small>查看、编辑并确认版本</small></span></div><div><b>03</b><span>生成成片<small>云端生成，自动拼接</small></span></div></div>
        </section> : <>
          <header className="project-heading">
            <div>
              <h1>{project.storyboard?.title || '新的故事'}</h1>
              <p className="muted">V{project.revision}　·　{statuses[project.status]}　·　{draft?.shots.length || 0} / 20 镜头
                {dirty && '　·　分镜未保存'}{roleDraft && '　·　角色未保存'}{busy && `　·　${busy}中…`}</p>
            </div>
            <div className="actions">
              {draft && <button className={dirty ? 'primary' : ''} disabled={locked || !dirty || !!stale} onClick={() => void action('保存', async () => { await api(`/projects/${id}/storyboard`, 'PUT', { revision: draftRevision, storyboard: currentBoard() }); await load(id!, true); })}>保存分镜</button>}
              {m2 && draft && !dirty && page !== nextPage &&
                <button className="primary" onClick={() => navigate(nextPage)}>{next} →</button>}
              {!draft && <button className="subtle" disabled={locked || dirty || roleDraft || !config?.plannerConfigured} onClick={() => void action('重新规划', async () => { await api(`/projects/${id}/plan`, 'POST', { revision: project.revision }); await load(id!, true); })}>重新规划</button>}
            </div>
          </header>
          {stale && <div className="notice">其他窗口已更新分镜。请先保留本地修改，再重新载入。
            <button onClick={() => void select(project.id)}>重新载入</button></div>}
          {draft && (page === 'work' || page === 'generate') &&
            <Preflight budgets={budgets} key={project.id} projectId={project.id} story={project.story} board={draft} saved={project.storyboard}
              dirty={dirty || roleDraft || !!stale} library={v2 ? library : undefined} view={frames} live={!!config && !config.simulated}
              durations={limits?.projectId === project.id ? limits.durations : undefined}
              onDurations={durations => setLimits({ projectId: project.id, durations })}
              onLocate={locate} onRoles={() => navigate('roles')}/>}
          {page === 'work' && final && frames && !frames.approved && <div className="notice">已有成片可播放。当前分镜或生成配置已变化，重新制作前请在生成中心确认首帧。</div>}
          {project.error && <div className="notice error">{project.error}</div>}
          {project.status === 'planning' && <div className="panel progress-panel">导演正在规划角色、节奏和分镜，请稍候…</div>}
          {!draft && project.storyboard && <button onClick={() => void load(id!, true)}>载入最新分镜</button>}
          {(page === 'story' || !draft) && <section>
            <details open className="brief"><summary>创作原文</summary><p>{project.story}</p></details>
            {!v2 && <div className="notice">当前为 V1 项目，视频尚无角色参考约束。<button disabled={locked || dirty} onClick={() => void action('启用角色参考', async () => { await api(`/projects/${id}/enable-v2`, 'POST', { revision: project.revision }); await load(id!, true); })}>启用角色参考 V2</button></div>}
            {draft && <>
              <section className="board-meta panel"><label>故事标题<input aria-label="故事标题" value={draft.title} disabled={locked} onChange={e => edit(b => { b.title = e.target.value; })}/></label><label>视觉风格<input aria-label="视觉风格" value={draft.style} disabled={locked} onChange={e => edit(b => { b.style = e.target.value; })}/></label><div className="characters"><span className="muted">角色设定</span>{(v2 && library ? library.characters : draft.characters).map(c => <span key={c.id} title={c.description}>{c.name}<small>{c.description}</small></span>)}</div></section>
              <button className="subtle" disabled={locked || dirty || roleDraft || !config?.plannerConfigured} onClick={() => void action('重新规划', async () => { await api(`/projects/${id}/plan`, 'POST', { revision: project.revision }); await load(id!, true); })}>重新规划</button>
            </>}
          </section>}
          <div hidden={page !== 'roles'}>
            {v2 && <div className="notice">参考图驱动首帧，再以已确认首帧生成视频。请依次完成角色定稿、首帧审阅与视频费用确认；生成历史保留在项目生产库。</div>}
            {v2 && library && <Characters key={`${project.id}-${projectSession}`} projectId={project.id} library={library} storyboard={draft} jobs={detail?.portraitJobs ?? []} disabled={locked} boardDirty={dirty} simulated={Boolean(config?.simulated)} imageModel={config?.imageModel ?? '待加载'} imageResolution={config?.imageResolution ?? '待加载'} onBusyChange={setRoleBusy} onDraftChange={setRoleDraft} onChanged={() => load(project.id)} onError={setError}/>}
            {draft && v2 && library && <button disabled={locked} onClick={() => edit(b => { for (const shot of b.shots) { shot.characterRefs = (shot.characterRefs ?? []).map(ref => { const c = library.characters.find(c => c.id === ref.characterId); const look = c?.looks.find(l => l.id === ref.lookId); return look ? { ...ref, lookVersionId: look.selectedVersionId } : ref; }); shot.characterIds = [...new Set(shot.characterRefs.map(r => r.characterId))]; } })}>更新镜头引用到当前造型版本</button>}
          </div>
          {draft && <div hidden={page !== 'work'}>
            <Workbench focusIssue={focusIssue} saved={project.storyboard} visible={page === 'work'} key={project.id} projectId={project.id} board={draft} library={v2 ? library : undefined}
              view={frames} currentId={shotId} select={setShotId} edit={edit} session={draftSession}
              dirty={dirty || roleDraft || !!stale} locked={locked} legacyAsset={asset}
              history={focus => { navigate('assets'); setHistoryFocus(focus); }}
              generate={m2 ? scope => navigate('generate', scope) : undefined}/>
            {!v2 && <section className="approval-bar panel">
              <div><strong>{dirty ? '保存修改后，重新确认当前版本' : project.approvedRevision === project.revision ? `已确认 V${project.revision}` : '分镜准备好了？'}</strong>
              <p>费用以供应商实际账单为准。</p>
              {estimate && <p className="estimate" role="status">{estimate.simulated ? '测试素材 · 不调用付费 API' : `预计视频 $${estimate.videoUsd?.toFixed(3) ?? '未知'} + 图像 ${estimate.imageUsd === null ? '价格待核实' : '$' + estimate.imageUsd.toFixed(3)}`}{estimate.note && <small>{estimate.note}</small>}</p>}</div><div className="actions">
              {!v2 && <><button disabled={locked || dirty || !config?.mediaConfigured} onClick={() => void action('查询报价', async () => setEstimate(await api<Estimate>(`/projects/${id}/estimate`)))}>估算费用</button>
              <button disabled={locked || dirty || project.approvedRevision === project.revision} onClick={() => void action('确认', async () => { await api(`/projects/${id}/approve`, 'POST', { revision: project.revision }); await load(id!); })}>确认 V{project.revision}</button>
              <button className="primary" disabled={locked || dirty || !config?.mediaConfigured || project.approvedRevision !== project.revision || project.status === 'ready'} onClick={() => void action('提交生成', async () => { await api(`/projects/${id}/generate`, 'POST', { revision: project.revision }); await load(id!); })}>{project.status === 'ready' ? '已生成成片' : config?.simulated ? '生成测试成片 ↗' : '调用 API 生成 ↗'}</button></>}
              </div></section>}
          </div>}
          {currentJobs.length > 0 && <section className="panel progress-panel"><div className="section-row"><h2>执行进度</h2><span>{completed} / {currentJobs.length} 任务完成</span></div><progress value={completed} max={currentJobs.length}/><p className="muted">已完成素材自动复用。提交状态不明时会暂停，避免重复计费。</p>{currentJobs.filter(j => j.error).map(j => <p key={j.id} className="notice error">{j.error}</p>)}</section>}
          {page === 'film' && (final ? <section className="panel final-panel"><div className="section-row"><h2>成片预览</h2><a className="download" href={`${final.url}?download=1`}>下载 MP4 ↓</a></div><video controls preload="metadata" src={final.url} aria-label="成片预览"/><p className="muted">{final.simulated ? '测试素材合成 · 有声片段为测试音，非真实 AI 配音' : '云端视频生成 · FFmpeg 本地合成 · 音轨按生成时的分镜计划处理'}</p></section> : <div className="panel">暂无当前版本成片。{m2 ? '请在生成中心完成视频生成与合成。' : '请在工作台确认分镜并生成。'}</div>)}
          <div hidden={page !== 'generate'}>
            {m2 && <BudgetFeedback.Provider value={{ setChecks: setBudgets, onLocate: locate, onDurations: durations => setLimits({ projectId: project.id, durations }) }}>
              <Keyframes key={`frames-${project.id}-${projectSession}`} projectId={project.id} revision={project.revision} onView={setView} target={target} clearTarget={() => setTarget(undefined)} refreshKey={JSON.stringify([project.revision, project.status, library?.revision, detail?.events.at(-1)?.id])} disabled={locked} dirty={dirty || roleDraft || !!stale} rolesApproved={Boolean(library?.approval)} onBusyChange={setRoleBusy} onChanged={() => load(project.id)}/>
            </BudgetFeedback.Provider>}
          </div>
          {page === 'assets' && <ProductionLibrary key={project.id} project={project} library={v2 ? library : undefined}
            refreshKey={JSON.stringify([project.revision, project.status, library?.revision, detail?.events.at(-1)?.id])}
            currentShot={shotId} focus={historyFocus} view={frames} locked={locked || dirty || roleDraft || !!stale}
            onBusyChange={setRoleBusy} onChanged={() => load(project.id)}
            onShot={id => { setShotId(id); navigate('work'); }} onRole={() => navigate('roles')}
            onReference={ref => {
              edit(board => {
                const shot = board.shots.find(s => s.id === shotId) ?? board.shots[0];
                shot.characterRefs = [...(shot.characterRefs ?? []).filter(r => r.characterId !== ref.characterId || r.lookId !== ref.lookId), ref];
                shot.characterIds = [...new Set(shot.characterRefs.map(r => r.characterId))];
              });
              navigate('work');
            }}/>}
          {!!detail?.events.length && <details className="event-log"><summary>执行记录 · {detail.events.length}</summary>{detail.events.slice(-20).reverse().map(e => <div key={e.id}><time dateTime={e.createdAt}>{new Date(e.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}</time><span>{describeEvent(e, { jobs: detail.jobs, portraitJobs: detail.portraitJobs, characterLibrary: library, storyboard: project.storyboard })}</span></div>)}</details>}
        </>}
        <footer><span>STORY AGENT / {v2 ? 'V2 · M3' : 'V1'}</span><span>{config?.simulated ? 'OFFLINE FIXTURES' : `${config?.videoModel || '…'} · ${config?.resolution || '…'}`}</span></footer>
      </div>
    </main>
  </div>;
}
