import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { Repository } from '../storage/repository.js';

export interface DesktopControl { token: string; mode?: 'demo' | 'live'; stop(): unknown; }
export function registerDesktopControl(app: FastifyInstance, repo: Repository, control: DesktopControl) {
  if (control.token.length < 32) throw new Error('Desktop control token is too short');
  let closing = false;
  app.addHook('onRequest', async (_req, reply) => { if (closing) return reply.code(503).send({ error: '程序正在退出' }); });
  const authorize = (req: FastifyRequest, reply: FastifyReply) => {
    const actual = Buffer.from(req.headers.authorization ?? ''); const expected = Buffer.from(`Bearer ${control.token}`);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) { void reply.code(403).send({ error: '桌面控制认证失败' }); return false; }
    return true;
  };
  const busy = () => repo.listProjects().some(project => ['planning', 'generating'].includes(project.status)
    || repo.portraits.list(project.id).some(job => job.status === 'running')
    || repo.jobs(project.id).some(job => job.status === 'running')
    || repo.production.list(project.id).some(entry => entry.status === 'running'));
  app.get('/api/desktop/status', async (req, reply) => {
    if (!authorize(req, reply)) return;
    return { status: 'ok', busy: busy(), mode: control.mode ?? 'live' };
  });
  app.post('/api/desktop/stop', async (req, reply) => {
    if (!authorize(req, reply)) return;
    if (busy()) return reply.code(409).send({ error: '仍有规划或生成任务，请完成后再停止服务' });
    closing = true;
    reply.send({ status: 'stopping' });
    setImmediate(() => { void Promise.resolve().then(() => control.stop()).catch(() => app.log.error('Desktop shutdown failed')); });
  });
}
