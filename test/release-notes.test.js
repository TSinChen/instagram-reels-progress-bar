import { describe, it, expect } from 'vitest';
import { previousTag, parseMerges, splitSkipped, renderNotes, problemsIn } from '../tools/release-notes.mjs';

const merge = (n, title) => `Merge pull request #${n} from someone/branch\n${title}\n`;

describe('previousTag', () => {
  it('compares versions as numbers and skips the current and later ones', () => {
    const tags = ['v1.9.0', 'v1.10.0', 'v1.2.0', 'v2.0.0', 'nightly', ''];
    expect(previousTag(tags, 'v1.10.0')).toBe('v1.9.0');
  });

  it('is undefined when there is no earlier release', () => {
    expect(previousTag(['v1.0.0'], 'v1.0.0')).toBeUndefined();
  });
});

describe('parseMerges', () => {
  it('takes the number and title, leaving out version bumps and other merges', () => {
    const messages = [
      merge(20, 'feat: add a switch'),
      merge(25, 'chore: release v1.2.0'),
      merge(9, 'chore: bump version to 1.1.2'),
      "Merge branch 'master' into topic",
    ];
    expect(parseMerges(messages)).toEqual([{ number: 20, title: 'feat: add a switch' }]);
  });
});

describe('splitSkipped', () => {
  it('leaves out only the labelled pull requests', () => {
    const pulls = [
      { number: 1, labels: ['bug'] },
      { number: 2, labels: ['bug', 'skip-release-notes'] },
      { number: 3 },
    ];
    const { listed, skipped } = splitSkipped(pulls);
    expect(listed.map((p) => p.number)).toEqual([1, 3]);
    expect(skipped.map((p) => p.number)).toEqual([2]);
  });
});

describe('release notes', () => {
  const draft = renderNotes({
    previous: 'v1.1.2',
    current: 'v1.2.0',
    pulls: [
      { number: 21, title: 'tooling', author: 'ann' },
      { number: 20, title: 'a switch', author: 'ann' },
      { number: 22, title: 'other' },
    ],
  });

  it('lists pull requests in order and groups thanks by contributor', () => {
    expect(draft).toContain('- TODO: a switch (#20)\n- TODO: tooling (#21)');
    expect(draft).toContain('- @ann for TODO. (#20, #21)');
    expect(draft).toContain('- @USERNAME for TODO. (#22)');
    expect(draft).toContain('compare/v1.1.2...v1.2.0');
  });

  it('a fresh draft is not ready', () => {
    expect(problemsIn(draft, 'v1.2.0')).not.toEqual([]);
  });

  it('an edited draft is ready', () => {
    const edited = draft.replace(/TODO/g, 'done').replace('@USERNAME', '@bo');
    expect(problemsIn(edited, 'v1.2.0')).toEqual([]);
  });

  it('notices a removed section and a draft left over from another version', () => {
    const edited = draft.replace(/TODO/g, 'done').replace('@USERNAME', '@bo');
    expect(problemsIn(edited.replace('## Thanks', ''), 'v1.2.0')).toEqual(['missing "## Thanks"']);
    expect(problemsIn(edited, 'v1.3.0')).toHaveLength(1);
  });
});
