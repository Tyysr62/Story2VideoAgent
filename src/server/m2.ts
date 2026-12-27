import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { batchSchema, type M2Service } from '../production/m2.js';
export async function registerM2(app: FastifyInstance, service: M2Service) {
  const id = (req: { params: unknown }) => z.object({ id: z.string().min(1).max(150) }).parse(req.params).id;
  app.get('/api/projects/:id/m2', async req => service.view(id(req)));
  app.get('/api/projects/:id/m2/video-limits', async req => service.videoLimits(id(req)));
  const estimate = batchSchema.pick({ shotIds: true, force: true });
  const confirmed = batchSchema.required({ quoteId: true });
  app.post('/api/projects/:id/m2/frames', async req => service.frames(id(req), confirmed.parse(req.body)));
  app.post('/api/projects/:id/m2/estimate-frames', async req => {
    const input = estimate.parse(req.body);
    return service.estimateFrames(id(req), input.shotIds, input.force);
  });
  app.post('/api/projects/:id/m2/estimate-videos', async req => {
    const input = estimate.parse(req.body);
    return service.estimateVideos(id(req), input.shotIds, input.force);
  });
  app.post('/api/projects/:id/m2/videos', async req => service.videos(id(req), confirmed.extend({ manifestHash: z.string().regex(/^[a-f0-9]{64}$/) }).parse(req.body)));
  app.post('/api/projects/:id/m2/select', async req => { const value = z.object({ revision: batchSchema.shape.revision, shotId: z.string().min(1).max(80), entryId: z.string().min(1).max(300) }).parse(req.body); return service.select(id(req), value.revision, value.shotId, value.entryId); });
  const manifest = z.object({ revision: batchSchema.shape.revision, manifestHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
  app.post('/api/projects/:id/m2/select-video', async req => service.selectVideo(id(req), manifest.extend({
    shotId: z.string().min(1).max(80), entryId: z.string().min(1).max(300), selectedId: z.string().min(1).max(300).nullable()
  }).parse(req.body)));
  app.post('/api/projects/:id/m2/compose', async req => {
    const value = manifest.parse(req.body);
    return service.compose(id(req), value.revision, value.manifestHash);
  });
  app.post('/api/projects/:id/m2/approve', async req => { const value = z.object({ revision: batchSchema.shape.revision, manifestHash: z.string().regex(/^[a-f0-9]{64}$/) }).parse(req.body); return service.approve(id(req), value.revision, value.manifestHash); });
}
