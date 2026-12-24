# Changelog


All notable changes to GitNotes are documented here.

## [Unreleased]

### Added
- First settings batch: editor font size, line wrapping and line numbers now apply to plain-text files (TXT, CSV, code, dotfiles and configs) as well as Markdown, including a synchronized plain-text line-number gutter. New shared Tab/spaces indentation, tab width and spellcheck preferences apply to both editors without reformatting existing content. Background indexing of unopened GitHub files can be disabled while explicit search still indexes on demand, and settings can be reset to defaults with confirmation without deleting documents, workspace state or the search cache. Older stored preferences gain the new defaults automatically.
- Plain-text files are finally readable and editable: `.txt`/`.log`, CSV/TSV, code (JS/TS, Python, shell, CSS, SQL, Java/Kotlin, C/C++, Go, Rust, PHP, Ruby, Swift, Vue/Svelte and friends), dotfiles (`.gitignore`, `.gitconfig`, ignore/rc files, `.editorconfig`, `.env`), lockfiles and Gemfile/Procfile-style names, RST/AsciiDoc, SRT/VTT subtitles, diff/patch and plain-text config files (JSON/JSONC, YAML, TOML, INI/CFG/CONF, XML) can be imported locally and open from GitHub in a dedicated plain-text editor instead of the unsupported-format fallback. There is no syntax highlighting and no spreadsheet grid: CSV and code are edited as the text they are. Secret material such as `.pem`/`.key`, `.envrc` and `.netrc` is not pulled into the editor. The editor preserves the original encoding (UTF-8, UTF-8 BOM, UTF-16 LE/BE, Windows-1251) and line endings (LF/CRLF/CR) on save, downloads and prints the current text, shows a real Working Tree/conflict diff before saving to GitHub, and plain-text content is full-text searchable including unopened remote files, except secret-bearing files such as `.env`/`.npmrc`, which are editable but never content-indexed. Binary bytes behind a text extension produce an honest error instead of garbage.

### Fixed
- Background search indexing no longer immediately retries a GitHub blob that just failed during a user-facing operation (for example the inbound-link scan before a remote-only move). The delayed warmup timer could otherwise race that scan and fetch the same failing blob twice; explicit search and other foreground retries still run immediately.
- PDF on mobile no longer opens into a dead frame: Android browsers (and any browser without an inline PDF viewer) cannot render a PDF inside a page, so the viewer now shows a real «Відкрити PDF» link that hands the file to the system PDF viewer, plus a download link, instead of a placeholder button that did nothing. Typeless imported PDF bytes are presented as `application/pdf` so the system viewer accepts them; desktop inline viewing is unchanged.
- A GitHub token dying mid-session (login on another device, expiry, revocation) no longer leaves a dead-end "Bad credentials" error in the workspace: any 401 clears the dead session and returns to sign-in, preserving local IndexedDB data and unpublished changes for re-login.
### Changed
- Honest save language everywhere: «Опублікувати файл»/«Опублікувати всі зміни» are now «Зберегти на GitHub»/«Зберегти всі зміни на GitHub» (nothing is published anywhere), the header badge, Working Tree panel, discard confirmations, help and logout warning say «ще не збережено на GitHub», and the logout warning lists exactly what will disappear, grouped by repository and branch.
- Updated the vendored office-engine runtime from v0.18.0 to v0.23.0 (selective: no convert service, mail reader, PDF writer or pdf.js viewing), bringing the upstream security fixes for unsafe link schemes and document-processing denial-of-service cases, save-integrity checks, and XLSX filter/validation/link improvements.

### Added
- Background search-cache warmup after a GitHub workspace opens: unopened remote files are indexed in the background (bounded concurrency, blob-SHA cache, quiet header progress, cancelled on repository switch, concurrent runs deduped), so the first search no longer waits for indexing. Search dialog gains «Оновити індекс» manual force refresh.
- Discard one unpublished change per file in Working Tree («Скасувати зміну» with plain-Ukrainian confirmation): deleted files are restored from the published version, modified files revert to it, added files are removed, renames move back (links rewritten back); remote-only deletions/renames are dropped without downloading the file body. GitHub is never touched.
- Pre-commit diff in Working Tree: clicking a changed file shows the unified diff against the base version (added/modified/deleted/renamed text files; binary files show a notice), so it is clear what will be committed before committing.
- Pasting rich HTML (Word, web pages) into the Markdown editor converts headings, emphasis, links, lists and tables to Markdown, stripping Word mso markup; plain-text, image and paste-link behavior unchanged.

