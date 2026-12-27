import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import type { Storyboard } from '../domain/storyboard.js';
import { atTime, clock, subtitle, timeline } from './timeline.js';
import './reel.css';

export interface ReelHandle { jump(index: number): void; pause(): void }
interface Props {
  ref: Ref<ReelHandle>;
  board: Storyboard;
  characters: Storyboard['characters'];
  images: (string | undefined)[];
  select(id: string): void;
  exit(): void;
}

export function Reel({ ref, board, characters, images, select, exit }: Props) {
  const container = useRef<HTMLElement>(null);
  const plan = useMemo(() => timeline(board.shots), [board.shots]);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [captions, setCaptions] = useState(true);
  const [full, setFull] = useState(false);
  const [badImage, setBadImage] = useState<string>();
  const span = atTime(plan, time);
  const { index, start, length } = span;
  const shot = board.shots[index];
  const image = images[index] !== badImage ? images[index] : undefined;
  const caption = subtitle(shot.audio, characters, (time - start) / length);
  const cursor = useRef(0);
  const previousPlan = useRef(plan);
  function seek(next: number) {
    cursor.current = Math.max(0, Math.min(plan.total, next));
    setTime(cursor.current);
    if (cursor.current === plan.total) setPlaying(false);
  }
  function jump(i: number) {
    setPlaying(false);
    if (plan.spans[i]) seek(plan.spans[i].start);
  }
  useImperativeHandle(ref, () => ({ jump, pause: () => setPlaying(false) }));
  useLayoutEffect(() => {
    if (plan !== previousPlan.current) {
      const old = atTime(previousPlan.current, cursor.current);
      const next = plan.spans[old.index] ?? plan.spans[0];
      setPlaying(false);
      seek(next.start + Math.min(cursor.current - old.start, next.length - 0.01));
      previousPlan.current = plan;
    }
  }, [plan]);
  useLayoutEffect(() => { select(shot.id); }, [shot.id, select]);
  useEffect(() => {
    const pause = () => { if (document.hidden) setPlaying(false); };
    const fullscreen = () => setFull(document.fullscreenElement === container.current);
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
    document.addEventListener('visibilitychange', pause);
    document.addEventListener('fullscreenchange', fullscreen);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('visibilitychange', pause);
      document.removeEventListener('fullscreenchange', fullscreen);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  async function toggleFull() {
    if (full) {
      if (document.fullscreenElement === container.current) await document.exitFullscreen();
      setFull(false);
    } else {
      try { await container.current!.requestFullscreen(); } catch { setFull(true); }
    }
  }
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let timer: number;
    function tick(now: number) {
      if (now - last >= 30) {
        seek(cursor.current + (now - last) / 1000 * rate);
        last = now;
      }
      if (cursor.current < plan.total) timer = requestAnimationFrame(tick);
    }
    timer = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(timer);
  }, [playing, rate, plan]);

  return <section className={`monitor reel${full ? ' expanded' : ''}`} ref={container} aria-label="全片预演">
    <div className="monitor-head">
      <strong><b>{String(index + 1).padStart(2, '0')}</b> {shot.title}</strong>
      <div className="switches"><button onClick={exit}>回到单镜</button><button aria-pressed>分镜预演</button></div>
    </div>
    <div className="screen">
      {image ? <img key={image} src={image} alt={`镜头 ${index + 1} 预演首帧`} onError={() => setBadImage(image)}/> :
        <div className="cue"><span>SHOT {index + 1}　/　{length} s</span>
          <p>{shot.description || shot.title}</p><small>{shot.camera}　·　分镜脚本</small></div>}
      {captions && caption && <div className="reel-caption">{caption}</div>}
    </div>
    <div className="reel-deck">
      <div className="reel-ruler">
        <div className="reel-ticks">{plan.spans.map(s =>
          <span key={s.index} style={{ flex: s.length }} className={s.index === index ? 'here' : ''}/>)}</div>
        <input type="range" aria-label="预演进度" aria-valuetext={`${clock(time)} / ${clock(plan.total)}`}
          min={0} max={plan.total} step="0.01" value={time} onChange={e => seek(Number(e.target.value))}/>
      </div>
      <div className="reel-controls">
        <button aria-label="向前一镜" disabled={!index} onClick={() => jump(index - 1)}>Ⅰ‹</button>
        <button className="transport" aria-label={playing ? '暂停预演' : '播放预演'} onClick={() => {
          if (time >= plan.total) seek(0);
          setPlaying(!playing);
        }}>{playing ? 'Ⅱ' : '▶'}</button>
        <button aria-label="向后一镜" disabled={index + 1 === plan.spans.length} onClick={() => jump(index + 1)}>›Ⅰ</button>
        <span className="timecode">{clock(time)} / {clock(plan.total)}</span>
        <select aria-label="预演速度" value={rate} onChange={e => setRate(Number(e.target.value))}>
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map(x => <option key={x} value={x}>{x}×</option>)}
        </select>
        <button aria-pressed={captions} onClick={() => setCaptions(!captions)}>字幕</button>
        <button aria-label={full ? '退出全屏' : '全屏预演'} onClick={() => void toggleFull()}>{full ? '退出全屏' : '全屏'}</button>
      </div>
      <small>按分镜时长播放　·　字幕时间为估算　·　不调用生成模型</small>
    </div>
  </section>;
}
