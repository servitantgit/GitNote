# GitNotes

[![CI](https://github.com/servitantgit/GitNote/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/servitantgit/GitNote/actions/workflows/ci.yml)

GitNotes is a local-first, multi-format workspace inspired by OneNote Online, with Git-based version control. It is intended for notes and documents across Markdown, Office formats, PDF, HTML and other file types. Markdown is one supported format, not the product's primary identity. GitNotes is developed independently from MD-Editor.

## Product direction

GitNotes combines a OneNote Online-style workspace for notes and documents with Git version history in user-owned GitHub repositories. It is not a Markdown-first editor. Markdown, HTML, DOCX, XLSX, PPTX and plain text (.txt, CSV/TSV, code, .gitignore and other dotfiles, lockfiles and text config files such as JSON/YAML/TOML/INI/XML) have editing experiences; PDF and images are read-only; other imported repository files are preserved as downloadable binaries. The exact local-import, GitHub-import, download and print behavior is documented in [the format support matrix](docs/PROJECT_DOCS.md#current-importexport-behavior). GitNotes does not currently convert files between formats.

## Current foundation

- Public product landing page with GitHub sign-in first and an explicit account-free local-workspace option; a cold signed-out `/app`/PWA launch shows the login gate instead of silently opening local, whose files stay only in that browser/device.
- GitHub OAuth callback token is captured from the URL fragment, removed from browser history and kept in tab-scoped session storage for the current browser tab.

- React + TypeScript + Vite application shell.
- Markdown source editor based on CodeMirror 6 with Source / Live / Preview modes (Live shows editable Markdown and rendered output side by side).
- Markdown formatting toolbar for emphasis, links, headings, lists, blockquotes and separators.
- CodeMirror undo/redo, standard keyboard editing commands, search and bracket matching.
- GitHub-Flavored Markdown preview rendered through Marked and sanitized with DOMPurify.
- Live keeps the Markdown source editable beside the rendered document.
- Local note creation, selection, renaming, deletion and autosaving through IndexedDB (Dexie).
- Global document tabs with close/select behavior.
- Workspace repository registrations, active repository context and open tabs persist in IndexedDB.
- Selecting a tab does not activate remote access for its repository; remote operations require explicit repository activation.
- A public landing page at `/` provides GitHub sign-in first and secondary account-free access to the persistent local workspace at `/app`. After sign-in and on signed-in startup/reload, GitNotes lands in the last/active GitHub repository or the repository picker/create flow, not local; a cold signed-out/dead-token launch shows the GitHub-first login gate, and local opens only by explicit choice for that browser session or by explicit switch while signed in. The picker can also create a new private GitHub repository and open it. OAuth uses Cloudflare Pages Functions and requires a separately configured GitHub OAuth App plus `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in Cloudflare Pages. The workspace can import GitHub branch snapshots into branch-isolated IndexedDB workspaces. Working Tree review with per-file diff, explicit atomic Commit, read-only commit history, safe remote refresh and explicit conflict resolution are implemented. Commit publishes directly to the selected GitHub branch; there is no separate Push action. Local edits and file operations never sync automatically.
- Browser-local DOCX, XLSX and PPTX viewing/editing through the office-engine source vendored directly in this repository; HTML has a dedicated adapter over the same local engine.
- Read-only PDF viewing through the browser's native PDF renderer.
- Shared Download and Print actions for Markdown and imported documents, delegated to each format's own rendering/print mechanism.
- The office engine is built from local TypeScript source. GitNotes does not depend on the upstream npm package or fetch the engine from GitHub at build time or runtime.
- The VFS file tree manages notes and binary files together, including folders, rename, move, drag-and-drop and recursive deletion. Note-owned attachments are stored separately and cleaned up with their parent note.
- Global search covers Markdown, DOCX, XLSX, PPTX, HTML, SVG and plain text (.txt, CSV/TSV, code, dotfiles and text config files), including unopened remote Markdown and plain-text files; secret-bearing files such as .env/.npmrc are never content-indexed. PDF text search/OCR is not implemented. See [the project reference](docs/PROJECT_DOCS.md) for detailed behavior and limitations.

## Vendored Office engine

GitNote includes the MIT-licensed runtime source of [`p10node/office-engine`](https://github.com/p10node/office-engine) in `src/vendor/office-engine`, pinned to upstream tag `v0.18.0` (commit `d7126505a00a431529d479c11d8d3372aeaf6cd0`). The application imports this source locally; `@p10node/office-engine` is not an npm dependency. React and React DOM are supplied by GitNote itself.

This is intentional: the engine code needed by GitNote is part of this repository, so builds and application runtime do not depend on the upstream repository, npm package availability or a network connection. The upstream project is used only as a reference/source for deliberate, reviewed updates. Updates are selective rather than automatic; GitNote does not import the upstream repository wholesale or include its server-side conversion service, playground or development tooling. See [`src/vendor/office-engine/UPSTREAM.md`](src/vendor/office-engine/UPSTREAM.md) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for provenance and license details.

## Quality checks

The CI workflow runs three independent checks on every push to `main` and every pull request:

- **Unit tests:** Vitest tests for domain logic and editor helpers.
- **Browser tests:** Playwright end-to-end tests in Chromium for editor modes and synchronized scrolling, file-tree and attachment workflows, Office/HTML/PDF document handling, GitHub repository workflows, refresh/conflict resolution and persistence.
- **Production build:** TypeScript project checks and Vite production build.

Browser tests record screenshots and traces on failure. The CI job uploads the report and test artifacts for seven days.

### Run locally

```sh
npm install
npm run dev
npm test
npm run build
```

Playwright is pinned to `@playwright/test@1.65.1` in CI. To run browser tests locally, install the same runner and Chromium:

```sh
npm install --no-save --package-lock=false @playwright/test@1.65.1
npx playwright install chromium
npm run test:e2e
```

## Scope and data compatibility

GitNotes keeps the IndexedDB database identifier `gitnote-local`; schema changes are additive and preserve existing local records. Typing, autosave and ordinary local file operations do not create Git commits or make network requests. GitHub API requests occur only for explicit repository, refresh, history and Commit actions.