### Added
- Visible save status in the workspace header (Збережено / Зберігається… / Є незбережені зміни), driven by the real autosave and binary-document dirty state.
- Undo deletion: deleting a file or folder shows a 10-second «Скасувати» toast restoring the exact snapshot (nodes, notes, binaries, attachments, remote path operations).
- Landing page refreshed to match the current product: full-text search including unopened remote files, wiki links/backlinks with dependency index, installable PWA with offline local workspace, PKCE OAuth with token never in the URL, explicit commits.
- Workspace search now also matches note titles and file paths, so searching "agent" finds `agent.md` even when its content never contains the word. Content matches keep priority. Unopened remote Markdown files are full-text indexed on search: bodies are fetched with bounded concurrency (4), cached in the search index keyed by blob SHA so repeat searches do not refetch, and never materialized as notes; files over 2 MiB are skipped.
- The in-app brand mark (header, landing, footer, preview mock) now uses the PWA icon design — dark rounded square with notebook lines and a teal git-branch accent — instead of the letter G on blue.
- A stored GitHub token that GitHub rejects with 401 (revoked/expired) no longer leaves a dead-end "Bad credentials" gate after an update: the dead session is cleared automatically and the user returns to the sign-in page. Transient/network identity errors still show the retry gate.
- Make GitNotes an installable PWA: web app manifest with icons, standalone display starting at `/app`, and a service worker that serves the app shell offline (local workspace keeps working without network). Navigations are network-first so deploys are picked up immediately; `/auth/*` and cross-origin API traffic are never intercepted or cached.
- Port three MD-Editor conveniences: pasting a URL over selected text creates a Markdown link (not inside code), the file-tree menu can copy a file as a root-absolute Markdown link, and dropping a folder from the OS onto the file tree imports supported files recursively, preserving structure and reporting skipped files.
- Add a ChatGPT-style desktop sidebar: collapse/restore from the top bar, resize with a pointer or keyboard within 220–420px, and persist the chosen width; preserve the mobile drawer. Add Chromium regression coverage.
- Add account Logout with explicit warnings for unsaved workspace changes and browser-only attachments; clear GitNotes IndexedDB/cache data without touching GitHub repositories, preserve device preferences and GitHub rate-limit safeguards, and synchronize logout across open tabs.
- Add the master product roadmap in `docs/ROADMAP.md`, including the recovered decision chronology, implementation priorities and unresolved product questions.
- Add a mobile Chromium regression scenario for Markdown image pinch-zoom, panning and reset in Live and Preview; verify image rendering and source preservation.
- Resolve remote-only repository image references in Markdown Preview by fetching only the referenced branch-manifest blob and caching it as a normal binary workspace file; preserve Markdown source and remote baseline.
- Read MD-Editor legacy wiki links (`[[target]]`, `[[path/to/note]]`, `[[target|alias]]`) in Preview and Backlinks without rewriting Markdown source; resolve root/relative/basename targets and ignore code examples.
- Add per-file remote fetch loading state, duplicate-open protection and latest-open race guard. Warn and require confirmation before downloading GitHub blobs larger than 50 MiB; canceling the warning sends no blob request.
- Switch new GitHub branch connections to metadata-only manifests and remote-only VFS nodes. Initial connect no longer downloads every blob or creates empty local documents; opening a remote-only node fetches its blob by manifest SHA and materializes it into the existing VFS node. Preserve the previous manifest across a changed HEAD/reconnect and do not advance it through unresolved local conflicts. Remote-only rename/move/delete remain disabled until manifest-based Working Tree support is implemented.
- Persist metadata-only GitHub branch manifests in a new additive IndexedDB v12 table, with branch-scoped store operations and migration coverage that preserves existing notes and remote baseline records.
- Define a validated metadata-only GitHub branch manifest and a tree reader that maps paths, blob SHAs, modes, sizes and file kinds without fetching blob bodies; this is now wired into initial connection and remote-only VFS tree projection.
- Provide one explicit Save control for every editable document format: Markdown, HTML, DOCX, XLSX and PPTX. Office/HTML Save serializes the live editor buffer, persists it locally, then commits that saved content to GitHub when the document is remote-backed. Local documents save to IndexedDB; read-only PDF/images do not show Save. Markdown Save remains available during the autosave debounce and is disabled only while a write is active. Retain GitHub Discard and Working Tree Commit for their existing remote workflows.
- Serialize explicit GitHub commit pipelines across tabs, pause at least one second between mutative REST requests, share rate-limit cooldowns across tabs, and convert non-fast-forward branch updates into explicit conflicts without automatic retries or overwriting newer remote changes.
- Isolate GitHub local workspace data by repository branch using distinct branch-scoped workspace IDs; no existing document records are rewritten.
- Added read-only, paginated GitHub commit history for the active repository branch.
- Add explicit conflict resolution for remote GitHub changes: keep local content by rebasing its base SHA, or accept the remote version after confirmation; advance the stored branch HEAD only after all remote changes are resolved.
- Add explicit GitHub refresh that downloads a stable branch snapshot and transactionally applies non-conflicting additions, modifications and deletions; preserve overlapping local content, mark it as conflicted and keep the refresh read-only on GitHub.
- Add a read-only GitHub branch check that compares the current remote tree with the imported baseline and flags overlaps with local Working Tree changes; it does not download blobs, overwrite local data or update the baseline.
- Add a read-only commit preview from the repository Working Tree, showing add, update, delete and move operations (including blob reuse for unchanged moves) without writing to GitHub.
- Add a repository-scoped Git Working Tree panel that lists local additions, edits, renames/moves and deletions against the immutable imported baseline; refresh the view as local note and file state changes, without performing GitHub writes.
- Download the selected GitHub branch snapshot into repository-scoped IndexedDB notes, binary Blobs and VFS folders; preserve Git blob SHAs and file modes, switch the active repository without changing local data or global tabs, and keep imported edits local. Enable rename, move and recursive delete for imported repository files as local-only staging operations while retaining the immutable baseline for future Git change detection; no GitHub writes occur automatically.
- Add a responsive public landing page at `/` with product overview, GitHub sign-in and a separate local-workspace entry at `/app`; consume the OAuth token fragment into tab-scoped session storage and cover landing, mobile layout and callback handling in Chromium.
- Add a mobile navigation backdrop that keeps the open drawer modal to the document surface and closes it on outside tap; verify drawer layering and dismissal in Chromium.
- Add a separate, responsive Help dialog with workspace guidance, Markdown modes, verified keyboard shortcuts and clear local-only storage information.
- Add lazily loaded CSS syntax highlighting for Markdown fenced code blocks in Source, Live and rendered Preview, using the existing CodeMirror 6 / Lezer pipeline; no IDE features are included.
- Add global search across local Markdown notes and saved DOCX, XLSX, PPTX, HTML and SVG documents, with extracted text and a multi-entry bigram/trigram index persisted in IndexedDB. Exact matches take priority; prefix and typo-tolerant token matching is used only when no exact result exists. Selecting a Markdown result jumps to the first source match and highlights the available occurrences or matched fuzzy tokens. Reuse cached Office extraction after reload and refresh stale Markdown entries. PDF indexing remains unsupported.
- Add a read-only PDF viewer using the browser's native PDF renderer, with original-file download and system printing.
- Add shared workspace Download and Print actions for Markdown and imported documents; Markdown uses a sanitized print rendering, while Office/HTML delegates to the vendored engine's existing print controller.
- Vendor the `office-engine` v0.18.0 runtime source required by GitNotes in `src/vendor/office-engine` and remove the external npm package dependency; GitNotes imports and builds its own copy. Document the selective, manually reviewed upstream update policy.
- Add Java and Python syntax highlighting for Markdown fenced code blocks in Source, Live and rendered Preview, using the same CM6/Lezer parsers; no IDE features are included.
- Add an HTML-specific bidirectional scroll adapter between the source pane and rendered document pane, isolated from Markdown navigation synchronization.
- Add Chromium regression coverage for scrolling HTML source and rendered panes in both directions.

