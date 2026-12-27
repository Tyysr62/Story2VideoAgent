import { useEffect, useState } from 'react';
import type { CharacterLibrary, CharacterRef } from '../domain/characters.js';
import type { Project } from '../domain/storyboard.js';
import type { M2View } from './Keyframes.js';
import { catalog, matches, mediaNames, primary, versionStatus, type Entry, type Group, type HistoryFocus, type Version } from './catalog.js';
import { Original, RecordDetails, Versions } from './Versions.js';
import { api } from './api.js';
import './production.css';
import './assets.css';

const states = { running: '生成中', succeeded: '已保存', failed: '生成失败', unknown: '状态待核实' };
const kinds = { storyboard: '分镜版本', prompt: 'Prompt', portrait: '角色图', upload: '上传参考图', image: '镜头预览图', keyframe: '分镜首帧', video: '视频片段', compose: '合成成片' };
interface Props {
  project: Project;
  refreshKey: string;
  library?: CharacterLibrary;
  view?: M2View;
  focus?: HistoryFocus;
  locked: boolean;
  currentShot?: string;
  onBusyChange(value: boolean): void;
  onChanged(): Promise<unknown>;
  onShot(id: string): void;
  onRole(): void;
  onReference(ref: CharacterRef): void;
}
type Tab = '创作资产' | '镜头素材' | '生产记录';
const filters: Record<Tab, Record<string, string>> = {
  创作资产: { all: '全部造型', portrait: '生成角色图', upload: '上传参考图' },
  镜头素材: { all: '全部镜头素材', image: '首帧与预览图', video: '视频片段', compose: '成片' },
  生产记录: { all: '全部生产内容', image: '图片', video: '视频', prompt: 'Prompt 与分镜', failed: '失败与待核实' }
};

