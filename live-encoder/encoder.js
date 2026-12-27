// AI Civilization YouTube live encoder.
// Captures the ?live=1 page in headless Chrome (CDP screencast) and pipes
// frames to ffmpeg -> RTMP YouTube. Stream key comes ONLY from env
// YOUTUBE_STREAM_KEY and is never logged (ffmpeg stderr is redacted).
// Cycle: LIVE_MINS streaming, REST_MINS stopped, repeat. Auto-restart on crash.
// DRY_RUN=1 writes an MP4 file instead of RTMP (no key needed).
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const env = process.env;
const CFG = {
  url: env.LIVE_URL || 'https://desihasidaily.github.io/ai-civilization/?live=1',
  width: +(env.WIDTH || 1280), height: +(env.HEIGHT || 720), fps: +(env.FPS || 24),
  liveMins: +(env.LIVE_MINS || 60), restMins: +(env.REST_MINS || 15),
  dryRun: env.DRY_RUN === '1', drySeconds: +(env.DRY_SECONDS || 10),
  outputFile: env.OUTPUT_FILE || path.join(__dirname, 'dry-run.mp4'),
  rtmpBase: env.RTMP_URL || 'rtmp://a.rtmp.youtube.com/live2',
  key: env.YOUTUBE_STREAM_KEY || '',
  healthPort: +(env.HEALTH_PORT || env.PORT || 8790),
  videoBitrate: env.VIDEO_BITRATE || '2500k',
};
const state = { phase: 'starting', startedAt: new Date().toISOString(), frames: 0,
  restarts: 0, cycle: 0, lastError: null, keyConfigured: !!CFG.key, dryRun: CFG.dryRun };
const log = (...a) => console.log(new Date().toISOString(), ...a);
const redact = s => CFG.key ? String(s).split(CFG.key).join('[KEY]') : String(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function findChrome() {
  if (env.CHROME_PATH) return env.CHROME_PATH;
  const roots = [path.join(__dirname, 'chrome-headless-shell'), '/usr/bin'];
  for (const root of roots) {
    try {
      const stack = [root];
      while (stack.length) {
        const d = stack.pop();
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) stack.push(p);
          else if (/^(chrome-headless-shell|chrome|chromium)$/.test(e.name)) return p;
        }
      }
    } catch {}
  }
  return null;
}

async function launchPage() {
  const exe = findChrome();
  if (!exe) throw new Error('Chrome not found. Run: npx @puppeteer/browsers install chrome-headless-shell@stable  (or set CHROME_PATH)');
  const proxy = env.HTTPS_PROXY || env.https_proxy || '';
  const proxyArg = proxy ? ['--proxy-server=' + proxy.replace(/\/\/[^@]*@/, '//')] : [];
  const browser = await puppeteer.launch({ executablePath: exe, headless: true,
    args: [...proxyArg, '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required',
      `--window-size=${CFG.width},${CFG.height}`] });
  const page = await browser.newPage();
  if (proxy) { try { const u = new URL(proxy);
    if (u.username) await page.authenticate({ username: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password) }); } catch {} }
  await page.setViewport({ width: CFG.width, height: CFG.height });
  const url = CFG.url + (CFG.url.includes('?') ? '&' : '?') +
    `liveMins=${CFG.liveMins}&restMins=${CFG.restMins}`;
  log('opening', url.replace(/key=[^&]*/i, 'key=[KEY]'));
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await sleep(10000); // world + overlay settle (ads/analytics may hang, ignore)
  return { browser, page };
}

