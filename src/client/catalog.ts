import type { CharacterLibrary } from '../domain/characters.js';
import type { Project } from '../domain/storyboard.js';
import type { ProductionEntry } from '../production/store.js';
import type { M2View } from './Keyframes.js';

export type Entry = Omit<ProductionEntry, 'file' | 'outputPaths'> & {
  file?: { mime: string; bytes: number; sha256: string };
  url?: string;
};
export type MediaKind = 'role' | 'keyframe' | 'image' | 'video' | 'compose';
export type HistoryFocus = { shotId: string; kind: 'keyframe' | 'image' | 'video' };
export type Version = {
  entry: Entry;
  current: boolean;
  compatible?: boolean;
  lookVersion?: string;
  description?: string;
};
export type Group = {
  key: string;
  title: string;
  kind: MediaKind;
  shotId?: string;
  shotNumber?: number;
  role?: { characterId: string; lookId: string; description: string; usage: number };
  versions: Version[];
};
export const mediaNames = { role: '角色造型', keyframe: '首帧', image: '预览图', video: '视频', compose: '成片' };

export function catalog(entries: Entry[], project: Project, library?: CharacterLibrary, view?: M2View) {
  const usable = entries.filter(e => e.status === 'succeeded' && e.url && e.file && /^(image|video)\//.test(e.file.mime));
  const byId = new Map(usable.map(e => [e.id, e]));
  const referenced = new Set<string>();
  const shots = project.storyboard?.shots ?? [];
  const roles: Group[] = [];
  for (const character of library?.characters ?? []) {
    for (const look of character.looks) {
      const versions: Version[] = [];
      for (const version of look.versions) {
        const entry = version.imageAssetId && byId.get(`character:${version.imageAssetId}`);
        if (!entry) continue;
        referenced.add(entry.id);
        versions.push({ entry, lookVersion: version.id, description: version.description, current: version.id === look.selectedVersionId });
      }
      const selected = look.versions.find(v => v.id === look.selectedVersionId);
      const usage = shots.filter(s => s.characterRefs?.some(r => r.characterId === character.id && r.lookId === look.id)).length;
      roles.push({
        key: `role:${character.id}:${look.id}`, kind: 'role', title: `${character.name} · ${look.name}`, versions,
        role: { characterId: character.id, lookId: look.id, description: selected?.description || character.description, usage }
      });
    }
  }
  const media = new Map<string, Group>();
  for (const entry of usable) {
    const kind = entry.kind;
    if (kind === 'portrait' || kind === 'upload') {
      if (!referenced.has(entry.id)) roles.push({ key: entry.id, title: entry.label, kind: 'role', versions: [{ entry, current: false }] });
      continue;
    }
    if (kind !== 'compose' && kind !== 'keyframe' && kind !== 'image' && kind !== 'video') continue;
    const i = shots.findIndex(s => s.id === entry.shotId);
    const key = `${kind}:${entry.shotId ?? (kind === 'compose' ? 'final' : entry.id)}`;
    const group = media.get(key) ?? {
      key, kind, title: kind === 'compose' ? '完整成片' : shots[i]?.title || entry.label,
      shotId: entry.shotId, shotNumber: i >= 0 ? i + 1 : undefined, versions: [] as Version[]
    };
    const frame = view?.shots.find(s => s.shotId === entry.shotId);
    const picked = kind === 'keyframe' ? frame?.entry : kind === 'video' ? frame?.video : undefined;
    const candidates = kind === 'keyframe' ? frame?.candidates : kind === 'video' ? frame?.videoCandidates : undefined;
    const current = kind === 'compose' ? [entry.id, entry.outputId, entry.legacy ? entry.id.replace(/^legacy:/, '') : undefined].includes(project.finalArtifactId ?? '') :
      project.workflowVersion === 2 ? picked?.id === entry.id : i >= 0 && entry.revision === project.revision;
    const compatible = candidates?.find(c => c.id === entry.id)?.current ??
      (kind === 'video' && current && !frame?.videoCurrent ? false : undefined);
    group.versions.push({ entry, current, compatible });
    media.set(key, group);
  }
  const clips = Array.from(media.values()).sort((a, b) =>
    (a.shotNumber ?? Infinity) - (b.shotNumber ?? Infinity) || Number(a.kind === 'video') - Number(b.kind === 'video'));
  return { roles, clips };
}

export function primary(group: Group) {
  return group.versions.find(v => v.current) ?? group.versions.at(-1);
}
export function versionStatus(version: Version) {
  if (version.compatible === false) return '已过期';
  if (version.current) return '当前使用';
  if (version.compatible || version.lookVersion) return '可切换';
  return '已归档';
}
export function matches(entry: Entry, keyword: string) {
  return [entry.label, entry.prompt, entry.model, entry.error, entry.shotId, entry.id].join(' ').toLowerCase().includes(keyword);
}
