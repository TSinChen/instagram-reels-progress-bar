// Installs the commit-msg hook, so a bad commit message fails at commit time, not in CI.
// npm runs this after every `npm install` and `npm ci` (the prepare script).
//
// It writes to the repository's own hooks folder and leaves core.hooksPath alone: pointing that
// at this project would switch off any hooks a contributor has set up globally.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MARKER = '# Installed by tools/install-hooks.mjs';

// Worktrees share this hook, and some may be on a branch without commitlint. Those skip it.
const HOOK = `#!/bin/sh
${MARKER}
[ -f commitlint.config.mjs ] && [ -f node_modules/.bin/commitlint ] || exit 0
exec npx --no -- commitlint --edit "$1"
`;

function gitDir() {
  try {
    return execFileSync('git', ['rev-parse', '--git-common-dir'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null; // A source archive, or no git: nothing to hook into
  }
}

const dir = existsSync('.git') && gitDir();
if (dir) {
  const hooks = join(dir, 'hooks');
  const file = join(hooks, 'commit-msg');
  if (existsSync(file) && !readFileSync(file, 'utf8').includes(MARKER)) {
    console.warn(`Kept your own ${file}. Commit messages are still checked in CI.`);
  } else {
    mkdirSync(hooks, { recursive: true });
    writeFileSync(file, HOOK, { mode: 0o755 });
  }
}
