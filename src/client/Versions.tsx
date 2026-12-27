import { useEffect, useRef, useState } from 'react';
import { mediaNames, primary, versionStatus, type Entry, type Group, type Version } from './catalog.js';

const timestamp = (entry: Entry) => new Date(entry.createdAt).toLocaleString('zh-CN', { hour12: false });

export function Original({ entry, thumbnail = false }: { entry: Entry; thumbnail?: boolean }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <p className="muted">原文件无法预览，请检查本地素材。</p>;
  if (entry.file?.mime.startsWith('image/')) return <img loading="lazy" src={entry.url} alt={entry.label} onError={() => setMissing(true)}/>;
  if (entry.file?.mime.startsWith('video/')) return <video controls={!thumbnail} muted={thumbnail} preload={thumbnail ? 'none' : 'metadata'} src={entry.url} aria-label={entry.label} onError={() => setMissing(true)}/>;
  return null;
}

export function RecordDetails({ entry }: { entry: Entry }) {
  const [copied, setCopied] = useState('');
  const path = `/api/projects/${entry.projectId}/production/${encodeURIComponent(entry.id)}`;
  async function copy() {
    try { await navigator.clipboard.writeText(entry.prompt!); setCopied('已复制'); }
    catch { setCopied('请展开提示词手动复制'); }
  }
  return <>
    <p className="muted">{timestamp(entry)}{entry.model && ` · ${entry.model}`}{entry.revision != null && ` · 分镜 V${entry.revision}`}
      {entry.simulated && ' · 离线测试'}{entry.legacy && ' · 历史回收'}</p>
    {entry.error && <p className="notice error">{entry.error}</p>}
    {entry.legacy && entry.file && !entry.prompt && <small className="muted">历史素材未记录提示词。</small>}
    <details>
      <summary>查看 Prompt 与生成参数</summary>
      {entry.prompt && <pre>{entry.prompt}</pre>}
      <pre>{JSON.stringify({ id: entry.id, parameters: entry.parameters, dependencies: entry.dependencies, outputId: entry.outputId, content: entry.content }, null, 2)}</pre>
    </details>
    <div className="record-links">
      {entry.prompt && <button onClick={() => void copy()}>{copied || '复制提示词'}</button>}
      {entry.url && <a href={`${entry.url}?download=1`}>下载原文件</a>}
      <a href={`${path}/record`}>下载记录 JSON</a>
      {entry.prompt && <a href={`${path}/prompt`}>下载 Prompt</a>}
    </div>
  </>;
}

interface Props {
  group: Group;
  locked: boolean;
  approved: boolean;
  rolesApproved: boolean;
  busy: boolean;
  error: string;
  onChoose(version: Version): void;
  onClose(): void;
}
export function Versions({ group, locked, approved, rolesApproved, busy, error, onChoose, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [other, setOther] = useState<number>();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const versions = group.versions;
  const first = primary(group)!;
  const others = versions.map((v, i) => ({ v, i })).filter(({ v }) => v !== first).reverse();
  const compare = others.find(({ i }) => i === other) ?? others[0];
  const isRole = group.kind === 'role';
  const isVideo = group.kind === 'video';
  const notice = isRole ? '切换造型会撤销角色定稿。请在角色库更新分镜引用、保存并重新定稿。' :
    isVideo ? '切换视频会保留旧成片。片段齐备后可在本地重新合成。' : '切换首帧后需要重新确认整组首帧，旧视频会保留在资产库。';
  return <dialog className="comparison" aria-label="版本对比" ref={ref}
    onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
    <div className="comparison-head">
      <div><span>{mediaNames[group.kind]}　/　{versions.length} 个版本</span><h2>{group.title}</h2></div>
      <button disabled={busy} onClick={onClose} aria-label="关闭对比">×</button>
    </div>
    {error && <div className="notice error" role="alert">{error}</div>}
    {locked && !busy && <p className="notice">请先保存修改或等待当前任务完成，再切换版本。</p>}
    <div className="compare-grid">
      {[first, ...(compare ? [compare.v] : [])].map((v, column) => {
        const canChoose = !v.current && (!!v.lookVersion || v.compatible);
        const blocked = !isRole && (!rolesApproved || isVideo && !approved);
        return <article className="production-entry" key={v.lookVersion || v.entry.id}>
          <div className="version-bar">
            {column === 0 ? <strong>版本 {versions.indexOf(v) + 1}</strong> :
              <select aria-label="对比版本" value={compare.i} onChange={e => setOther(Number(e.target.value))}>
                {others.map(({ i }) => <option key={i} value={i}>版本 {i + 1}</option>)}
              </select>}
            <span>{versionStatus(v)}</span>
          </div>
          <Original entry={v.entry}/>
          {v.description && <p>{v.description}</p>}
          {v.compatible === false && <p className="muted">当前分镜、参考图或生成参数已变化。该版本仅供预览和下载。</p>}
          {canChoose && <>
            <p className="muted">{blocked ? '请先确认角色和首帧。' : notice}</p>
            <button className="primary" disabled={locked || blocked} onClick={() => onChoose(v)}>
              {isRole ? '使用这个造型' : isVideo ? '使用这个视频' : '使用这个首帧'}
            </button>
          </>}
          <RecordDetails entry={v.entry}/>
        </article>;
      })}
    </div>
  </dialog>;
}
