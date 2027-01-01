// Generates the store images: the 1280x800 screenshots and the promotional tiles. Both
// show the same mock Reel with the real bar on it, so they cannot drift apart.
//
// Every shot is asserted before it is written. A failure exits non-zero and leaves the
// existing files untouched. Serves the fixtures itself and drives Chrome over CDP.
//
//   node tools/shots.mjs
//   node tools/shots.mjs promo           only the files whose name contains "promo"
//   CHROME_PATH="...\chrome.exe" node tools/shots.mjs
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createStaticServer } from './serve.mjs';
import { launchChrome, openPage, pngSize, waitFor } from './chrome.mjs';

const PORT = 8231;
const WIDTH = 1280;
const HEIGHT = 800;
const OUT_DIR = 'docs/store';
const DEBUG_PORT = 9422;

// ── Shots ────────────────────────────────────────────────

/**
 * Holds the bar in its hover state; otherwise the shot captures the idle hairline.
 * Pointer events only land once the tracker has picked the video, which happens after
 * readyState reaches complete.
 */
const HOVER_BAR = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const wait = async (fn, tries = 60) => {
    for (let i = 0; i < tries; i++) { if (fn()) return true; await sleep(100); }
    return false;
  };

  if (!await wait(() => window.__shotReady)) return { ok: false, why: 'page script never started' };

  const video = document.querySelector('video');
  const host = document.querySelector('[data-igrc="host"]');
  if (!host) return { ok: false, why: 'overlay was not injected' };

  const attached = await wait(() =>
    host.style.display === 'block' &&
    host.style.width === video.getBoundingClientRect().width + 'px');
  if (!attached) return { ok: false, why: 'overlay never aligned to the video' };

  const hit = host.shadowRoot.querySelector('.hit');
  const root = host.shadowRoot.querySelector('.root');
  const x = hit.getBoundingClientRect().left + hit.getBoundingClientRect().width * 0.62;
  hit.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, clientX: x }));
  hit.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x }));

  if (!await wait(() => root.classList.contains('is-active'), 20)) {
    return { ok: false, why: 'bar never entered its hover state' };
  }
  // Let the transitions settle, or the shot catches them mid-flight
  await sleep(250);

  const label = host.shadowRoot.querySelector('.label');
  if (getComputedStyle(label).opacity !== '1') return { ok: false, why: 'time label is not visible' };
  if (getComputedStyle(host.shadowRoot.querySelector('.handle')).transform === 'matrix(0, 0, 0, 0, 0, 0)') {
    return { ok: false, why: 'handle has not scaled up' };
  }

  // The overlay is not clipped by the container, so it must apply the radii itself
  const frame = video.closest('.phone');
  const want = frame ? parseFloat(getComputedStyle(frame).borderBottomLeftRadius) || 0 : 0;
  const got = parseFloat(getComputedStyle(host).borderBottomLeftRadius) || 0;
  if (Math.abs(want - got) > 0.5) {
    return { ok: false, why: 'bar is not clipped to the video corners (container ' + want + 'px, overlay ' + got + 'px)' };
  }

  return { ok: true, note: label.textContent + '  radius ' + got + 'px' };
})()`;

/** The popup is embedded in an iframe, where a height mismatch shows up as a scrollbar. */
const CHECK_POPUP = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const iframe = document.getElementById('popup');
  // #reset exists as soon as the markup is injected, which is before the popup's module
  // has imported and mounted the preview. __popupReady is set after that import resolves.
  for (let i = 0; i < 60 && !iframe.contentWindow?.__popupReady; i++) await sleep(100);
  const doc = iframe.contentDocument;
  const reset = doc.getElementById('reset');
  if (!reset) return { ok: false, why: 'popup did not finish loading' };

  // A fixed height cannot fit every locale: translated labels wrap at different points.
  // Too short adds a scrollbar and clips the footer, too tall leaves dead space below it.
  iframe.style.height = doc.body.scrollHeight + 'px';
  await sleep(100);

  const frameH = iframe.getBoundingClientRect().height;
  const contentH = doc.body.scrollHeight;
  if (Math.abs(contentH - frameH) > 1) {
    return { ok: false, why: 'popup content is ' + contentH + 'px but the iframe settled at ' + frameH + 'px' };
  }
  const resetBottom = reset.getBoundingClientRect().bottom;
  if (resetBottom > frameH + 1) return { ok: false, why: 'the reset link is clipped' };

  const host = doc.querySelector('[data-igrc="host"]');
  if (!host) return { ok: false, why: 'popup preview did not mount' };

  // This image shows the real popup, so a caption that renames a setting contradicts its
  // own screenshot. A caption may leave the sliders unnamed — the English one does, and the
  // panel names them anyway — but naming some and renaming another is the failure to catch.
  // The caption paragraph only: the bullets discuss settings in passing, and the English
  // caption names none of them on purpose.
  const caption = (document.querySelector('.copy p')?.innerText || '').toLowerCase();
  const labels = [...doc.querySelectorAll('.field-head .label')]
    .map((el) => el.textContent.trim())
    .filter(Boolean);
  const named = labels.filter((label) => caption.includes(label.toLowerCase()));
  if (named.length && named.length !== labels.length) {
    const renamed = labels.filter((label) => !caption.includes(label.toLowerCase()));
    return { ok: false, why: 'caption names some settings but not ' + renamed.join(', ') + ' as the popup labels them' };
  }

  // The preview behaves as it does on Instagram, so the label and handle only appear
  // under the pointer. A shot of the idle hairline would show none of what is adjustable.
  const hit = host.shadowRoot.querySelector('.hit');
  const rect = hit.getBoundingClientRect();
  const x = rect.left + rect.width * 0.55;
  hit.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, clientX: x }));
  hit.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x }));

  const root = host.shadowRoot.querySelector('.root');
  for (let i = 0; i < 20 && !root.classList.contains('is-active'); i++) await sleep(50);
  if (!root.classList.contains('is-active')) return { ok: false, why: 'preview never entered its hover state' };
  // Let the transitions settle, or the shot catches them mid-flight
  await sleep(250);

  const label = host.shadowRoot.querySelector('.label');
  if (doc.defaultView.getComputedStyle(label).opacity !== '1') {
    return { ok: false, why: 'preview time label is not visible' };
  }
  return { ok: true, note: 'iframe ' + frameH + 'px / content ' + contentH + 'px  ' + label.textContent };
})()`;