- Add local import, listing, opening and deletion for DOCX, XLSX, PPTX, Markdown, HTML, SVG and PDF, with browser-local editing and Blob saves through the locally vendored office-engine source.
- Add Chromium coverage for importing a document, verifying its Blob-backed VFS record and reopening it after reload.
- Add DOCX and XLSX Chromium roundtrip tests for real editor changes, explicit save callbacks and reopening the edited files after reload.
- Add PPTX Chromium roundtrip coverage for editing slide text, saving the presentation and reopening the edited file after reload.
- Blob-preserving IndexedDB storage for binary workspace documents, separate from text notes, with transactional VFS registration and lifecycle updates.
- Chromium regression coverage for binary Blob persistence, update, VFS rename and recursive deletion.
- Optional Markdown Outline panel with Lezer-based ATX/Setext heading navigation, active-section tracking and synchronized scrolling in Source, Live and Preview.
- Unit and Chromium regression coverage for Outline parsing, navigation and live updates.
- Default line wrapping for long Markdown source lines in Source and Live modes, with Chromium regression coverage for horizontal overflow.
- Desktop minimap for Markdown documents, with Lezer-based structure marks, cursor and viewport indicators, and click/drag navigation synchronized across Source, Live and Preview.
- Chromium regression coverage for minimap navigation in all three editor modes.
- Live mode with editable Source and rendered Preview panes side by side, using the existing bidirectional scroll coordinator.
- Chromium regression coverage for Live layout, live rendering and bidirectional scroll synchronization.

