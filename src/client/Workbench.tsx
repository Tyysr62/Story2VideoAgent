import { useEffect, useRef, useState } from 'react';
import type { Storyboard } from '../domain/storyboard.js';
import type { CharacterLibrary } from '../domain/characters.js';
import { Reel, type ReelHandle } from './Reel.js';
import { AudioEditor, VoiceProfiles } from './AudioEditor.js';
import { CharacterReferences } from './CharacterReferences.js';
import type { HistoryFocus } from './catalog.js';
import type { M2View } from './Keyframes.js';

export type Destination = 'work' | 'story' | 'roles' | 'generate' | 'assets' | 'film';
export type Target = { shotId: string; kind: 'frame' | 'video'; force: boolean };
type Shot = Storyboard['shots'][number];
interface Props {
  visible: boolean;
  saved: Storyboard | null;
  board: Storyboard;
  projectId: string;
  library?: CharacterLibrary;
  view?: M2View;
  session: number;
  locked: boolean;
  dirty: boolean;
  currentId?: string;
  select(id: string): void;
  edit(fn: (b: Storyboard) => void): void;
  legacyAsset(id: string, kind: string): { url: string } | undefined;
  history(focus: HistoryFocus): void;
  generate?(target: Target): void;
}

function media(props: Props, shot: Shot) {
  const frame = props.view?.shots.find(f => f.shotId === shot.id);
  const image = props.library ? frame?.entry?.url : props.legacyAsset(shot.id, 'image')?.url;
  const video = props.library ? frame?.video?.url : props.legacyAsset(shot.id, 'video')?.url;
  const saved = props.saved?.shots.find(s => s.id === shot.id);
  const draftImage = props.dirty && (!saved || props.board.style !== props.saved?.style ||
    saved.description !== shot.description || saved.camera !== shot.camera || saved.imagePrompt !== shot.imagePrompt ||
    JSON.stringify(saved.characterRefs) !== JSON.stringify(shot.characterRefs));
  const draftVideo = draftImage || props.dirty && (!saved || saved.videoPrompt !== shot.videoPrompt ||
    saved.duration !== shot.duration || JSON.stringify(saved.audio) !== JSON.stringify(shot.audio) ||
    JSON.stringify(props.saved?.audioProfile) !== JSON.stringify(props.board.audioProfile));
  const imageValid = !draftImage && (frame ? frame.current : !!image);
  const videoValid = !draftVideo && (frame ? frame.videoCurrent : !!video);
  const status = videoValid ? '视频就绪' : imageValid ? (video ? '视频待更新' : '首帧就绪') : image || video ? '待更新' : '待生成';
  return { frame, image, video, imageValid, videoValid, status };
}
const number = (i: number) => String(i + 1).padStart(2, '0');

