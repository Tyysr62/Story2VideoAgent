export type BatchKind = 'frame' | 'video';
export type Decision = 'generate' | 'reuse' | 'resume' | 'redo';
export type LineItem = {
  shotId: string; index: number; title: string; seconds: number;
  action: Decision; usd: number | null; problem?: string;
};
export interface BatchQuote {
  quoteId: string;
  kind: BatchKind;
  items: LineItem[];
  durations?: number[];
  totalUsd: number | null;
  simulated: boolean;
  checkedAt: string;
  note: string;
}

export function decision(current: boolean, force: boolean, resumable: boolean, previous: boolean): Decision {
  if (current && !force) return 'reuse';
  if (resumable) return 'resume';
  return previous ? 'redo' : 'generate';
}

export function billable(action: Decision) {
  return action === 'generate' || action === 'redo';
}

export function limitError(total: number | null, maxUsd?: number) {
  if (maxUsd === undefined) return '';
  if (!Number.isFinite(maxUsd) || maxUsd < 0) return '预算上限需填写非负美元金额。';
  if (total === null) return '价格未知，无法验证预算上限，已阻止提交。';
  return total > maxUsd ? '预计费用超出本次预算，请减少镜头或调整上限。' : '';
}
