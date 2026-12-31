<!-- See CONTRIBUTING.md. For a new feature or a larger change, open a Change proposal issue first. -->
<!-- If users will not notice this change (CI, tooling, dependencies, docs), label it skip-release-notes. -->

## What changed and why

<!-- For a bug: steps to reproduce and the expected behavior. -->

Related issue: <!-- #123, or "none" -->

## Screenshots (only if the popup or the bar looks different)

<!-- Before and after. `npm run shots:pr` captures the popup and the bar on a mock Reel into .output/pr-shots/; add `-- --settings '{"barThickness":6}'` for a given state. Drag the images into this box so GitHub hosts them. Delete this section if nothing visible changed. -->

## Verification

- [ ] `npm test`, `npm run build` and `npm run build:firefox` pass
- [ ] Added or updated tests where the behavior can be reproduced in the suite

Fixtures exercised (required for changes to video selection, layout or seeking):

- [ ] `mock-instagram.html`
- [ ] `mock-instagram-bundle.html`
- [ ] `popup-preview.html`
- [ ] Not applicable

Live check on Instagram (the fixtures stub media playback):

<!-- Browser and version, and which views you tried: Reels, home feed, post lightbox, Explore. Write "not tested" if you didn't. -->

## Privacy

- [ ] This changes permissions, host access or network behavior

<!-- If checked: discuss it with the maintainer first and update docs/privacy.md. -->