export function Workbench(props: Props) {
  const { board, select, edit, library, locked } = props;
  const index = Math.max(0, board.shots.findIndex(s => s.id === props.currentId));
  const shot = board.shots[index];
  const [tab, setTab] = useState('画面');
  const [rehearsing, setRehearsing] = useState(false);
  const reel = useRef<ReelHandle>(null);
  const jump = (i: number) => { reel.current?.jump(i); select(board.shots[i].id); };
  useEffect(() => { if (!props.visible) setRehearsing(false); }, [props.visible]);
  const [preview, setPreview] = useState<'image' | 'video'>();
  const selected = useRef<HTMLButtonElement>(null);
  const inspector = useRef<HTMLDivElement>(null);
  const { frame, image, video, videoValid, imageValid, status } = media(props, shot);
  const playingVideo = !!video && (preview === 'video' || (!image || (!preview && videoValid)));
  const outdated = playingVideo ? !videoValid : image && !imageValid;
  const disabled = props.locked || props.dirty || !library?.approval || !frame || !!frame.blocked;
  const characters = library?.characters ?? board.characters;
  useEffect(() => {
    setPreview(undefined);
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [shot.id, frame?.video?.id, frame?.entry?.id]);
  useEffect(() => { if (inspector.current) inspector.current.scrollTop = 0; }, [tab, shot.id]);
  return <section className="workbench" aria-label="分镜工作台">
    {rehearsing && props.visible ? <Reel ref={reel} board={board} characters={characters}
      sources={board.shots.map(s => {
        const item = media(props, s);
        const running = item.frame?.videoGenerating;
        return {
          image: item.imageValid ? item.image : undefined,
          video: item.videoValid && !running ? item.video : undefined,
          note: running ? '视频生成中' : item.video && !item.videoValid ? '旧片段待更新' : undefined
        };
      })}
      select={select} exit={() => setRehearsing(false)}/> : <section className="monitor">
      <div className="monitor-head">
        <strong><b>{number(index)}</b> {shot.title}</strong>
        <div className="switches">
          <button onClick={() => setRehearsing(true)}>全片预演</button>
          <button aria-pressed={!playingVideo} disabled={!image} onClick={() => setPreview('image')}>首帧</button>
          <button aria-pressed={playingVideo} disabled={!video} onClick={() => setPreview('video')}>视频</button>
        </div>
      </div>
      <div className="screen">
        {playingVideo ? <video key={video} controls preload="metadata" src={video} aria-label={`镜头 ${index + 1} 视频`}/>
        : image ? <img src={image} alt={`镜头 ${index + 1} 预览`}/>
        : <div className="cue"><span>SHOT {number(index)}　/　{shot.duration} s</span>
          <p>{shot.description || shot.title}</p><small>{shot.camera}　·　分镜脚本预览</small></div>}
        {outdated && <span className="outdated">历史版本 · 输入已变更</span>}
      </div>
      <div className="monitor-foot">
        <span>{props.dirty ? '草稿未保存' : status}　·　{shot.duration} 秒</span>
        <div className="actions">
          {(image || video) && <button onClick={() => props.history({ shotId: shot.id, kind: playingVideo ? 'video' : frame ? 'keyframe' : 'image' })}>历史版本</button>}
          {props.generate && <>
          <button disabled={disabled} onClick={() => props.generate!({ shotId: shot.id, kind: 'frame', force: imageValid })}>{imageValid ? '重做本镜首帧' : '生成本镜首帧'}</button>
          <button disabled={disabled || !props.view?.approved} onClick={() => props.generate!({ shotId: shot.id, kind: 'video', force: videoValid })}>{videoValid ? '重做本镜视频' : '生成本镜视频'}</button>
          </>}
        </div>
      </div>
      {(frame?.blocked || frame?.error || frame?.videoError) && <p className="shot-issue">{frame.blocked || frame.videoError || frame.error}</p>}
    </section>}

    <section className="sequence">
      <div className="sequence-head"><strong>镜头序列</strong>
        <span>{board.shots.length} 个镜头　/　{board.shots.reduce((n, s) => n + s.duration, 0)} 秒</span>
        <button aria-label="上一镜" disabled={!index} onClick={() => jump(index - 1)}>‹</button>
        <button aria-label="下一镜" disabled={index === board.shots.length - 1} onClick={() => jump(index + 1)}>›</button>
      </div>
      <nav className="strip" aria-label="镜头序列">{board.shots.map((s, i) => {
        const item = media(props, s);
        return <button key={s.id} ref={i === index ? selected : null} aria-current={index === i} onClick={() => jump(i)}
          aria-label={`切换到镜头 ${i + 1}，${s.title}，${s.duration} 秒，${item.status}`}>
          <span className="thumb">{item.image ? <img loading="lazy" src={item.image} alt=""/> : <em>{number(i)}</em>}
            <b>{number(i)}</b><small>{s.duration}s</small></span>
          <span className="thumb-title"><i className={item.videoValid ? 'done' : item.imageValid ? 'framed' : ''}/>{s.title}</span>
          <span className="thumb-state">{item.status}</span>
        </button>;
      })}</nav>
    </section>

    <article className="shot-card inspector" onFocusCapture={() => reel.current?.pause()}>
      <div className="inspector-head"><strong>镜头 {number(index)}</strong>
        <div className="switches">{['画面', '声音', '提示词'].map(name =>
          <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</div>
      </div>
      <div className="inspector-body" ref={inspector}>
        {tab === '画面' && <>
          <label>镜头标题<input aria-label={`镜头 ${index + 1} 标题`} value={shot.title} disabled={locked} onChange={e => edit(b => { b.shots[index].title = e.target.value; })}/></label>
          <label>画面描述<textarea aria-label={`镜头 ${index + 1} 描述`} rows={4} value={shot.description} disabled={locked} onChange={e => edit(b => { b.shots[index].description = e.target.value; })}/></label>
          <div className="shot-settings">
            <label>运镜<input aria-label={`镜头 ${index + 1} 运镜`} value={shot.camera} disabled={locked} onChange={e => edit(b => { b.shots[index].camera = e.target.value; })}/></label>
            <label className="seconds">时长 / 秒<input aria-label={`镜头 ${index + 1} 时长`} type="number" min="1" max="60" step="1" value={shot.duration} disabled={locked} onChange={e => edit(b => { b.shots[index].duration = Number(e.target.value); })}/></label>
          </div>
          {library && <CharacterReferences key={shot.id} projectId={props.projectId} library={library} refs={shot.characterRefs ?? []} index={index} disabled={locked} onChange={refs => edit(b => {
            b.shots[index].characterRefs = refs;
            b.shots[index].characterIds = [...new Set(refs.map(r => r.characterId))];
          })}/>}
        </>}
        {tab === '提示词' && <>
          <label>图像提示词<textarea rows={6} value={shot.imagePrompt} disabled={locked} onChange={e => edit(b => { b.shots[index].imagePrompt = e.target.value; })}/></label>
          <label>视频提示词<textarea rows={6} value={shot.videoPrompt} disabled={locked} onChange={e => edit(b => { b.shots[index].videoPrompt = e.target.value; })}/></label>
          <p className="muted">在视频提示词里描述动作和运镜。台词、旁白和音效请在「声音」中编辑。</p>
        </>}
        <div hidden={tab !== '声音'}>
          {board.shots.map((s, i) => <div key={`${props.session}:${s.id}`} hidden={index !== i}>
            <AudioEditor shot={s} characters={characters} disabled={locked} onChange={audio => edit(b => { b.shots[i].audio = audio; })}/>
          </div>)}
          <VoiceProfiles board={board} characters={characters} disabled={locked} onChange={profile => edit(b => { b.audioProfile = profile; })}/>
        </div>
      </div>
    </article>
  </section>;
}
