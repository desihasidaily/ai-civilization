# AI Civilization — YouTube Live Encoder

Captures the live page in headless Chrome and streams it to YouTube with ffmpeg.
**Continuous 24x7 live** (RTMP never stops on a timer; stopping ingest ends the YouTube broadcast). Page refreshes every `LIVE_MINS` (default 60) while ffmpeg repeats the last frame. `REST_MINS` deprecated/ignored. Auto-restart on crash/freeze.

## Run
```bash
npm install
npx @puppeteer/browsers install chrome-headless-shell@stable
DRY_RUN=1 SERVE_LOCAL=1 npm run dry     # 10s test file, no key needed
YOUTUBE_STREAM_KEY=<secret> npm start   # real stream
```
Docker: `docker build -t civ-live . && docker run -e YOUTUBE_STREAM_KEY=<secret> -p 8790:8790 civ-live`

## Stream key safety
- Key comes **only** from env `YOUTUBE_STREAM_KEY`. Never in code, chat, logs or git.
- ffmpeg stderr is redacted before logging. Health endpoint reports only `keyConfigured: true/false`.
- No key + not dry-run = encoder refuses to start.

## How it works
- Headless Chrome opens `?live=1&liveMins=60`, CDP screencast JPEG frames → ffmpeg `image2pipe`.
- Video: H.264 veryfast, 1280×720, 24fps, 2500k, keyframe 2s. Audio: generated ambient sine pad (original, copyright-free) + multi-language narration rotation (`voice/lang-<code>.mp3`: Hindi, English, Bengali, Tamil, Telugu, Marathi, Kannada, Spanish, French, Arabic, Chinese, Japanese, Korean, Portuguese, Indonesian, Thai, Turkish, Vietnamese, Dutch, German, Italian — each clip says welcome + like/comment/subscribe + donation-maintenance (account not active yet) + 1h live/15m rest; texts in `voice/lines.json`). One language plays, then `VOICE_GAP_SEC` (default 90s) music-only, next language, full rotation loops. Music ducks under voice (sidechain), AAC 128k. Languages without a voice clip stay text-only on the overlay (38 languages). Missing voice files = Hindi samples, then music-only fallback.
- `GET /health` → phase (live/restarting), frames, restarts, cycle, refreshes, ffmpegAlive, lastFrameAt, uptime.
- `SERVE_LOCAL=1` streams the bundled `local-page/` copy (no external fetch). Note: that copy starts a fresh world unless server sync is reachable; the public URL joins the shared synced world. Prefer the public URL on a real server.

## Honest limits (free servers)
- **RAM:** Chrome + ffmpeg ≈ 600MB–1GB. Render free 512MB is **too small** (will OOM/restart). Railway 1GB trial is borderline. BotKeep Christmas 1.5GB total could fit if capacity opens.
- **CPU:** SwiftShader 3D + x264 720p wants ~1–2 vCPU; on 0.5 vCPU expect low FPS/choppy stream. Lower `WIDTH=854 HEIGHT=480 VIDEO_BITRATE=1200k` for weak servers.
- **Bandwidth:** ~2.7 Mbps up ≈ 1.2 GB per live hour. Free tiers with small transfer caps will run out.
- **Audio:** stream carries generated pad + looped pre-recorded Hindi narration with ducking. The page's live device-TTS lines are not captured headless; on-screen text in 38 languages plus the rotating multi-language voice carry the message. Other Indian/global languages are text-only until voice clips are generated for them.
- **YouTube:** channel needs phone verification; first live can take up to 24h to enable. Use the persistent stream key with **auto-start + auto-stop** in YouTube Studio. Continuous ingest keeps one broadcast alive; a Railway redeploy/restart drops ingest briefly and may end it, needing a new live. Replay saves only for streams under 12h.
- **Policy:** reused-content/monetisation is not guaranteed; the world changes constantly and overlay explains AI agents, which helps, but YouTube decides.
- Earnings/views are never guaranteed.

## Verified 2026-12-28
Dry-run produced `dry-run.mp4`: 10.0s, 1280×720 H.264 + AAC, 2.54MB. Frame check (`frame-check.jpg`) shows the real live overlay: LIVE badge, Bengali rotation card, "what is happening" caption, Like/Comment/Subscribe ticker, river/buildings visible. No-key refusal and key redaction are in code paths above.


> NOTE 2026-12-29: voice clips (`voice/lang-*.mp3`) still say the old "1 hour live / 15 min rest" + "donation account not active" lines. Regenerate from updated lines when TTS is available; overlay text is already 24x7 + dual QR.