### Fixed
- Conflict resolution is no longer blind: "Порівняти версії" opens a diff between Ваша версія and Версія на GitHub with plain-Ukrainian consequences before choosing.
- Remote-only Markdown images no longer download twice when a second preview resolve lands after the blob fetch but before the workspace cache write finishes; completed downloads are reused by immutable SHA (bounded cache), failures still retry.
- Workspace search is live: results appear while typing (debounced), Enter still searches immediately.
- Demonstration note no longer appears in the file tree/search under its internal UUID file name: new workspaces create `Демонстраційна вкладка.md`, and an untouched legacy demo note is renamed on startup (edited notes are never touched). Replacement untitled notes also get a human file name.
- User-facing errors are Ukrainian with an action hint: invalid names, already-existing paths and network failures no longer leak raw English messages into toasts/dialogs.
- OAuth hardening (A-12): PKCE S256, and the GitHub access token no longer travels in the redirect URL. Callback stores an AES-256-GCM encrypted, browser-bound handoff record in D1 and redirects with an opaque handle; redemption is one atomic guarded DELETE ... RETURNING, so concurrent requests yield exactly one token and any post-consume failure fails closed without reissue.
- Merge shared workspace tabs/repositories across browser windows instead of last-write-wins snapshot replacement (A-10): open documents are visible in every window, closed tabs stay closed via tombstones, and active repository/tab selection remains per-window.
- Detect stale local workspace link-index entries by canonical content hash and repair only divergent records, including direct writes that changed content without changing the record count. Version the local indexed set with a generation that moves atomically with document and index mutations; guard against direct note mutations outside centralized store paths.
- Make workspace link-index maintenance part of the same IndexedDB transaction as a rename/move, so an interrupted relocation cannot leave moved files with a stale dependency index. Add a rollback regression test.
- Preserve the logical scroll position across editor/preview reflow and delayed image loading: layout changes now restore the shared document position instead of being read back as user scrolling, and programmatic CodeMirror scrolls converge over measured line heights without publishing their intermediate estimated landings. Add semantic-anchor Chromium regression coverage for wrapping, image load, width reflow and Source/Live/Source transitions (A-09).
- Ask for Markdown, Office and folder names before creating workspace entries, show the target folder in the dialog, and create Markdown files directly at the requested path instead of generating a placeholder name that needs renaming. Add regression coverage for nested paths and name conflicts.
- Scope persisted search indexing and exact/fuzzy queries to the active local or GitHub repository/branch workspace. Add an additive IndexedDB v15 migration and unit/browser regression coverage; update search copy to describe the actual scope.
- Fix immediate Markdown dirty-marker updates: derive the file-tree M marker from the current note dirty state and subscribe the memoized status map to note changes, rather than relying only on the asynchronous Working Tree diff.
- Fix mobile image zoom regression test viewport setup: synchronize Playwright's 390×844 viewport with Chromium two-touch emulation so tab clicks use the correct coordinates; retain all pinch/pan/reset assertions.
- Stabilize Chromium regression coverage for Dexie schema v12: expect the correct native database version, verify remote-backed migration records without assuming they are the active editor tab, and replace CodeMirror content only after confirming the loaded source and explicitly selecting it.
- Correct the remote-manifest traversal-path regression assertion to expect the shared path validator's relative-segment error; the unsafe path was already rejected correctly.
- Fix remote-refresh Chromium test sequencing by awaiting the initial GitHub branch-validation request before editing README, then verifying no version-choice modal is pending before opening the next file.
- Fix rendered Markdown internal navigation: same-origin GitNotes URLs and relative/root-relative file links open matching files in the current note's repository workspace, including URL-encoded nested paths. If the in-memory file tree is stale, refresh the repository-scoped VFS before reporting a missing file; do not let valid internal links fall through to the public sign-in route. Add a Chromium click-through regression scenario.
- Fix Office toolbar button contrast in dark and Black themes by mapping foreground and active-control tokens to workspace colors; cover Word, Excel and PowerPoint in Chromium.
- Fix compact-density mobile layout so the navigation drawer starts directly below the 58px top bar.

