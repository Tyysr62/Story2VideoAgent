import { lstatSync } from 'node:fs';
import { resolve, relative, isAbsolute, join, sep } from 'node:path';

export const payloadRoots = ['app', 'runtime', 'licenses', 'Story2VideoAgent.exe', 'config.example.env', 'INSTALL.txt', 'manifest.json'];
export function assertManagedPath(root, candidate) {
  root = resolve(root); const target = resolve(candidate);
  const approved = ['build', 'release'].some(name => { const rel = relative(join(root, name), target); return rel && !rel.startsWith('..') && !isAbsolute(rel); });
  if (!approved) throw new Error('Packaging output must stay in a child of build/ or release/');
  let current = root;
  for (const part of relative(root, target).split(sep)) {
    current = join(current, part);
    try { if (lstatSync(current).isSymbolicLink()) throw new Error('Packaging output cannot traverse links'); }
    catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }
  return target;
}
export function cleanTemplate(text) {
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z_]*(?:KEY|SECRET|TOKEN|PASSWORD)[A-Z_]*)\s*=\s*(.*?)\s*$/);
    if (match && match[2]) throw new Error('Credential value found in configuration template');
  }
  return text.replace(/^PORT=.*$/m, 'PORT=0');
}
