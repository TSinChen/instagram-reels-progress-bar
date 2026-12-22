// Headless Chrome over CDP, shared by the screenshot scripts. No dependencies: Node's
// built-in fetch and WebSocket are enough to drive a page and capture it.
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// ── Locating Chrome ──────────────────────────────────────

export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) {
    throw new Error('Chrome not found. Set CHROME_PATH to the executable.');
  }
  return found;
}

// ── Minimal CDP client ───────────────────────────────────

export class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
    // A Chrome that dies mid-command would otherwise leave every caller awaiting a
    // promise that can never settle, and waitFor cannot time that out because it only
    // sleeps between attempts
    const abandon = (why) => {
      const waiting = [...this.pending.values()];
      this.pending.clear();
      waiting.forEach(({ reject }) => reject(new Error(why)));
    };
    ws.addEventListener('close', () => abandon('CDP connection closed'));
    ws.addEventListener('error', () => abandon('CDP connection failed'));
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP connection failed')), { once: true });
    });
    return new Cdp(ws);
  }

  send(method, params = {}) {
    if (this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP connection is not open'));
    }
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  /** Evaluates an expression that resolves to a value. */
  async run(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.text || 'page threw');
    return result.value;
  }

  close() {
    this.ws.close();
  }
}

export async function waitFor(fn, { tries = 60, gap = 250, what = 'condition' } = {}) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      // Not ready yet
    }
    await new Promise((r) => setTimeout(r, gap));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Reads the dimensions from the PNG header. */
export function pngSize(buffer) {
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// ── Launching ────────────────────────────────────────────

/**
 * Starts a headless Chrome and resolves with its /json/version record and a stop function
 * that also removes the throwaway profile.
 */
export async function launchChrome({ debugPort, width, height, name }) {
  // A Chrome left over from an interrupted run would answer on this port, and the
  // script would silently drive that browser instead of the one it spawns
  const inUse = await fetch(`http://localhost:${debugPort}/json/version`)
    .then(() => true)
    .catch(() => false);
  if (inUse) {
    throw new Error(`Something is already listening on ${debugPort}. Close the leftover Chrome and retry.`);
  }

  const profileDir = join(tmpdir(), `${name}-${process.pid}`);
  const chrome = spawn(findChrome(), [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDir}`,
    '--headless=new',
    `--window-size=${width},${height}`,
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    // Chrome refuses to start as root with its sandbox on, as in containers and CI images
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    'about:blank',
  ], { stdio: 'ignore' });

  const stop = () => {
    chrome.kill();
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // Chrome may still hold a handle
    }
  };

  try {
    const version = await waitFor(
      async () => (await fetch(`http://localhost:${debugPort}/json/version`)).json(),
      { what: 'Chrome to start' },
    );
    return { version, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

/** Opens a fresh tab and returns a CDP client for it, with Page and Runtime enabled. */
export async function openPage(version, debugPort) {
  const browser = await Cdp.connect(version.webSocketDebuggerUrl);
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const page = await Cdp.connect(`ws://localhost:${debugPort}/devtools/page/${targetId}`);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  return { browser, page };
}
