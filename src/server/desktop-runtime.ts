import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

interface Ready { url: string; pid: number; token: string; }
export async function writeDesktopReady(path: string, ready: Ready) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(ready), { mode: 0o600 }); await rename(temporary, path);
}
export async function removeDesktopReady(path: string, pid: number, token: string) {
  const ready = await readFile(path, 'utf8').then(text => JSON.parse(text) as Ready).catch(() => null);
  if (ready?.pid === pid && ready.token === token) await unlink(path).catch(() => {});
}