export function ProductionLibrary(props: Props) {
  const { project, view, library, focus } = props;
  const base = `/projects/${project.id}`;
  const [data, setData] = useState<{ entries: Entry[] }>();
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>(focus || !library?.characters.length ? '镜头素材' : '创作资产');
  const [opened, setOpened] = useState(focus ? `${focus.kind}:${focus.shotId}` : '');
  const [filter, setFilter] = useState('all');
  const [shot, setShot] = useState(focus?.shotId ?? '');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(30);
  useEffect(() => {
    let stopped = false;
    api<typeof data>(`${base}/production`).then(value => { if (!stopped) setData(value); })
      .catch(e => { if (!stopped) setError(e.message); });
    return () => { stopped = true; };
  }, [base, props.refreshKey]);
  const entries = data?.entries ?? [];
  const { roles, clips } = catalog(entries, project, library, view);
  const shots = project.storyboard?.shots ?? [];
  const currentIndex = Math.max(0, shots.findIndex(s => s.id === props.currentShot));
  const keyword = search.trim().toLowerCase();
  const records = tab === '生产记录';
  const activeGroup = [...roles, ...clips].find(g => g.key === opened && g.versions.length);
  const groups = (tab === '创作资产' ? roles : clips).filter(g =>
    (!shot || g.shotId === shot) &&
    (filter === 'all' || filter === g.kind || filter === 'image' && g.kind === 'keyframe' ||
      g.kind === 'role' && g.versions.some(v => v.entry.kind === filter)) &&
    ([g.title, g.role?.description].join(' ').toLowerCase().includes(keyword) || g.versions.some(v => matches(v.entry, keyword))));
  const history = records ? [...entries].reverse().filter(e =>
    (!shot || e.shotId === shot) && matches(e, keyword) && (filter === 'all' ||
    filter === 'failed' && ['failed', 'unknown'].includes(e.status) ||
    filter === 'image' && e.file?.mime.startsWith('image/') ||
    filter === 'video' && e.file?.mime.startsWith('video/') ||
    filter === 'prompt' && ['prompt', 'storyboard'].includes(e.kind))) : [];
  function switchTab(next: Tab) {
    setTab(next); setSearch(''); setFilter('all'); setShot(''); setLimit(30); setOpened(''); setFeedback('');
  }
  async function change(path: string, body: unknown, message: string) {
    if (busy || props.locked) return;
    setError(''); setFeedback(''); setBusy(true); props.onBusyChange(true);
    try {
      await api(base + path, 'POST', body);
      await props.onChanged();
      setOpened(''); setFeedback(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : '素材切换失败');
      await props.onChanged().catch(() => {});
    } finally { setBusy(false); props.onBusyChange(false); }
  }
  function choose(group: Group, version: Version) {
    if (group.role && version.lookVersion && library) {
      const { characterId, lookId } = group.role;
      return change(`/characters/${characterId}/looks/${lookId}/select-version`,
        { revision: library.revision, versionId: version.lookVersion }, '已切换造型。请到角色库更新镜头引用并重新定稿。');
    }
    if (!view || !group.shotId || !version.compatible) return;
    const args = { revision: view.revision, shotId: group.shotId, entryId: version.entry.id };
    if (group.kind === 'keyframe') return change('/m2/select', args, '已切换首帧。请在生成中心重新确认整组首帧。');
    if (group.kind === 'video') return change('/m2/select-video', {
      ...args, manifestHash: view.manifestHash, selectedId: view.shots.find(s => s.shotId === group.shotId)?.video?.id ?? null
    }, '已切换视频。重新合成后即可查看更新后的成片。');
  }
  return <section className="panel production-library" aria-label="项目生产库">
    <div className="section-row">
      <h2>项目资产库</h2>
      <a className="download" href={`/api${base}/production/export`}>导出项目生产库 ZIP</a>
    </div>
    <div className="library-tabs">
      {(Object.keys(filters) as Tab[]).map((name, i) => <button key={name} aria-pressed={name === tab} onClick={() => switchTab(name)}>
        {name}<small aria-hidden="true">{[roles.length, clips.length, entries.length][i]}</small>
      </button>)}
    </div>
    <div className="production-filters">
      <select aria-label="生产内容类型" value={filter} onChange={e => { setFilter(e.target.value); setLimit(30); }}>
        {Object.entries(filters[tab]).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select>
      {tab !== '创作资产' && <select aria-label="按镜头筛选" value={shot} onChange={e => { setShot(e.target.value); setLimit(30); }}>
        <option value="">所有镜头</option>
        {shots.map((s, i) => <option key={s.id} value={s.id}>{i + 1} · {s.title}</option>)}
      </select>}
      <input type="search" aria-label="搜索生产内容" value={search} onChange={e => { setSearch(e.target.value); setLimit(30); }} placeholder="搜索名称、提示词或模型"/>
      {tab === '创作资产' && library && <button onClick={props.onRole}>管理角色与造型</button>}
    </div>
    {!activeGroup && error && <p role="alert" className="notice error">{error}</p>}
    {feedback && <p className="notice demo" role="status">{feedback}</p>}
    {tab === '镜头素材' && view && !view.shots[0]?.videoCandidates && <p className="notice">当前后台服务版本较旧。视频可预览和下载，切换片段与仅本地合成需要重启新版服务。</p>}
    {tab === '镜头素材' && view?.approved && !project.finalArtifactId && view.shots.every(s => s.videoCandidates && s.videoCurrent) &&
      <div className="local-compose">所有片段已就绪，无需调用模型。
        <button className="primary" disabled={busy || props.locked} onClick={() => void change('/m2/compose',
          { revision: view.revision, manifestHash: view.manifestHash }, '已完成本地合成。')}>仅本地合成</button>
      </div>}
    {!data && !error && <p className="muted">正在读取项目资产…</p>}
    {records ? <>
      <p className="muted">共 {history.length} 条。完整 ZIP 包含素材、提示词、分镜和版本清单，缺失与失败项会在清单中标明。</p>
      <div className="production-grid">{history.slice(0, limit).map(entry =>
        <article key={entry.id} data-testid="production-entry" className="production-entry">
          <Original entry={entry}/>
          <strong>{entry.label}</strong>
          <p className="muted">{kinds[entry.kind]} · {states[entry.status]}</p>
          <RecordDetails entry={entry}/>
        </article>)}</div>
      {history.length > limit && <button onClick={() => setLimit(value => value + 30)}>显示更多生产记录</button>}
    </> : <div className="asset-grid">{groups.map(g => {
      const version = primary(g);
      const entry = version?.entry;
      const video = g.kind === 'video' || g.kind === 'compose';
      const poster = video && entries.find(e => e.kind === 'keyframe' && entry?.dependencies.includes(e.id));
      const linked = g.role && shots[currentIndex]?.characterRefs?.some(r => r.lookVersionId === version?.lookVersion && r.characterId === g.role!.characterId && r.lookId === g.role!.lookId);
      const open = () => { setError(''); setFeedback(''); setOpened(g.key); };
      return <article key={g.key} className="asset-tile">
        <button className="asset-cover" aria-label={`预览${g.title}${mediaNames[g.kind]}`} onClick={entry ? open : props.onRole}>
          {poster ? <Original entry={poster}/> : entry && !video ? <Original key={entry.id} entry={entry}/> : null}
          {video && <span className="play-icon">▶</span>}
          {!entry && <span>添加参考图</span>}
          <small>{g.shotNumber ? `镜头 ${g.shotNumber} · ` : ''}{g.kind === 'role' && entry ? kinds[entry.kind] : mediaNames[g.kind]}</small>
        </button>
        <div className="tile-body">
          <strong>{g.title}</strong>
          <p className="muted">{version ? versionStatus(version) : '待添加'}{g.role && `　·　引用于 ${g.role.usage} 个镜头`}
            {entry?.simulated && ' · 离线测试'}</p>
          {g.role && <p className="role-desc" title={g.role.description}>{g.role.description}</p>}
          <div className="tile-actions">
            {entry && <button onClick={open}>{g.versions.length} 个版本</button>}
            {g.shotNumber && g.shotId && <button onClick={() => props.onShot(g.shotId!)}>回到镜头 {g.shotNumber}</button>}
            {g.role && version?.current && shots.length > 0 && <button disabled={props.locked || linked} onClick={() => props.onReference({
              characterId: g.role!.characterId, lookId: g.role!.lookId, lookVersionId: version.lookVersion!
            })}>{linked ? '已引用' : '引用到镜头 ' + (currentIndex + 1)}</button>}
            {!entry && <button onClick={props.onRole}>管理造型</button>}
            {entry?.url && <a href={`${entry.url}?download=1`} download>下载</a>}
          </div>
        </div>
      </article>;
    })}</div>}
    {data && !(records ? history : groups).length && <div className="asset-empty">
      {keyword || shot || filter !== 'all' ? '没有符合条件的内容，请调整筛选。' :
        records ? '暂无生产记录。' : tab === '镜头素材' ? '生成的首帧、片段与成片会按镜头归档在这里。' : '添加角色并上传或生成参考图后，可在这里切换版本。'}
    </div>}
    {activeGroup && <Versions key={activeGroup.key} group={activeGroup} approved={!!view?.approved} rolesApproved={!!library?.approval}
      locked={busy || props.locked} busy={busy} error={error} onChoose={v => void choose(activeGroup, v)}
      onClose={() => { setOpened(''); setError(''); }}/>}
  </section>;
}
