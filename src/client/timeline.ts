import type { AudioPlan } from '../domain/audio.js';

export function timeline(shots: { duration: number }[]) {
  let total = 0;
  const spans = shots.map(({ duration }, index) => {
    const start = total;
    const length = Number.isFinite(duration) && duration > 0 ? Math.min(60, duration) : 1;
    total += length;
    return { index, start, end: total, length };
  });
  return { total, spans };
}

export function atTime(plan: ReturnType<typeof timeline>, time: number) {
  return plan.spans.find(s => s.end > time) ?? plan.spans[plan.spans.length - 1];
}

export const clock = (seconds: number) =>
  [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(n => String(n).padStart(2, '0')).join(':');

// Captions are a reading-time estimate. No speech synthesis or alignment is requested.
export function subtitle(audio: AudioPlan | undefined, characters: { id: string; name: string }[], fraction: number) {
  if (audio?.mode !== 'speech') return '';
  const lines = audio.dialogue.map(d => ({
    speaker: characters.find(c => c.id === d.characterId)?.name ?? '角色', text: d.text
  }));
  if (audio.narration) lines.push({ speaker: '旁白', text: audio.narration.text });
  const weight = (line: typeof lines[number]) => Math.max(3, [...line.text].length);
  let offset = fraction * lines.reduce((sum, line) => sum + weight(line), 0);
  for (const line of lines) {
    offset -= weight(line);
    if (offset < 0 || line === lines.at(-1)) return `${line.speaker}　${line.text}`;
  }
  return '';
}
