import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

interface Ready { url: string; pid: number; token: string; mode: 'demo' | 'live'; }
/** The OS releases this independent lock even if the launcher or backend crashes. */
export function acquireDesktopInstance(root: string, scope: 'data' | 'profile' = 'data'): () => void {
  let lease: DatabaseSync | undefined;
  try {
    lease = new DatabaseSync(join(root, scope === 'profile' ? '.profile-lock.sqlite' : '.instance-lock.sqlite'));
    lease.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE');
  } catch {
    lease?.close(); throw new Error('本地数据目录已被占用，或实例锁不可用；未打开业务数据库，请先停止已有服务');
  }
  let closed = false;
  return () => { if (closed) return; closed = true; lease!.exec('ROLLBACK'); lease!.close(); };
}
export async function writeDesktopReady(path: string, ready: Ready) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(ready), { mode: 0o600 }); await rename(temporary, path);
}
export async function removeDesktopReady(path: string, pid: number, token: string) {
  const ready = await readFile(path, 'utf8').then(text => JSON.parse(text) as Ready).catch(() => null);
  if (ready?.pid === pid && ready.token === token) await unlink(path).catch(() => {});
}
