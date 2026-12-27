import { createContext, useContext, type Dispatch, type SetStateAction, useEffect, useState } from 'react';
import { api } from './api.js';
import { billable, limitError, type BatchKind, type BatchQuote } from '../domain/budget.js';
import './budget.css';

const actionNames = { generate: '首次生成', reuse: '复用原件', resume: '继续查询', redo: '重新生成' };
function dollars(usd: number | null) {
  if (usd === null) return '价格未知';
  if (usd === 0) return '$0.00';
  if (usd < 0.0001) return '< $0.0001';
  return '$' + usd.toFixed(4);
}

export type BudgetChecks = Partial<Record<BatchKind, { summary: string; error?: string; unknown: boolean }>>;
export const BudgetFeedback = createContext<{
  setChecks: Dispatch<SetStateAction<BudgetChecks>>;
  onDurations(values: number[]): void;
  onLocate(id: string): void;
} | null>(null);

interface Props {
  kind: BatchKind;
  base: string;
  selected: string[];
  force: boolean;
  revision: number;
  manifest: string;
  resetKey: string;
  locked: boolean;
  canSubmit: boolean;
  run(fn: () => Promise<unknown>): Promise<void>;
  done(): void;
}
export function BatchBudget({ kind, base, selected, force, revision, manifest, resetKey, locked, canSubmit, run, done }: Props) {
  const feedback = useContext(BudgetFeedback);
  const setChecks = feedback?.setChecks;
  const [limit, setLimit] = useState('');
  const [estimate, setEstimate] = useState<{ key: string; quote: BatchQuote }>();
  const [consent, setConsent] = useState(false);
  const video = kind === 'video';
  const label = video ? '视频' : '首帧';
  const route = video ? 'videos' : 'frames';
  const key = JSON.stringify([resetKey, manifest, revision, selected, force, kind]);
  useEffect(() => { setEstimate(undefined); setConsent(false); }, [key]);
  const quote = estimate?.key === key ? estimate.quote : undefined;
  const maxUsd = limit.trim() === '' ? undefined : Number(limit);
  const error = quote && limitError(quote.totalUsd, maxUsd);
  const billableCount = quote?.items.filter(i => billable(i.action)).length;
  const invalid = quote?.items.filter(i => i.problem);
  useEffect(() => {
    if (!quote || !setChecks) return;
    const summary = label + '预计新增 ' + dollars(quote.totalUsd) + (maxUsd === undefined ? '' : ' · 上限 $' + maxUsd);
    const problem = error || (quote.items.some(i => i.problem) ? '有镜头时长不受支持' : '');
    setChecks(state => ({ ...state, [kind]: { summary, error: problem, unknown: quote.totalUsd === null } }));
    return () => setChecks(state => ({ ...state, [kind]: undefined }));
  }, [kind, quote, error, label, maxUsd, setChecks]);
  const allowed = !invalid?.length && canSubmit && !locked && quote && !error && consent && selected.length > 0;
  async function estimateSelected() {
    setConsent(false);
    setEstimate(undefined);
    const result = await api<BatchQuote>(`${base}/estimate-${route}`, 'POST', { shotIds: selected, force });
    if (!result.quoteId || !result.items) throw new Error('后台版本较旧，请先重启服务再估算。');
    if (result.durations) feedback?.onDurations(result.durations);
    setEstimate({ key, quote: result });
  }
  async function submit() {
    if (!allowed || !quote) return;
    setConsent(false);
    setEstimate(undefined);
    await api(`${base}/${route}`, 'POST', {
      revision, shotIds: selected, requestId: crypto.randomUUID(), acceptCost: true, force, maxUsd,
      quoteId: quote.quoteId, ...(video ? { manifestHash: manifest } : {})
    });
    done();
  }
  return <section className="budget" aria-label={`${label}生成预算`}>
    <div className="budget-row">
      <label>本次上限 / USD
        <input aria-label={`${label}预算上限`} type="number" min="0" step="any" placeholder="留空不限" value={limit}
          disabled={locked} onChange={e => { setLimit(e.target.value); setConsent(false); }}/>
      </label>
      <button disabled={locked || !selected.length} onClick={() => void run(estimateSelected)}>
        {video ? '估算所选视频费用' : '估算首帧费用'}
      </button>
      {quote && <div className="budget-total">预计新增模型费用<strong>{dollars(quote.totalUsd)}</strong></div>}
    </div>
    {quote && <>
      <div className="budget-summary">
        <strong>{quote.items.length} 镜　·　新提交 {billableCount}　·　复用 {quote.items.filter(i => i.action === 'reuse').length}　·　续查 {quote.items.filter(i => i.action === 'resume').length}</strong>
        <small>{quote.simulated ? '离线测试，不调用付费 API' : '仅限制本次估算金额，实际以供应商账单为准。'}</small>
      </div>
      <div className="budget-list">{quote.items.map(item => <div key={item.shotId}>
        <span>{String(item.index + 1).padStart(2, '0')}　{item.title}</span>
        <span>{video ? item.seconds + ' 秒' : '1 张'}</span>
        <span className={billable(item.action) ? 'billable' : ''}>{actionNames[item.action]}</span>
        <strong>{dollars(item.usd)}</strong>
      </div>)}</div>
      <p className="muted">{quote.note}续查已有任务不发新请求，原任务可能已计费。</p>
      {invalid?.map(i => <button className="notice error" key={i.shotId} onClick={() => feedback?.onLocate(i.shotId)}>
        镜头 {i.index + 1} · {i.problem}，前往修改 →
      </button>)}
      {error ? <p role="alert" className="notice error">{error}</p> : invalid?.length ? null : <>
        {quote.totalUsd === null && <p className="notice">供应商未提供完整单价。未设置上限时，确认后仍会按实际用量计费。</p>}
        <label className="checkbox-label"><input type="checkbox" disabled={locked || !canSubmit} checked={consent}
          onChange={e => setConsent(e.target.checked)}/>我确认本次{label}生成费用</label>
      </>}
    </>}
    <button className="primary" disabled={!allowed} onClick={() => void run(submit)}>
      {video ? '生成所选视频并合成' : '生成所选首帧'}
    </button>
  </section>;
}
