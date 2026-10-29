import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertManagedPath } from './policy.mjs';

const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--app-dir');
const app = assertManagedPath(root, resolve(root, i >= 0 ? process.argv[i+1] : 'build/windows-x64/payload'));
const base = assertManagedPath(root, join(root, 'build/desktop-smoke')); await mkdir(base, { recursive: true });
const home = await mkdtemp(join(base, '用户数据-'));
const launcher = join(app, 'Story2VideoAgent.exe');
const env = { ...process.env, PATH: join(process.env.WINDIR || 'C:/Windows', 'System32'), NODE_PATH: '', NODE_OPTIONS: '', OPENROUTER_API_KEY: '', DEEPSEEK_API_KEY: '', FFMPEG_PATH: '', PORT: '' };
delete env.PORT; // An empty inherited PORT would override dotenv's PORT=0.
let demo = true;
const launchArgs = () => ['--home', home, '--headless', '--no-browser', ...(demo ? ['--demo'] : [])];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, ms = 90000) { const start = Date.now(); let last; while (Date.now()-start < ms) { try { const result = await check(); if (result) return result; } catch (error) { last = error; } await pause(200); } throw last || Error('Smoke timeout'); }
let child, state;
const start = async () => {
  child = spawn(launcher, launchArgs(), { env, cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let exited = false, output = ''; child.once('exit', () => { exited = true; }); child.on('error', e => { exited = true; output += e.message; });
  child.stderr.on('data', bytes => { output += bytes.toString(); });
  state = await waitFor(async () => {
    if (exited) throw Error('Launcher exited: ' + output);
    const value = JSON.parse(await readFile(join(home, 'runtime.json'), 'utf8'));
    assert.match(value.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const r = await fetch(value.url+'/api/health'); return r.ok ? value : null;
  });
  return state;
};
const api = async (path, method = 'GET', body) => {
  const response = await fetch(state.url+'/api'+path, { method, ...(body === undefined ? {} : { headers: { 'Content-Type':'application/json' }, body:JSON.stringify(body) }) });
  const value = await response.json(); assert.ok(response.ok, `${path}: HTTP ${response.status} ${value.error || ''}`); return value;
};
const stop = async () => {
  const process = child;
  await exec(launcher, ['--home', home, '--stop', '--headless'], { env, windowsHide: true, timeout:15000 });
  await waitFor(() => process.exitCode !== null, 15000);
  assert.equal(process.exitCode, 0);
  await assert.rejects(readFile(join(home, 'runtime.json')));
  child = undefined;
};
const report = { home, app, cleanPath:env.PATH, checks:[] };
try {
  await start();
  const configPath = join(home, '.env.local'); const original = await readFile(configPath, 'utf8'); assert.match(original, /^PORT=0/m);
  assert.equal((await api('/config')).simulated, true);
  assert.ok((await (await fetch(state.url)).text()).includes('/assets/'));
  report.checks.push('bundled Node serves API and UI without system Node/npm');
  const status = JSON.parse((await exec(launcher, ['--home',home,'--status','--headless'], {env,windowsHide:true,timeout:15000})).stdout);
  assert.equal(status.pid, state.pid);
  await exec(launcher, launchArgs(), { env, windowsHide:true, timeout:15000 });
  await exec(launcher, launchArgs().map(value => value === home ? home.toUpperCase() : value), { env, windowsHide:true, timeout:15000 });
  assert.equal(JSON.parse(await readFile(join(home, 'runtime.json'), 'utf8')).pid, state.pid);
  assert.equal(await readFile(configPath, 'utf8'), original);
  report.checks.push('duplicate launch reuses the same authenticated process and configuration');
  await assert.rejects(exec(launcher, launchArgs().filter(value => value !== '--demo'), { env, windowsHide:true, timeout:15000 }));
  assert.equal((await api('/config')).simulated, true);
  report.checks.push('case-insensitive home reuses the process and demo/live mismatch is rejected');
  const picture = join(home, 'fixture.png');
  await exec(join(app,'runtime/node.exe'), ['--input-type=commonjs','-e', "require('sharp')({create:{width:64,height:64,channels:3,background:'#5286a4'}}).png().toFile(process.argv[1]).catch(()=>process.exit(1))",picture], {env,cwd:join(app,'app'),windowsHide:true,timeout:15000});
  assert.ok((await readFile(picture)).length > 0); report.checks.push('bundled sharp native module and DLLs load');
  const project = await api('/projects','POST',{ story:'安装包离线声音与合成验收',workflowVersion:1 });
  let planned = await api(`/projects/${project.id}/plan`,'POST',{revision:0});
  planned.storyboard.shots[0].audio = {mode:'speech',dialogue:[{characterId:'fox',text:'嗯，原来你还记得。',delivery:'轻笑，停半拍',placement:'on_screen'}],narration:null,ambience:'细雨',soundEffects:['翻信声'],music:'none'};
  planned = await api(`/projects/${project.id}/storyboard`,'PUT',{revision:planned.revision,storyboard:planned.storyboard});
  await api(`/projects/${project.id}/approve`,'POST',{revision:planned.revision});
  await api(`/projects/${project.id}/generate`,'POST',{revision:planned.revision});
  const busyStop = await exec(launcher,['--home',home,'--stop','--headless'],{env,windowsHide:true,timeout:15000}).then(() => false, () => true);
  assert.equal(busyStop,true); report.checks.push('active generation blocks stop instead of killing jobs');
  const finished = await waitFor(async () => { const d = await api(`/projects/${project.id}`); if(d.project.status==='failed') throw Error(d.project.error); return d.project.status==='ready' ? d : null; });
  const video = await fetch(state.url+'/api/artifacts/'+finished.project.finalArtifactId); assert.equal(video.status,200);
  const videoPath = join(home,'smoke-result.mp4'); await writeFile(videoPath,Buffer.from(await video.arrayBuffer()));
  await exec(join(app,'app/node_modules/ffmpeg-static/ffmpeg.exe'),['-hide_banner','-loglevel','error','-i',videoPath,'-f','null','-'],{env,windowsHide:true,timeout:30000});
  report.checks.push('packaged Pi offline transport, SQLite and bundled FFmpeg produce a decodable MP4');
  const snapshot = await api('/projects');
  await stop(); await start(); assert.deepEqual(await api('/projects'),snapshot); assert.equal(await readFile(configPath,'utf8'),original);
  report.checks.push('safe stop and relaunch preserve database and local configuration');
  await stop();
  const configured = original.replace(/^IMAGE_CONCURRENCY=.*$/m,'IMAGE_CONCURRENCY=2').replace(/^VIDEO_CONCURRENCY=.*$/m,'VIDEO_CONCURRENCY=1');
  await writeFile(configPath,configured); demo = false; await start();
  const realConfig = await api('/config'); assert.equal(realConfig.simulated,false); assert.equal(realConfig.plannerConfigured,false); assert.equal(realConfig.mediaConfigured,false);
  await assert.rejects(exec(launcher, [...launchArgs(), '--demo'], { env, windowsHide:true, timeout:15000 }));
  assert.equal(realConfig.imageConcurrency,2); assert.equal(realConfig.videoConcurrency,1); assert.deepEqual(await api('/projects'),[]);
  await stop(); assert.equal(await readFile(configPath,'utf8'),configured);
  report.checks.push('real mode reads external local configuration and keeps demo projects isolated without API calls');
  report.ok = true;
  const reportPath = join(home,'smoke-report.json'); await writeFile(reportPath,JSON.stringify(report,null,2));
  console.log(JSON.stringify({ok:true,report:reportPath,checks:report.checks}));
} catch(error) {
  if(child && state) {
    try { await waitFor(async()=>{ const r=await fetch(state.url+'/api/desktop/status',{headers:{Authorization:`Bearer ${state.token}`}}); return r.ok && !(await r.json()).busy; },30000); await stop(); } catch { /* retain failed isolated runtime for diagnosis rather than killing paid work */ }
  }
  const log = await readFile(join(home,'logs/server.log'),'utf8').catch(()=> '');
  console.error(log.slice(-4000)); throw error;
}
