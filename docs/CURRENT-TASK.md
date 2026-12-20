# Current task — GitNotes

Last checked: 2026-12-20 CET
Repository: servitantgit/GitNote
Branch: main
Pre-change HEAD: 6c04b850e5b008fbc729f5d9d1bef95f01cdb1d9

## Active implementation task

Improve the default Working Tree commit message. Replace the generic `Update N files` placeholder with an editable Ukrainian summary derived from actual added, modified, deleted and moved paths. Group file operations by folder and preserve explicit user confirmation before commit.

## Scope

- Add a pure domain message generator and focused unit tests.
- Use its output as the Working Tree commit dialog's initial value.
- Preserve per-document Save messages and the existing explicit commit workflow.
- Document the behavior in PROJECT_DOCS.md and DECISIONS.md.

## Verification

- Focused domain and controller tests, full unit tests, Chromium E2E, Firefox/WebKit smoke and production build must pass on the exact final SHA.
- Do not claim completion until all required CI jobs succeed.
