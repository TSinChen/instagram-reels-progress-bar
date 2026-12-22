// Quick screenshots for a pull request: the settings popup and the bar on a mock Reel,
// at 2x, written outside version control. Not the store images; for those see shots.mjs.
//
// Every shot is checked before it is written; a failure exits non-zero.
//
//   npm run shots:pr
//   npm run shots:pr -- --locale zh_TW
//   npm run shots:pr -- --settings '{"barThickness":6,"showLabel":false}'
//   CHROME_PATH="...\chrome.exe" npm run shots:pr
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createStaticServer } from './serve.mjs';
import { launchChrome, openPage, pngSize, waitFor } from './chrome.mjs';

const PORT = 8232;
const DEBUG_PORT = 9423;
const SCALE = 2;

// ── Options ──────────────────────────────────────────────

const { values: opts } = parseArgs({
  options: {
    locale: { type: 'string', default: 'en' },
    settings: { type: 'string' },
    out: { type: 'string', default: '.output/pr-shots' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (opts.help) {
  console.log(`Usage: npm run shots:pr -- [--locale en] [--settings '<JSON>'] [--out .output/pr-shots]

  --locale    popup language, a folder name under public/_locales (default: en)
  --settings  settings to start from, as stored, e.g. '{"barThickness":6}'
  --out       output folder (default: .output/pr-shots)`);
  process.exit(0);
}

if (!existsSync(join('public/_locales', opts.locale, 'messages.json'))) {
  console.error(`Unknown locale "${opts.locale}". Use a folder name under public/_locales.`);
  process.exit(1);
}

let settingsParam = '';
if (opts.settings) {
  try {
    const parsed = JSON.parse(opts.settings);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    settingsParam = `&settings=${encodeURIComponent(JSON.stringify(parsed))}`;
  } catch {
    console.error(`--settings must be a JSON object, e.g. '{"barThickness":6}'.`);
    process.exit(1);
  }
}

// ── Shots ────────────────────────────────────────────────

// Each prepare script leaves the page ready to capture and resolves with the clip to cut,
// in CSS pixels, or with { ok: false, why }.

/** The popup alone, its preview bar under the pointer so the label and handle show. */
const POPUP = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60 && !window.__popupReady; i++) await sleep(100);
  if (!window.__popupReady) return { ok: false, why: 'popup did not finish loading' };

  const host = document.querySelector('[data-igrc="host"]');
  if (!host) return { ok: false, why: 'popup preview did not mount' };

  const hit = host.shadowRoot.querySelector('.hit');
  const rect = hit.getBoundingClientRect();
  const x = rect.left + rect.width * 0.55;
  hit.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, clientX: x }));
  hit.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x }));

  const root = host.shadowRoot.querySelector('.root');
  for (let i = 0; i < 20 && !root.classList.contains('is-active'); i++) await sleep(50);
  if (!root.classList.contains('is-active')) return { ok: false, why: 'preview never entered its hover state' };
  // Let the transitions settle, or the shot catches them mid-flight
  await sleep(300);

  // bare=1 leaves the page transparent, and the popup's white text would vanish against
  // whatever the PNG is viewed on. The real popup paints its own surface.
  const frameEl = document.getElementById('frame');
  frameEl.style.background = getComputedStyle(document.documentElement).getPropertyValue('--surface');
  const frame = frameEl.getBoundingClientRect();
  return { ok: true, clip: { x: frame.left, y: frame.top, width: frame.width, height: frame.height } };
})()`;

/** The Reels layout of the mock page, the bar hovered. Settings can hide the bar entirely. */
const REEL = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60 && !window.__igrcReady; i++) await sleep(100);
  if (!window.__igrcReady) return { ok: false, why: 'page script never started' };

  const video = document.getElementById('reel-1');
  const vr = video.getBoundingClientRect();
  const clip = { x: vr.left, y: vr.top, width: vr.width, height: vr.height };
  const host = document.querySelector('[data-igrc="host"]');
  if (!host) return { ok: false, why: 'overlay was not injected' };

  for (let i = 0; i < 40 && host.style.width !== vr.width + 'px'; i++) await sleep(100);
  // Loaded settings apply a moment after the bar first appears
  await sleep(300);
  if (host.style.display !== 'block') {
    return { ok: true, clip, note: 'bar not shown with these settings' };
  }
  if (host.style.width !== vr.width + 'px') return { ok: false, why: 'overlay never aligned to the video' };

  const hit = host.shadowRoot.querySelector('.hit');
  const hr = hit.getBoundingClientRect();
  const x = hr.left + hr.width * 0.62;
  hit.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, clientX: x }));
  hit.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x }));

  const root = host.shadowRoot.querySelector('.root');
  for (let i = 0; i < 20 && !root.classList.contains('is-active'); i++) await sleep(50);
  if (!root.classList.contains('is-active')) return { ok: false, why: 'bar never entered its hover state' };
  await sleep(300);
  return { ok: true, clip };
})()`;

