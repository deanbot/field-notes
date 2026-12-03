---
'@deanbot/field-notes': patch
---

The README's commands are pinned and verifiable, and never download anything unasked. In a project they run the installed CLI with `npx --no field-notes …`. Outside one they name the release, `@deanbot/field-notes@<version>`, and the README shows a pinned install to a folder of its own with `--ignore-scripts`, followed by `npm audit signatures`. The package has no install scripts.