- Wait for the current asynchronously highlighted Markdown Preview to render before registering its scroll surface, preserving cross-mode scroll restoration.
- Preview scroll mapping now uses rendered paragraph boundaries as well as heading and image anchors, preventing drift in long heading-free Markdown documents.
- CodeMirror scroll restoration now applies each synchronized position in one measured write, avoiding an intermediate scroll event that could cancel small Preview wheel movements.

### Changed
- Human publish language: per-file Save in GitHub workspaces is now «Опублікувати файл», Working Tree commit is «Опублікувати всі зміни» with an explicit «ще НЕ на GitHub» explanation, a persistent header badge shows «N змін ще не опубліковано» and opens the Working Tree, and the logout warning states the unpublished count.
- Record the approved product decision that the persistent local workspace and GitHub-backed workspaces remain equally first-class and independent; redefine Stage 5 as a parity/isolation audit rather than local-workspace removal.
- Document the workspace file-storage direction: reuse VFS/binary documents and the existing Git Working Tree for shared assets, while preserving compatibility and planning migration from browser-only note attachments. No product behavior changed.
- Keep GitHub commit history compact and open a separate line-numbered diff dialog for a selected commit, showing changed files, statuses and per-file additions/deletions.
- Route successful GitHub OAuth directly into the workspace, automatically show repository/branch selection on first connection, and restore an existing repository without reopening the picker; cover the complete flow in Chromium.
- Update the landing-page workflow to describe the implemented GitHub repository flow and repair the migration E2E locator after removing the duplicate repository-name element.
- Remove the duplicate active repository name from the top bar; keep the repository selector as the single visible label for both the local workspace and GitHub repositories, with regression coverage for each.
- Remove the redundant “Локально” document-header badge and local-save footer from the file-tree sidebar; keep repository availability and save state out of the filename/status area.
- Remove the misleading “Збережено локально” status from document headers and the landing-page preview. Keep save state internal, use the MD-Editor-style file-tree markers for changes, and update browser tests to wait for actual persistence rather than status text.
- Reuse the Working Tree state for MD-Editor-style file change markers: bold filenames with `M` for modified/renamed files and `A` for additions; show a compact dirty dot on changed remote-backed tabs without marking clean files on open. Add a Chromium regression test.
- Refocus the workspace around the active document: compact the sidebar and separate Files, Git Working Tree and read-only commit History into distinct navigation contexts. Keep Save/Discard with the active document and batch Commit in Git.
- Record the earlier cloud-workspace-only proposal as historical; it was superseded on 2026-12-17 by the approved decision to retain the persistent local workspace as an equally first-class mode.
- Align branch-switch and remote-link regression fixtures with lazy materialization: wait for initial remote validation before editing and retain linked remote files in mocked branch snapshots.
- When GitHub marks a recursive repository tree as truncated, traverse directory trees non-recursively to build a complete metadata snapshot without fetching blob contents; reject a truncated individual directory rather than accepting an incomplete tree. Covered by GitHub client regression tests.
- Revalidate GitHub-backed documents when tabs are restored or files are reopened; fetch changed blobs on demand and ask before choosing between a pre-existing local draft and the remote version. Do not interrupt edits made after the current open request began when the remote baseline has not changed.
- Reconcile remote folder/file renames on open using a unique basename or blob-SHA match; update the local path and internal links transactionally, and refuse ambiguous matches.
- Align README, architecture and MD-Editor reference documentation with the implemented GitHub workflows, branch-isolated workspaces, file-tree operations, attachments and current format/search limitations.
- Clarify the per-format import policy: local file-picker allowlist versus full regular-file GitHub snapshots, preserved unsupported blobs, download-only export and no cross-format conversion.
- When a branch changes during commit preparation, Commit is refused and GitNotes opens the remote-change review without overwriting local work.
- Keep unresolved conflict records visible in Working Tree even when their local base SHA remains unchanged, preventing a subsequent refresh from overwriting them.
- Clarify workspace hierarchy with a tinted repository indicator, a separate document-tab strip, an accent marker for the active tab and a distinct note header; preserve compact mobile layout and cover the desktop appearance with a screenshot-backed Chromium test.
- Keep the active document tab visible when switching or opening documents in an overflowing tab strip; cover the narrow mobile layout in Chromium.
- Close the mobile navigation drawer after opening a file, while keeping it open for folder navigation and preserving the desktop sidebar; cover note, binary-file and desktop behavior in Chromium.
- Distinguish the selected destination folder from the active document in the workspace tree, with a quieter folder marker and Chromium visual-state coverage.
- Highlight the active document in the workspace tree and automatically expand its ancestor folders when switching tabs; cover active-row state and visibility in Chromium.
- Give file-tree action buttons item-specific accessible names so assistive technology can distinguish actions for different files and folders; cover folder and file labels in Chromium.
- Give the icon-only mobile attachment-manager control an explicit accessible name and cover opening the manager at 320px in Chromium.
- Keep the mobile Markdown note title on a full-width row above its document actions, with a 320px Chromium layout regression check.
- Improve the no-active-document workspace state with clear guidance and a direct Create Note action, covered by a Chromium workflow and screenshot attachment.
- Make local-storage error alerts match light, dark and OLED themes, with Chromium color and screenshot coverage.
- Improve Markdown Preview reading mode with a centered 78ch text measure while keeping tables and fenced code full-width; leave Source and Live layouts unchanged, with Chromium regression coverage.
- Keep keyboard focus inside Settings, Help and workspace action dialogs, and restore focus to the invoking control when they close.
- Replace browser-native prompts and confirmations for workspace folder creation, rename, delete and unsaved binary-tab closing with a shared, theme-aware in-app action dialog; cover confirmation cancellation and acceptance in Chromium.
- Make file-tree action menus dismiss consistently on outside click and Escape, matching the workspace Create menu; cover both dismissal paths in Chromium.
- Update remaining workspace E2E workflows to interact with the in-app folder and note-deletion dialogs, including attachment cleanup and shared-folder image resolution.
- Document the existing on-demand loading of format-specific viewers and clarify current per-format import, download/export and print capabilities.
- Apply the selected GitNotes appearance to HTML viewer chrome and source scrollbars, with regression coverage for dark mode.
- Refine the Settings dialog and workspace action menus, and map Office viewer chrome to the active GitNotes theme while preserving document page colors.
- Preserve existing theme color values during the workspace visual refresh, retain compact binary-document action headers, and keep CodeMirror's line geometry unchanged for outline navigation.
- Refresh the workspace shell with a calmer FileWorld-inspired visual direction: clearer top bar, lighter file navigation, cleaner document tabs and a more focused Markdown work surface. Preserve existing file/editor workflows and light, dark and OLED themes.
- Constrain the HTML viewer to its host area so its source and rendered panes scroll internally instead of expanding the document layout.
- Record verified clean baseline: `main` SHA `61c9a0fdd11d79d7aae090617db2f5a0d24286c7`, CI run [#1029](https://github.com/servitantgit/GitNote/actions/runs/49757631868); unit, Chromium E2E, production build, Firefox smoke and WebKit smoke all succeeded. One unrelated Chromium search-index test passed on retry.

- Kept the existing scroll echo tolerance and added Chromium regression coverage for fractional wheel movement in Live mode.
- Consolidated the editor to exactly three modes: Source, Live and Preview; removed the former inline-formatting Live Preview mode.
- Updated editor architecture and project documentation for Live mode and its shared scroll-coordinator integration.

- Correct the remote-image Chromium fixture to expand the nested `docs` folder before opening `docs/README.md`; preserve the parent-relative image-path coverage.