// Every locale under public/_locales gets both shots, so a locale added there is never
// left without store images. still=1 stops the fixtures advancing their playback clocks,
// so a rerun that changed nothing rewrites the same bytes instead of leaving a diff
// nobody can explain.
const LOCALES = readdirSync('public/_locales').sort();

const SCREENSHOTS = LOCALES.flatMap((locale) => [
  {
    file: `screenshot-1-${locale}.png`,
    path: `/test/fixtures/store-shot.html?copy=${locale}&still=1`,
    prepare: HOVER_BAR,
    // The English hero is also the site's. Produced here rather than copied, so it cannot drift.
    alsoWrite: locale === 'en' ? ['docs/assets/hero.png'] : [],
  },
  {
    file: `screenshot-2-${locale}.png`,
    path: `/test/fixtures/store-shot-settings.html?copy=${locale}&still=1`,
    prepare: CHECK_POPUP,
  },
]);

// The store takes one of each for every language. The layout is the page size in CSS
// pixels, in the same shape as the image, and is scaled down to it on capture.
const TILES = [
  {
    file: 'promo-small.png',
    path: '/test/fixtures/store-shot.html?tile=small&still=1',
    prepare: HOVER_BAR,
    width: 440,
    height: 280,
    layout: { width: 1177, height: 749 },
  },
  {
    file: 'promo-marquee.png',
    path: '/test/fixtures/store-shot.html?tile=marquee&still=1',
    prepare: HOVER_BAR,
    width: 1400,
    height: 560,
    layout: { width: 2000, height: 800 },
  },
];

const only = process.argv[2] || '';
const SHOTS = [...SCREENSHOTS, ...TILES].filter((shot) => shot.file.includes(only));
if (!SHOTS.length) {
  console.error(`No store image has "${only}" in its name.`);
  process.exit(1);
}

// ── Main ─────────────────────────────────────────────────

let server;
let chrome;
let failures = 0;

try {
  server = await createStaticServer(PORT);
  console.log(`serving http://localhost:${PORT}`);

  chrome = await launchChrome({ debugPort: DEBUG_PORT, width: WIDTH, height: HEIGHT, name: 'igpb-shots' });
  console.log(`${chrome.version.Browser}\n`);

  const { browser: cdp, page } = await openPage(chrome.version, DEBUG_PORT);
  mkdirSync(OUT_DIR, { recursive: true });

  for (const shot of SHOTS) {
    const { width = WIDTH, height = HEIGHT } = shot;
    const layout = shot.layout || { width, height };
    process.stdout.write(`${shot.file.padEnd(22)}`);

    await page.send('Emulation.setDeviceMetricsOverride', {
      ...layout,
      deviceScaleFactor: width / layout.width,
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

    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(data, 'base64');
    const size = pngSize(buffer);
    if (!size || size.width !== width || size.height !== height) {
      console.log(`x expected ${width}x${height}, got ${size ? `${size.width}x${size.height}` : 'a non-PNG'}`);
      failures += 1;
      continue;
    }

    const written = [join(OUT_DIR, shot.file), ...(shot.alsoWrite || [])];
    for (const target of written) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, buffer);
    }
    const extra = written.length > 1 ? `  → ${written.slice(1).join(', ')}` : '';
    console.log(`ok ${size.width}x${size.height}  ${(buffer.length / 1024).toFixed(0)} KB  ${check.note}${extra}`);
  }

  page.close();
  cdp.close();
} finally {
  if (chrome) chrome.stop();
  if (server) server.close();
}

if (failures) {
  console.error(`\n${failures} shot(s) failed. Existing files were left untouched.`);
  process.exit(1);
}
console.log(`\nwrote ${SHOTS.length} shots to ${OUT_DIR}/`);
