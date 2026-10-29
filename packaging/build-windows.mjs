import { cp, mkdir, readFile, readdir, writeFile, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { assertManagedPath, cleanTemplate, payloadRoots } from './policy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('This build targets Windows x64; build on Windows x64');
const args = process.argv.slice(2); const option = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i+1]; };
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const version = option('--version') || pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Installer version must use major.minor.patch');
const output = assertManagedPath(root, resolve(root, option('--output') || 'release/windows-x64'));
const stage = assertManagedPath(root, join(root, 'build/windows-x64'));
const payload = join(stage, 'payload'); const app = join(payload, 'app');
const dependencyRoot = assertManagedPath(root, join(root, 'build/desktop-deps'));
const node = join(root, 'node_modules/node/bin/node.exe');
const iscc = resolve(root, option('--iscc') || process.env.ISCC_PATH || 'data/build-tools/InnoSetup/ISCC.exe');
if (!existsSync(node) || !existsSync(iscc)) throw Error('Install development dependencies and supply ISCC_PATH (Inno Setup compiler)');
const run = (exe, commandArgs, cwd = root) => execFileSync(exe, commandArgs, { cwd, stdio: 'inherit', windowsHide: true });
const nodeVersion = execFileSync(node, ['--version'], { encoding: 'utf8' }).trim();
const expectedVersion = `v${pkg.devDependencies.node}`; if (nodeVersion !== expectedVersion) throw Error('Bundled Node version mismatch');
run(node, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit']);
run(node, [join(root, 'node_modules/vite/bin/vite.js'), 'build']);
run(node, [join(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.server.json']);
await rm(assertManagedPath(root, stage), { recursive: true, force: true });
await mkdir(app, { recursive: true }); await mkdir(output, { recursive: true });
const lock = await readFile(join(root, 'package-lock.json')); const lockHash = createHash('sha256').update(lock).digest('hex');
const cached = await readFile(join(dependencyRoot, 'cache.json'), 'utf8').then(JSON.parse).catch(() => null);
if (cached?.lockHash !== lockHash || !existsSync(join(dependencyRoot, 'node_modules/sharp/package.json'))) {
  const npmCli = process.env.npm_execpath || option('--npm-cli'); if (!npmCli || !existsSync(npmCli)) throw Error('Run this script with npm run package:win');
  await rm(assertManagedPath(root, dependencyRoot), { recursive: true, force: true }); await mkdir(dependencyRoot, { recursive: true });
  await cp(join(root, 'package.json'), join(dependencyRoot, 'package.json')); await writeFile(join(dependencyRoot, 'package-lock.json'), lock);
  run(node, [npmCli, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], dependencyRoot);
  await writeFile(join(dependencyRoot, 'cache.json'), JSON.stringify({ lockHash, nodeVersion }));
}
await cp(join(root, 'build/server/src'), join(app, 'src'), { recursive: true });
await cp(join(root, 'build/server/tests'), join(app, 'tests'), { recursive: true });
await cp(join(root, 'dist'), join(app, 'dist'), { recursive: true });
await cp(join(dependencyRoot, 'node_modules'), join(app, 'node_modules'), { recursive: true });
await cp(join(root, 'node_modules/ffmpeg-static/ffmpeg.exe'), join(app, 'node_modules/ffmpeg-static/ffmpeg.exe'));
await writeFile(join(app, 'package.json'), JSON.stringify({ name: pkg.name, version, type: 'module', private: true, license: pkg.license }, null, 2));
await mkdir(join(payload, 'runtime'), { recursive: true }); await cp(node, join(payload, 'runtime/node.exe'));
await mkdir(join(payload, 'licenses'), { recursive: true });
await cp(join(root, 'LICENSE'), join(payload, 'licenses/Story2VideoAgent-MIT.txt'));
for (const file of ['ffmpeg.exe.LICENSE', 'ffmpeg.exe.README', 'LICENSE']) await cp(join(root, 'node_modules/ffmpeg-static', file), join(payload, 'licenses', `ffmpeg-${file}`));
const nodeLicenseCache = join(root, 'data/build-tools/node-LICENSE.txt');
if (!existsSync(nodeLicenseCache)) {
  const response = await fetch(`https://raw.githubusercontent.com/nodejs/node/${nodeVersion}/LICENSE`); if (!response.ok) throw Error('Node license download failed');
  await mkdir(dirname(nodeLicenseCache), { recursive: true }); await writeFile(nodeLicenseCache, await response.text());
}
await cp(nodeLicenseCache, join(payload, 'licenses/node-LICENSE.txt'));
await cp(join(root, 'packaging/THIRD-PARTY-NOTICES.txt'), join(payload, 'licenses/THIRD-PARTY-NOTICES.txt'));
await writeFile(join(payload, 'config.example.env'), cleanTemplate(await readFile(join(root, '.env.example'), 'utf8')));
await cp(join(root, 'packaging/INSTALL.txt'), join(payload, 'INSTALL.txt'));
run('go', ['test', './...'], join(root, 'packaging/launcher'));
run('go', ['build', '-trimpath', '-ldflags', '-H=windowsgui -s -w', '-o', join(payload, 'Story2VideoAgent.exe'), '.'], join(root, 'packaging/launcher'));
for (const name of await readdir(payload)) if (!payloadRoots.includes(name)) throw Error('Unexpected payload root');
if (existsSync(join(app, 'node_modules/typescript')) || existsSync(join(app, 'node_modules/vite')) || existsSync(join(app, 'node_modules/tsx'))) throw Error('Development tools included in distribution');
const files = [];
async function inventory(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name); if (entry.isSymbolicLink()) throw Error('Links are not allowed in payload');
    if (entry.isDirectory()) await inventory(path);
    else if (entry.isFile()) { const bytes = await readFile(path); files.push({ path: relative(payload, path).replaceAll('\\', '/'), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }); }
  }
}
await inventory(payload); files.sort((a,b) => a.path.localeCompare(b.path));
await writeFile(join(payload, 'manifest.json'), JSON.stringify({ app: 'Story2VideoAgent', version, platform: 'win32-x64', nodeVersion, lockHash, files }, null, 2));
run(iscc, ['/Q', `/DPayloadDir=${payload}`, `/DReleaseDir=${output}`, `/DAppVersion=${version}`, join(root, 'packaging/windows.iss')]);
const installer = join(output, `Story2VideoAgent-${version}-win-x64-Setup.exe`); const bytes = await readFile(installer);
const sha256 = createHash('sha256').update(bytes).digest('hex');
await writeFile(`${installer}.sha256`, `${sha256}  Story2VideoAgent-${version}-win-x64-Setup.exe\n`);
console.log(JSON.stringify({ installer, bytes: (await stat(installer)).size, sha256, payload, nodeVersion, files: files.length }));