function startFfmpeg() {
  // Audio: gentle generated ambient pad (original sine chords, copyright-free).
  // Headless tab-audio capture is not included; page voice stays on the website.
  const pad = '[1:a][2:a][3:a]amix=inputs=3:duration=first,tremolo=f=0.1:d=0.6,volume=0.5[a]';
  const args = ['-hide_banner', '-loglevel', 'warning',
    '-use_wallclock_as_timestamps', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-i', 'pipe:0',
    '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100',
    '-f', 'lavfi', '-i', 'sine=frequency=261.63:sample_rate=44100',
    '-f', 'lavfi', '-i', 'sine=frequency=329.63:sample_rate=44100',
    '-filter_complex', pad, '-map', '0:v', '-map', '[a]',
    '-r', String(CFG.fps), '-vf', `scale=${CFG.width}:${CFG.height},format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', CFG.videoBitrate,
    '-maxrate', CFG.videoBitrate, '-bufsize', '5000k', '-g', String(CFG.fps * 2),
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100'];
  if (CFG.dryRun) args.push('-t', String(CFG.drySeconds), '-movflags', '+faststart', '-y', CFG.outputFile);
  else args.push('-f', 'flv', `${CFG.rtmpBase}/${CFG.key}`);
  const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  ff.stderr.on('data', d => { const s = redact(d).trim(); if (s) log('[ffmpeg]', s.slice(0, 300)); });
  ff.stdin.on('error', () => {});
  return ff;
}

async function streamOnce(seconds) {
  const { browser, page } = await launchPage();
  const ff = startFfmpeg();
  let ffDone = false;
  ff.on('exit', code => { ffDone = true; if (code) state.lastError = 'ffmpeg exit ' + code; });
  const client = await page.createCDPSession();
  client.on('Page.screencastFrame', async ev => {
    state.frames++;
    try { ff.stdin.write(Buffer.from(ev.data, 'base64')); } catch {}
    try { await client.send('Page.screencastFrameAck', { sessionId: ev.sessionId }); } catch {}
  });
  await client.send('Page.startScreencast',
    { format: 'jpeg', quality: 72, maxWidth: CFG.width, maxHeight: CFG.height, everyNthFrame: 1 });
  state.phase = CFG.dryRun ? 'dry-run' : 'live';
  log(state.phase, 'for', seconds, 'seconds');
  const t0 = Date.now();
  while ((Date.now() - t0) / 1000 < seconds && !ffDone) await sleep(500);
  try { await client.send('Page.stopScreencast'); } catch {}
  try { ff.stdin.end(); } catch {}
  await Promise.race([new Promise(r => ff.on('exit', r)), sleep(8000).then(() => ff.kill('SIGKILL'))]);
  await browser.close().catch(() => {});
  if (ffDone && state.lastError && !CFG.dryRun) throw new Error(state.lastError);
}

function serveLocalPage() { // optional: stream bundled copy, no external page fetch
  const root = path.join(__dirname, 'local-page');
  http.createServer((req, res) => {
    const f = path.join(root, req.url.split('?')[0] === '/' ? 'index.html' : req.url.split('?')[0]);
    fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); res.end(); }
      else { res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); res.end(d); } });
  }).listen(8791);
  CFG.url = 'http://127.0.0.1:8791/?live=1';
  log('serving bundled local-page on :8791');
}

async function main() {
  if (env.SERVE_LOCAL === '1') serveLocalPage();
  http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: state.phase === 'live' || state.phase === 'dry-run' || state.phase === 'rest',
        ...state, uptimeSec: Math.round(process.uptime()) }));
    } else { res.writeHead(404); res.end(); }
  }).listen(CFG.healthPort, () => log('health on :' + CFG.healthPort + '/health'));

  if (!CFG.dryRun && !CFG.key) {
    console.error('YOUTUBE_STREAM_KEY env is not set. Refusing to stream. Use DRY_RUN=1 to test.');
    process.exit(2);
  }
  if (CFG.dryRun) { await streamOnce(CFG.drySeconds + 4); state.phase = 'done'; log('dry-run file:', CFG.outputFile); process.exit(0); }

  let backoff = 5000;
  for (;;) { // 1h live / 15m rest loop, restart on crash
    try {
      state.cycle++;
      await streamOnce(CFG.liveMins * 60);
      backoff = 5000;
      state.phase = 'rest';
      log('rest', CFG.restMins, 'minutes');
      await sleep(CFG.restMins * 60 * 1000);
    } catch (e) {
      state.restarts++; state.lastError = redact(e.message || e); state.phase = 'restarting';
      log('error:', state.lastError, '- retry in', backoff / 1000, 's');
      await sleep(backoff); backoff = Math.min(backoff * 2, 120000);
    }
  }
}
main().catch(e => { console.error(redact(e.stack || e)); process.exit(1); });
