// Drafts the GitHub Release notes, so every release has the same sections and links.
// The wording is yours: the tool lists what was merged and leaves TODO where to write.
//
//   npm run release:notes               write .output/release-notes.md
//   npm run release:notes -- --force    overwrite a draft you have edited
//   npm run release:notes -- --check    fail if the draft is unfinished
//
// Author handles come from the gh CLI; without it they are left as @USERNAME.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const OUT = '.output/release-notes.md';
const REPO = 'https://github.com/TSinChen/instagram-reels-progress-bar';
const PLACEHOLDER = /TODO|@USERNAME/;
const HEADINGS = ["## What's changed", '## Thanks', '## Get the update'];

const STORES = [
  '- [Chrome Web Store](https://chromewebstore.google.com/detail/instagram-reels-progress/jahkjaheehohdaehigjiekbfliegofdo)',
  '- [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/instagram-reels-progress-/ccbcbdolidnclfmghoikhlgpnjhdcjja)',
  '- [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/instagram-reels-progress-bar/)',
];

const parts = (tag) => tag.slice(1).split('.').map(Number);

function compare(a, b) {
  const [x, y] = [parts(a), parts(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** The newest vX.Y.Z tag below the one being released, or undefined. */
export function previousTag(tags, current) {
  return tags
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag) && compare(tag, current) < 0)
    .sort(compare)
    .at(-1);
}

/**
 * Reads GitHub's merge commits, given as "subject\nbody" strings. The body's first line is
 * the pull request title. Version bumps are left out: they are the release itself.
 */
export function parseMerges(messages) {
  return messages.flatMap((message) => {
    const [subject, ...body] = message.trim().split('\n');
    const number = subject.match(/^Merge pull request #(\d+) /)?.[1];
    if (!number) return [];
    const title = body.find((line) => line.trim())?.trim() ?? subject;
    if (/^chore(\(.+\))?: (release|bump version)/i.test(title)) return [];
    return [{ number: Number(number), title }];
  });
}

export function renderNotes({ previous, current, pulls }) {
  const sorted = [...pulls].sort((a, b) => a.number - b.number);
  const byAuthor = new Map();
  for (const { author, number } of sorted) {
    const handle = author ?? 'USERNAME';
    byAuthor.set(handle, [...(byAuthor.get(handle) ?? []), `#${number}`]);
  }
  return [
    HEADINGS[0],
    '',
    ...sorted.map((p) => `- TODO: ${p.title} (#${p.number})`),
    '',
    HEADINGS[1],
    '',
    ...[...byAuthor].map(([handle, refs]) => `- @${handle} for TODO. (${refs.join(', ')})`),
    '',
    HEADINGS[2],
    '',
    ...STORES,
    '',
    `**Full changelog:** [${previous}...${current}](${REPO}/compare/${previous}...${current})`,
    '',
  ].join('\n');
}

/** Returns what stops the draft from being published; empty when it is ready. */
export function problemsIn(notes, current) {
  const problems = [];
  for (const heading of HEADINGS) {
    if (!notes.includes(heading)) problems.push(`missing "${heading}"`);
  }
  if (!notes.includes(`...${current})`)) problems.push(`the changelog link does not end at ${current}`);
  notes.split('\n').forEach((line, i) => {
    if (PLACEHOLDER.test(line)) problems.push(`line ${i + 1} is unfinished: ${line}`);
  });
  return problems;
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

function authorOf(number) {
  try {
    return execFileSync('gh', ['api', `repos/{owner}/{repo}/pulls/${number}`, '--jq', '.user.login'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function main(args) {
  const current = `v${JSON.parse(readFileSync('package.json', 'utf8')).version}`;

  if (args.includes('--check')) {
    const problems = existsSync(OUT)
      ? problemsIn(readFileSync(OUT, 'utf8'), current)
      : [`${OUT} does not exist`];
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(1);
    }
    console.log(`${OUT} is ready for ${current}`);
    return;
  }

  if (existsSync(OUT) && !args.includes('--force')) {
    console.error(`${OUT} already exists. Pass --force to overwrite it.`);
    process.exit(1);
  }

  const tags = git('tag', '--list', 'v*').split('\n');
  const previous = previousTag(tags, current);
  if (!previous) {
    console.error(`No release tag before ${current}. Run git fetch --tags.`);
    process.exit(1);
  }

  // Once the release is tagged, later merges belong to the next one
  const end = tags.includes(current) ? current : 'HEAD';
  const messages = git('log', '--merges', '--format=%s%n%b%x00', `${previous}..${end}`)
    .split('\0')
    .filter((message) => message.trim());
  const pulls = parseMerges(messages).map((p) => ({ ...p, author: authorOf(p.number) }));

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, renderNotes({ previous, current, pulls }));

  console.log(`wrote ${OUT}: ${pulls.length} pull requests in ${previous}..${end}

Edit it: keep only what users will notice, and replace every TODO.
Then create the draft release:

  npm run release:notes -- --check && gh release create ${current} --draft --verify-tag --title ${current} --notes-file ${OUT}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
