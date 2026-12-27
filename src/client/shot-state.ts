import type { Storyboard } from '../domain/storyboard.js';

export function draftChanges(props: { board: Storyboard; saved: Storyboard | null; dirty: boolean }, shot: Storyboard['shots'][number]) {
  const saved = props.saved?.shots.find(s => s.id === shot.id);
  const draftImage = props.dirty && (!saved || props.board.style !== props.saved?.style ||
    saved.description !== shot.description || saved.camera !== shot.camera || saved.imagePrompt !== shot.imagePrompt ||
    JSON.stringify(saved.characterRefs) !== JSON.stringify(shot.characterRefs));
  const draftVideo = draftImage || props.dirty && (!saved || saved.videoPrompt !== shot.videoPrompt ||
    saved.duration !== shot.duration || JSON.stringify(saved.audio) !== JSON.stringify(shot.audio) ||
    JSON.stringify(props.saved?.audioProfile) !== JSON.stringify(props.board.audioProfile));
  return { draftImage, draftVideo };
}