const SHOTS = [
  {
    file: `popup-${opts.locale}.png`,
    path: `/test/fixtures/popup-preview.html?bare=1&still=1&locale=${opts.locale}${settingsParam}`,
    // Tall enough for any locale; the clip trims to the popup itself
    viewport: { width: 300, height: 1000 },
    prepare: POPUP,
  },
  {
    // The overlay itself has no text to translate, so this shot ignores --locale
    file: 'reel.png',
    path: `/test/fixtures/mock-instagram.html?${settingsParam.slice(1)}`,
    viewport: { width: 1280, height: 800 },
    prepare: REEL,
  },
];

// ── Main ─────────────────────────────────────────────────

let server;
let chrome;
let failures = 0;
const written = [];

try {
  server = await createStaticServer(PORT);
  chrome = await launchChrome({ debugPort: DEBUG_PORT, width: 1280, height: 1000, name: 'igpb-pr-shots' });
  const { browser, page } = await openPage(chrome.version, DEBUG_PORT);

  mkdirSync(opts.out, { recursive: true });

  for (const shot of SHOTS) {
    process.stdout.write(`${shot.file.padEnd(18)}`);

    await page.send('Emulation.setDeviceMetricsOverride', {
      ...shot.viewport,
      deviceScaleFactor: SCALE,
      mobile: false,
    });
    await page.send('Page.navigate', { url: `http://localhost:${PORT}${shot.path}` });
    await waitFor(() => page.run('document.readyState === "complete"'), { what: `${shot.file} to load` });

    const check = await page.run(shot.prepare);
    if (!check.ok) {
      console.log(`x ${check.why}`);
      failures += 1;
      continue;
    }

    const { data } = await page.send('Page.captureScreenshot', {
      format: 'png',
      clip: { ...check.clip, scale: 1 },
    });
    const buffer = Buffer.from(data, 'base64');
    const size = pngSize(buffer);
    const want = { width: Math.round(check.clip.width * SCALE), height: Math.round(check.clip.height * SCALE) };
    if (!size || Math.abs(size.width - want.width) > 1 || Math.abs(size.height - want.height) > 1) {
      console.log(`x expected about ${want.width}x${want.height}, got ${size ? `${size.width}x${size.height}` : 'a non-PNG'}`);
      failures += 1;
      continue;
    }

    const target = join(opts.out, shot.file);
    writeFileSync(target, buffer);
    written.push(target);
    console.log(`ok ${size.width}x${size.height}${check.note ? `  ${check.note}` : ''}`);
  }

  page.close();
  browser.close();
} finally {
  if (chrome) chrome.stop();
  if (server) server.close();
}

if (failures) {
  console.error(`\n${failures} shot(s) failed.`);
  process.exit(1);
}
console.log(`\nwrote ${written.length} shots to ${resolve(opts.out)}`);
console.log('Drag them into the pull request so GitHub hosts them.');
