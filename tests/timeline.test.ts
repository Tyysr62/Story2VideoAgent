import { describe, it, expect } from 'vitest';
import { timeline, atTime, subtitle, clock } from '../src/client/timeline.js';
import { silentAudio } from '../src/domain/audio.js';

describe('planned time', () => {
  it.each([1, 3, 20])('locates all %i shots including exact boundaries', count => {
    const plan = timeline(Array.from({ length: count }, (_, i) => ({ duration: i + 1 })));
    expect(plan.total).toBe(count * (count + 1) / 2);
    for (const s of plan.spans) {
      expect(atTime(plan, s.start).index).toBe(s.index);
      expect(atTime(plan, s.end - 0.001).index).toBe(s.index);
    }
    expect(atTime(plan, plan.total).index).toBe(count - 1);
    expect(atTime(plan, -4).index).toBe(0);
    expect(clock(125)).toBe('02:05');
  });
  it('keeps invalid live edits finite without changing the draft', () => {
    const shots = [{ duration: 0 }, { duration: NaN }, { duration: Infinity }];
    expect(timeline(shots).total).toBe(3);
    expect(shots[0].duration).toBe(0);
  });
  it('places dialogue then narration using relative text length', () => {
    const audio = { ...silentAudio(), mode: 'speech' as const, dialogue: [
      { characterId: 'fox', text: '好久不见', placement: 'on_screen' as const, delivery: '' }
    ], narration: { text: '天亮了', delivery: '' } };
    expect(subtitle(audio, [{ id: 'fox', name: '小狐狸' }], 0)).toContain('小狐狸');
    expect(subtitle(audio, [], 0.99)).toContain('天亮了');
    expect(subtitle(silentAudio(), [], 0)).toBe('');
  });
});
