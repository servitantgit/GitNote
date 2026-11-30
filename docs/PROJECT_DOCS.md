# GitNotes project reference

Last reviewed: 2026-11-30
Authoritative branch: main
Repository: https://github.com/servitantgit/GitNote
Deployment: https://gitnotes.pages.dev/

This document records the repository's current implementation and approved direction. Source code and tests on main remain authoritative if this document becomes stale.

## Product

GitNotes is a local-first, multi-format workspace inspired by OneNote Online, combined with Git version control and storage in user-owned GitHub repositories. It is not a Markdown-first editor, a collaborative Google Docs clone, an Obsidian graph or a code IDE. Markdown is one supported format among several.

The intended workspace covers structured notes and pages plus format-appropriate handling of Office documents (DOCX, XLSX, PPTX), PDF, HTML and other file types. The product must not force all content through the Markdown editor: each format needs an appropriate viewer and, where in scope, editor. Exact per-format editing, conversion and export behavior remains to be specified; planned capabilities must not be described as implemented.

Desktop/laptop is the primary work environment. Mobile is intended mainly for quick notes and reading. MD-Editor is a separate existing product; do not modify its repository or deployment as part of GitNotes work.

## Approved product and technical decisions

- React, TypeScript and Vite.
- CodeMirror 6 as the Markdown source editor engine; it is not the universal editor for all document formats.
- A multi-format document architecture with format-specific viewers/editors for Markdown, Office files, PDF, HTML and additional supported file types.
- IndexedDB with Dexie for local persistence; database name is gitnote-local.
- Vitest for unit tests and Playwright/Chromium for browser tests.
- DocumentSource separates editor/document operations from storage and remote transport.
- WorkspaceFileSystem defines repository-scoped file and folder operations.
- Local-first behavior: typing, autosave and file operations do not create GitHub commits.
- The local workspace foundation is complete. GitHub OAuth handlers, a GitHub REST/Git Data transport adapter, public sign-in entry point, repository/branch picker and initial remote snapshot import into IndexedDB are implemented. The active repository can be switched in the workspace; remote Git actions remain staged work.
- Keep exactly three editor modes: Source, Live (side-by-side editable Source and rendered Preview with bidirectional synchronized scrolling), and Preview. There is no separate inline-formatting Live mode.
- Per-tab CodeMirror state is retained so text, selection and undo history do not cross-contaminate documents.
- Tabs remain globally open. Inactive-repository tabs remain locally editable; remote operations are disabled until that repository is explicitly active.
- No automatic commit, push or sync.
- Note attachments are note-scoped, not stored in one shared global assets folder.
- The Office engine is vendored as source inside GitNote; no upstream npm package, GitHub repository or runtime network access is required to build or run it.
- Upstream engine updates are deliberate and selective. Do not automatically track upstream HEAD, add a package/git dependency, or import unrelated upstream repository components.


## Architecture maintenance principles

- Design changes with maintainability and safe future evolution in mind, not only immediate behavior.
- Keep one cohesive responsibility per module, with clear interfaces and dependency direction. Avoid circular dependencies and hidden coupling.
- Split files when they begin accumulating independent responsibilities; keep central application/editor components focused rather than using them as general-purpose containers.
- Avoid both oversized monoliths and excessive fragmentation into trivial helper files. Module boundaries should reflect meaningful responsibilities.
- Evaluate dependency upgrades for breaking changes and downstream effects before adopting them; verify affected behavior with targeted regression tests.
- Proactively identify and explain technical risks and preventive improvements. Recommendations do not authorize unapproved scope expansion or broad refactoring.
- Reuse-first for capabilities: inspect the current MD-Editor implementation and tests before recreating a feature that may already exist there. Adapt proven code or patterns when appropriate, while checking compatibility, security, licensing and GitNotes' architecture; never modify the separate MD-Editor repository as part of GitNotes work.
- Reuse-first for standard UI: prefer existing MD-Editor patterns or suitable components already installed in GitNotes for dialogs, confirmations, prompts, alerts, menus, tooltips, dropdowns and other common controls. If needed, prefer a mature, maintained and accessible importable library over a hand-built generic component. Evaluate any new dependency before proposing it; custom-build only genuinely product-specific behavior that existing components cannot reasonably cover.

## Current implementation

### Application shell and notes

- Public landing page at `/` introduces GitNotes, explains the current local-first scope and provides GitHub sign-in plus a direct local-workspace entry. The application workspace is served at `/app`; the route is selected in `src/main.tsx` without adding a router dependency.
- React workspace shell with a unified VFS file tree, global document tabs and format-specific document surfaces. Binary documents use a compact shared action row because the Office/HTML/PDF surface already presents its own filename and format controls.
- Create, select, rename and delete local notes. New note records and their VFS file nodes are created in one IndexedDB transaction.
- Debounced local autosave through IndexedDB/Dexie.
- Local-only status is shown in the workspace. GitHub OAuth Pages Functions are wired to the landing-page sign-in action; the returned token is removed from the URL fragment and held in sessionStorage for the current browser tab. The workspace can download one selected GitHub branch snapshot into the existing IndexedDB document stores, preserve Markdown as editable notes and all other repository blobs as binary documents, and switch the visible file tree between registered repositories. Imported documents retain their remote blob SHA and Git file mode and start with sync state `clean`; local edits are stored locally and become `dirty`. Symbolic links and submodules are rejected rather than silently imported incorrectly. The local workspace remains separate and unchanged.
- Startup safely handles the React StrictMode double invocation: if another initialization pass creates the `Notes` folder first, the second pass confirms the folder exists and continues.
- The top-bar Search control opens a global search across every local Markdown note, including closed notes, plus saved DOCX, XLSX, PPTX, HTML and SVG documents. Extracted text and unique bigrams/trigrams are persisted per document in the `searchDocuments` Dexie store; a multi-entry IndexedDB index narrows exact substring queries and supplies candidates for prefix/typo fallback matching. The index is populated lazily, refreshed when a source document's `updatedAt` changes, and stale entries are removed when source documents disappear. Current in-memory Markdown edits are reflected in the index; unsaved Office edits are not included. Office extraction reuses the vendored engine's parsers; HTML/SVG are read locally without executing page scripts. PDF is not indexed because the current native browser viewer does not expose its text to the application. Queries shorter than two characters use a full indexed-text scan. Selecting a Markdown note result opens the note at its first matched source range and highlights the available matches; fuzzy results highlight the matched source tokens. Office, HTML and other binary results open the document without in-document navigation.
- Settings, Help and note-scoped attachment manager controls are active; attachment files are stored locally as Blobs in the `noteAttachments` table. The mobile icon-only attachment-manager trigger exposes an explicit accessible name. Workspace folder creation, tree rename, recursive delete, binary-document delete and discard-on-close confirmations use a shared in-app action dialog rather than browser-native prompt/confirm windows. Chromium tests exercise folder creation in both workspace-tree and attachment-image workflows, note and recursive folder deletion, cancellation, and cleanup of note-owned attachments.
- The sidebar renders one recursive VFS tree for notes and binary files. The active document row is highlighted and exposed with `aria-current="page"`; switching to an active document expands its ancestor folders so the selected file remains visible. The selected destination folder uses a quieter inset accent marker, visually distinct from the stronger active-file highlight. File icons are format-specific and color-coded consistently with the Create menu. The Create menu and per-entry file-action menus use controlled popovers with accessible menu-item actions. Both menus close on outside click and Escape. The Create menu creates Markdown notes and blank DOCX, XLSX and PPTX files in the selected folder, or the legacy `Notes/` / `Documents/` defaults when no folder is selected. Imported supported files go to the selected folder, or `Documents/` by default. Closing the last open tab leaves the workspace with no active document; this empty tab state is persisted and restored after reload, without deleting the underlying file. The empty workspace presents a concise explanation and a direct Create Note action that reuses the existing note-creation flow.

### Markdown editor

- CodeMirror 6 with Source, Live and Preview modes. Long Markdown lines wrap in the editable Source pane in both Source and Live modes; horizontal scrolling is not required for ordinary prose.
- CodeMirror 6 Source and Live surfaces, including the rendered Live Preview pane, use the selected application theme for their backgrounds and foreground text.
- Markdown language extension with fenced Java, CSS and Python syntax highlighting selected by code-fence language tags, plus basic editor facilities: line numbers, heading-aware fold gutter, active line, bracket matching, close brackets and indentation. The native Markdown fold service supports ATX and Setext heading sections with level-aware boundaries; fenced-code and other structural nodes retain syntax-aware folding. Java/CSS/Python support is syntax highlighting only, not IDE functionality.
- Formatting toolbar: bold, italic, strikethrough, inline code, link, H1/H2, bullet/numbered lists, quote, horizontal rule, undo and redo. The link command prompts for a destination and applies it to selected text; Ctrl+K invokes the same command.
- Keyboard shortcuts for common inline formatting. The local search/replace panel is available from the editor toolbar and Ctrl+F; it supports next/previous match, replace next/all, case-sensitive matching, whole-word matching and regular expressions.
- Preview uses Marked with GFM and DOMPurify sanitization. Java, CSS and Python fenced blocks are highlighted in the rendered Preview with the same lazily loaded CodeMirror 6 / Lezer language parsers used by Source and Live; unsupported fence languages remain plain code. Task-list checkboxes in Live and Preview map back to Lezer-parsed ListItem/ListMark source positions and update the Markdown document; fenced-code lookalikes are excluded. Preview scroll synchronization attaches after the current rendered content is ready.
- Live keeps Markdown source editing and rendered output visible together; Markdown formatting is handled by the rendered Preview pane.
- A map keyed by document ID retains CodeMirror EditorState between tab switches, including undo history and selection. Editor change/state callbacks verify the mounted view's document ID before updating app state, preventing a late callback during a tab transition from writing into another note. Scroll position has one owner: the logical per-document position map and scroll coordinator. CodeMirror and Preview adapters restore that shared position, avoiding competing native and logical restoration mechanisms.
- An in-memory map keyed by document ID stores a logical document line and fractional offset for cross-surface mode switches (it is not a browser-reload persistence feature). `src/modules/editor/navigation/scroll-position.ts` adapts this position to CodeMirror 6 and rendered Preview; Lezer-derived paragraph, heading and image blocks are anchors for content-aware mapping, with proportional fallback only when rendered blocks cannot be matched.
- `src/modules/editor/navigation/scroll-coordinator.ts` owns scroll-surface registration, bidirectional propagation, echo suppression, retaining the last scroll-event position on detach without re-reading a surface that React may already have hidden or reused, CodeMirror restoration scheduled through its measurement cycle after layout, and the shared `scrollTo`/`subscribe` contract. The Minimap component uses this contract to control and observe scrolling without owning a second synchronization implementation. The CodeMirror adapter restores logical positions through CodeMirror's measurement cycle after layout. Cross-mode restoration tests use stable line geometry; line wrapping is covered independently by a focused Source/Live overflow test.
- The Outline is implemented as an optional desktop navigation panel. Its heading parser is isolated in `src/modules/editor/outline.ts`; the panel subscribes to the existing coordinator and never owns a separate scroll mechanism. ATX and Setext headings are supported, and fenced code is excluded by Lezer structure.
- `[[` completion searches local VFS files by note title or file name/path, ranks suggestions and inserts a root-relative Markdown link. It uses CodeMirror 6 autocomplete and Lezer structure to suppress suggestions inside fenced and inline code; `[[` is a typing trigger, not a persisted wiki-link syntax.
- The canvas minimap is implemented as an optional desktop panel. It shows Markdown structure, cursor and logical viewport; clicking or dragging it drives all registered surfaces through the existing scroll coordinator. The minimap is not shown by default and is hidden on narrow mobile layouts.
- Live displays the editable Source and rendered Preview simultaneously. Both visible surfaces register with the existing per-document scroll coordinator. The optional Outline panel lists ATX and Setext headings parsed from the Lezer Markdown syntax tree, highlights the heading at the current logical scroll position, and navigates through the existing per-document scroll coordinator in Source, Live and Preview. It is hidden on narrow mobile layouts. Image attachments can be inserted from the editor toolbar, pasted image clipboard data, or OS drag-and-drop. Image Blobs remain owned by the note in IndexedDB; Markdown stores stable `attachment:<id>` references. Live and Preview resolve those references to temporary object URLs at render time and revoke URLs when the rendered document changes or unmounts. Large raster images use the MD-Editor compression policy (1920 px maximum side; transparent PNG remains PNG; opaque PNG/BMP may become JPEG; GIF/SVG/WebP remain unchanged). The attachment manager remains the place to list, download and remove note-owned files. Language-by-extension selection remains planned. Local Markdown search/replace is implemented through CodeMirror's native search panel.

### Document domain and storage

`src/core/domain/document-format.ts` classifies Markdown, HTML, DOCX, XLSX, PPTX, PDF, text, CSV, common image/audio/video formats and archives. Recognized filename extensions take precedence over MIME metadata; MIME lookup is used when the filename has no recognized extension. This is a detection contract only and does not imply that a viewer/editor for every listed format is implemented.


- `src/core/domain/document-source.ts` defines the text DocumentSource, binary document storage contracts, document metadata/records, attachment metadata and sync-state types.
- `src/infrastructure/storage/local-document-source.ts` implements local text document CRUD and Blob-preserving binary document CRUD through Dexie.
- `src/modules/documents/OfficeDocumentViewer.tsx` adapts the locally vendored engine in `src/vendor/office-engine` for Office and other non-HTML binary documents. Office viewer chrome maps toolbar foreground and active-control colors to the workspace light, dark and Black themes; document pages, slides and spreadsheet cells retain their document-native colors. `src/modules/documents/html/HtmlDocumentViewer.tsx` is a separate HTML adapter. The HTML adapter passes the resolved application appearance to the engine so its title bar, source editor and scrollbars follow light/dark/Black themes; the sandboxed page keeps its own document styling. HTML source is edited in the vendored source editor and rendered in a sandboxed iframe with an opaque origin (`sandbox="allow-scripts allow-forms allow-modals"`, without `allow-same-origin`); the preview cannot read the parent DOM, GitNote storage or application JavaScript. The host can request printing through a narrow `postMessage` bridge. A restrictive CSP disables nested frames, plugins, workers and manifests. HTTP(S) scripts, styles, images, fonts, media and fetch/XHR are permitted so interactive pages can work; relative resource URLs resolve against `https://invalid.invalid/`, not the GitNote application. External scripts and page code can still send content to permitted network destinations, so previewing untrusted HTML is not equivalent to executing it offline.
- Document metadata includes repository ID, optional relative path, optional baseSha, and sync state: local, clean, dirty or conflict.
- `src/core/domain/workspace-file-system.ts` defines VFS contracts and path helpers.
- `src/infrastructure/storage/local-workspace-file-system.ts` implements local folder/file listing, folder creation, document registration, rename, move and recursive deletion.
- File/folder nodes live in Dexie fileNodes; file nodes reference text or binary documents by stable document ID.
- Folder/file rename and move update descendant paths and linked document metadata in one IndexedDB transaction.
- Removing a file/folder removes linked documents from local note storage.
- Existing notes are migrated into a Notes directory with stable document IDs. Dexie schema version 6 adds a separate `binaryDocuments` table; schema version 7 adds `searchDocuments` and its multi-entry trigram index; version 8 adds settings; version 9 adds note-owned attachments; version 10 adds the immutable `remoteFiles` baseline store for imported GitHub files. These upgrades are additive and retain the existing `gitnote-local` database and prior document records.
- Binary workspace file storage preserves file bytes as Blob records, separate from text notes. The unified sidebar tree displays notes and binary files together and supports folder selection, folder creation, Markdown note creation, blank DOCX/XLSX/PPTX creation and supported-file import. New Office documents are generated locally through the vendored engine's `parasToDocx`, `rowsToXlsx` and `blankPptx` builders, then registered atomically in the VFS and opened in their format-specific editor. The default destinations remain `Notes/` for new notes and `Documents/` for Office creation/import when no folder is selected.
- `src/vendor/office-engine` contains the runtime TypeScript source required by GitNotes from upstream `p10node/office-engine` tag `v0.18.0` (MIT), pinned to commit `d7126505a00a431529d479c11d8d3372aeaf6cd0`. GitNotes imports and compiles this source directly; `@p10node/office-engine` is not an npm dependency, and neither build nor runtime requires access to the upstream GitHub repository or npm. React and React DOM are provided by GitNotes. DOCX, XLSX and PPTX use the local engine; HTML uses a dedicated GitNotes adapter over the same engine, Its source editor and sandboxed iframe preview have independent scroll containers; the host does not inspect or synchronize the iframe document. GitNotes currently exposes DOCX, XLSX, PPTX, Markdown, HTML, SVG and PDF in its import picker and persists imported files as Blob records. Imported filenames are validated as single path segments; digits including `0` are valid, while path separators and NUL are rejected. Editable formats persist changes through the `onSave` Blob callback; PDF remains read-only. Legacy Office/OpenDocument and CSV/plain-text conversions are not exposed yet because the engine can save those formats under a different extension; GitNotes still needs atomic VFS path updates for format conversion. This is a format-specific adapter, not the shared document-opening contract for every format. Note-scoped attachment ownership, Blob storage, manager UI (add/list/download/remove) and transactional cleanup when deleting a note or a folder containing notes are implemented.

### Workspace model

- WorkspaceManager separates registered repositories, globally open tabs, active-tab selection and active repository.
- Local workspace repository is registered by the app. Authenticated GitHub repositories can also be registered with a selected branch; registration is persisted in the workspace snapshot.
- Workspace snapshots are persisted in Dexie.
- The document tree and editor operate on the explicitly active repository. GitHub branch snapshots are imported into repository-scoped IndexedDB folders, Markdown notes and binary documents; the local workspace remains separate. Markdown notes and binary documents share one format-neutral tab strip.
- Remote capability checks and the GitHub REST/Git Data transport exist. Imported remote edits and file operations are local-only. The immutable imported baseline is retained while users rename, move or delete remote files in the local VFS. The sidebar Working Tree panel reads the active repository's baseline and all local note/binary records, then lists added, modified, renamed/moved and deleted paths without contacting GitHub. A read-only commit preview shows the corresponding add, update, delete and move operations; it performs no remote writes. Refresh, branch switching and conflict resolution remain unconnected.

## Current automated quality gates

- npm test: Vitest unit tests.
- npm run test:e2e: Playwright browser tests; CI installs Chromium and runs them.
- npm run build: TypeScript project build and Vite production build.
- GitHub Actions workflow: .github/workflows/ci.yml, with independent Unit tests, Browser tests (Chromium) and Production build jobs.
- Playwright failure artifacts include HTML report, screenshots and traces.
- Scroll regression coverage checks Source and Live continuity, Preview synchronization, independent positions for separate notes, Preview image-load/ResizeObserver notifications, Live's simultaneous bidirectional Source/Preview synchronization, and small fractional mouse-wheel increments in Live. Office Chromium coverage builds minimal valid DOCX/XLSX/PPTX fixtures and verifies import, in-editor content changes, explicit Save callbacks, IndexedDB persistence and edited content after reload. HTML Chromium coverage verifies sandbox flags, opaque-origin isolation, script execution, the print bridge, source-to-preview updates, and independent scrolling of the source editor and iframe document. Minimap coverage verifies Lezer-derived line marks, pointer mapping, click navigation and dragging in Source, Live and Preview. Heading-folding Chromium coverage targets the intended second foldable heading and verifies ATX/Setext section boundaries, nested headings, fenced-code exclusion and unfolding. Markdown image interaction unit coverage verifies Lezer source ranges, title-preserving width metadata, reset behavior and exclusion of code examples. External Markdown image Chromium coverage verifies that the no-referrer policy survives DOM sanitization and that remote image requests omit the Referer header. Outline unit tests cover ATX/Setext parsing and code exclusion; Chromium coverage verifies outline navigation in all three modes and live updates after editing. Line-wrapping coverage checks long lines in Source and Live and guards against horizontal overflow. Cross-mode scroll restoration compares the coordinator's logical position with the CodeMirror 6 adapter's `readPosition()` result through a development-only E2E hook; it does not infer editor position from DOM line geometry.
- Do not mark a commit verified unless all three latest CI jobs pass.

## Roadmap and status

### Stage 0: local workspace/editor foundation

- [x] Introduce DocumentSource and local IndexedDB adapter.
- [x] Add document path, base SHA and sync-state metadata.
- [x] Introduce local VFS domain contract and IndexedDB implementation.
- [x] Add folder creation, atomic document-plus-file creation, file registration, rename, move and recursive delete operations.
- [x] Preserve CodeMirror EditorState per document tab.
- [x] Use Lezer syntax-tree information for Markdown-aware minimap structure and preview scroll anchors.
- [x] Verify per-tab cursor, selection, scroll and undo history in Chromium.
- [x] Add/verify visual browser regression coverage for Source and Live.
- [x] Fix all failures in the latest CI browser-test run.
- [x] Keep project documentation synchronized with actual implementation.

### Stage 1: Markdown editing experience

- [x] Syntax highlighting for Java, CSS and Python in Markdown fenced code blocks, selected by the language tag after the opening fence. This is highlighting only; no language-specific completion, diagnostics, compilation or execution.
- [x] Line wrapping in Source and Live, enabled by default through CodeMirror 6.
- [x] Outline navigation with Lezer-based headings and synchronized scrolling across Source, Live and Preview.
- [x] Minimap with synchronized click/drag navigation and Chromium coverage.
- [x] Live mode with side-by-side Source and Preview panes and bidirectional synchronized scrolling.
- [x] Interactive task-list checkboxes in Live and Preview; changes update the underlying Markdown source using Lezer list-item positions.
- [x] `[[` file-link suggestions in the Markdown editor. Selecting a result inserts a root-relative Markdown link; the trigger itself is not stored as wiki-link syntax.
- [x] Insert URL on selected text: the toolbar and Ctrl+K prompt for a destination, wrap selected text as a Markdown link, insert a selectable placeholder when there is no selection, and reject unsafe URL schemes.
- [x] Markdown print support through a sanitized, format-specific browser print document.
- [x] Local Markdown search and replace through CodeMirror's native search panel, exposed by the toolbar and Ctrl+F; includes replace-next/all and match options.
- [x] Heading-section folding through the native CodeMirror Markdown fold service and fold gutter, covering ATX and Setext headings with level-aware section boundaries.

### Stage 2: file management and navigation

- [x] Initial visible file/folder tree backed by the repository VFS; folder selection, folder creation, note creation and supported-file import work within the selected folder.
- [x] Rename and move file/folder actions, drag-and-drop into folders or the workspace root, and recursive deletion from the tree.
- [x] Rewrite local Markdown link and image destinations when a note or referenced workspace item is renamed or moved.
- [x] Global content search across local Markdown notes, DOCX, XLSX, PPTX, HTML and SVG files.
- [x] Persistent IndexedDB search index using per-document extracted text and a multi-entry bigram/trigram index for exact substring candidate selection and prefix/typo fallback.
- [x] Navigate from global search results to matching Markdown source ranges and highlight the available occurrences.
- [x] Backlinks panel for local Markdown links to other notes in the same repository. It uses Lezer link nodes and VFS-relative path resolution; it does not create a persistent index.
- [ ] Hide only GitNotes-owned marker files; keep user dotfiles visible.

### Stage 3: images and attachments

- [x] Note-scoped attachment manager with local Blob storage, add/list/download/remove actions and automatic cleanup when the parent note or containing folder is deleted.
- [x] Image insertion from the editor toolbar, clipboard paste and OS drag-and-drop, with note-owned IndexedDB Blobs and Live/Preview rendering.
- [x] Resolve Markdown image references to ordinary image files in the workspace tree, supporting note-relative and workspace-root-relative paths without moving or copying those files into note attachments.
- [x] Import common raster image formats as ordinary binary workspace documents and preview them independently.
- [x] Resize rendered Markdown images by dragging a handle in Live/Preview; persist width in a reserved Markdown image-title marker while preserving the original image destination and title. The image context menu supports copying the Markdown, opening the rendered image, resetting its size and removing its reference from the note without deleting the note-owned attachment.
- [x] External Markdown images load from HTTP(S) URLs without sending a Referer header. Protocol-relative URLs are normalized to HTTPS. URLs using other schemes, invalid hosts or embedded credentials render a blocked placeholder; local workspace paths and note-owned `attachment:` references keep their existing resolution behavior.
- [x] Deleting a note and its owned attachments as one IndexedDB transaction. Attachments are exclusively note-owned, so there are no shared-reference cases.

### Stage 4: multi-format document support

The goal is format-appropriate experiences within one workspace, not a single Markdown editor with file previews bolted on.

- [x] Shared document-opening descriptor and per-format capability model (view, edit, import, export, print). Viewer dispatch, import validation and Download/Print action availability use the same format contract; unsupported formats do not fall through to the Office viewer.
- [x] Shared workspace Download and Print actions for Markdown and imported binary documents; each format delegates printing to its own renderer.
- [x] Separate Blob-preserving IndexedDB storage for binary workspace documents, including atomic VFS registration, path updates and recursive deletion.
- [x] Read-only PDF viewer using the browser's native PDF renderer; system print and original-file download only.
- [x] DOCX viewer and editing strategy: browser-local editing through the locally vendored office-engine source.
- [x] XLSX viewer and editing strategy: browser-local editing through the locally vendored office-engine source.
- [x] PPTX viewing/editing scope: browser-local editing through the locally vendored office-engine source.
- [x] Create blank DOCX, XLSX and PPTX files locally through the vendored engine and open them in the matching editor.
- [x] HTML source editing with an interactive sandboxed iframe preview. The iframe has an opaque origin, allows scripts, forms and modal APIs (needed for page dialogs and printing), denies same-origin access, nested frames, plugins, workers and popups/top-level navigation. HTTP(S) resources and network requests are permitted for interactive pages; relative URLs use a non-application base host. External page code can still transmit its content to network destinations allowed by CSP.
- [x] Filename/MIME format detection and format-specific viewer dispatch for supported Office, PDF, HTML and image documents. Detected but unsupported formats use an explicit unsupported viewer and are not silently routed through Office.
- [x] Lazy-load the Office, HTML, PDF and image viewers with React lazy imports; each viewer chunk is requested only when a document of that format is opened.
- [ ] Complete and document the per-format import/export policy, including conversion behavior and unsupported formats.

### Stage 5: GitHub integration

Only after editor and local workspace foundations are ready:

- [x] GitHub repository picker using the authenticated account's accessible repositories, with branch selection and persisted repository registration.
- [x] Initial branch snapshot download into repository-scoped IndexedDB notes, binary documents and VFS folders; repository selector switches the active file tree without changing global tabs or overwriting local workspace data.
- [x] Server-side OAuth start/callback handlers and public GitHub sign-in entry point; a separate OAuth App and Cloudflare Pages secrets still need deployment configuration.
- [x] GitHub REST/Git Data transport adapter for account/repository metadata, branch listing, stable recursive tree snapshots, blobs and guarded multi-file commits. Initial snapshot import preserves binary bytes and remote base SHAs; remote writes/refresh remain unconnected.
- [x] Repository-scoped immutable file baseline persisted separately from editable workspace records, plus a pure Working Tree diff model for added, modified, deleted and moved files.
- [x] Local staging operations for imported repositories: rename, move and recursive delete update only IndexedDB records; the original baseline is preserved as the source for Git deletion/rename detection. Markdown links rewritten by relocation mark remote-based notes dirty.
- [x] Git Data API batch commit construction with one commit for multi-file writes, moves and deletes; branch updates are non-force and recheck the branch head before publication.
- [x] User-facing repository-scoped Working Tree change review for added, modified, renamed/moved and deleted files; the panel refreshes from local state and performs no remote writes.
- [x] Read-only commit preview for added, modified, deleted and moved files.
- [x] Explicit atomic Commit action from Working Tree: added/modified content is uploaded as Git blobs, unchanged moves reuse existing blobs, old paths are deleted in the same tree, and the local remote baseline advances only after the branch update succeeds. Open unsaved Office/HTML edits must be saved before committing.
- [ ] Stale-branch conflict review and resolution.
- [ ] History and explicit push/sync actions.
- [ ] Queue/rate-limit remote mutations and never overwrite remote changes automatically.

## Known limitations and cautions

- The sidebar renders one recursive VFS tree for notes and binary files. Users can select folders, create child folders, create Markdown notes or blank DOCX/XLSX/PPTX documents, import supported files, rename and move entries through per-item actions, drag entries onto folders or the workspace root, and recursively delete folders. The per-entry action-menu button remains visible without requiring hover on desktop or mobile. Existing `Notes/` and `Documents/` paths remain intact and visible as ordinary folders.
- The document-opening descriptor and capability map are implemented in `src/core/domain/document-opening.ts`. Supported formats route to their existing format-specific viewers; detected but unsupported formats show a clear fallback and can still be downloaded in their original form. Export currently means downloading the current/original file, not format conversion.

Current import/export behavior is deliberately conservative:

| Format | Import | View/edit | Export | Print |
| --- | --- | --- | --- | --- |
| Markdown (`.md`) | Yes | Markdown editor | Current Markdown content as a file | Sanitized print rendering |
| HTML (`.html`) | Yes | Source editing plus sandboxed preview | Current HTML Blob | Preview print bridge |
| DOCX / XLSX / PPTX | Yes | Vendored Office editor | Current saved/original format Blob | Office engine |
| PDF | Yes | Read-only native browser viewer | Original PDF Blob | Browser PDF print |
| Supported images | Yes | Image viewer, read-only | Original image Blob | Not currently exposed |
| Text, CSV, audio, video, archives and unknown formats | No dedicated import | Unsupported fallback | Original file only when already present in the workspace | Not supported |

“Export” currently means downloading the current or original file, never conversion to another format. CSV/plain-text and legacy Office/OpenDocument imports remain disabled until conversion can update both file bytes and VFS extension/path atomically. The viewer modules for Office, HTML, PDF and images are dynamically imported on demand; once opened, a tab keeps its viewer mounted to preserve its in-memory state. Hiding only GitNotes-owned marker files remains planned; arbitrary user dotfiles must remain visible.
- Legacy Office/OpenDocument, CSV and plain-text conversion imports are intentionally not exposed until converted output names/extensions can be updated atomically in the VFS. PDF is read-only and relies on browser-native PDF support. Audio, video and archive formats are detected but do not yet have dedicated viewers or import support.
- The VFS rewrites local inline Markdown link and image destinations when notes or referenced workspace files/folders are renamed or moved. The Backlinks panel lists other local Markdown notes that link to the active note through parsed Markdown links. Wiki links, HTML links and external URLs are not treated as workspace backlinks. Global search persists extracted text and bigrams/trigrams in IndexedDB and checks source timestamps before reusing cached entries; Markdown content is also compared directly to avoid stale results if a timestamp is reused. Exact substring matches take priority; only when none exist does search try token prefixes and small spelling differences. Fuzzy matching requires every query word to match and is limited to short edit distances; it does not provide stemming or semantic search. Queries shorter than two characters scan all indexed text. PDF content is not indexed because the native browser PDF viewer does not expose its text layer to the application. In-document match navigation is currently limited to Markdown notes; Office, HTML and PDF results only open their respective document surfaces.
- Attachments are stored as note-owned Blobs in `noteAttachments`. The manager supports adding, listing, downloading and removing files; deleting a note or a folder containing notes removes the owned attachments transactionally. Workspace image files remain separate binary documents in their chosen VFS folders. Markdown local-image resolution supports relative and root-relative paths, and local inline Markdown image/link destinations are rewritten on workspace relocation. External Markdown images load from HTTP(S) URLs with `referrerpolicy="no-referrer"`; protocol-relative URLs are upgraded to HTTPS. Other URL schemes, malformed hosts and credential-bearing URLs are blocked in Preview. This reduces referrer leakage but does not hide the viewer's IP address from the image host. Rendered Markdown image resizing and its context menu are implemented; removing an image reference from the note does not delete its note-owned attachment.
- GitHub OAuth handlers, the landing-page entry point, repository/branch picker, initial remote snapshot import and active-repository selector are implemented. Imported Markdown and binary files are stored locally per repository and can be opened/edited; changes are not pushed. Remote file rename/move/delete are enabled as local-only staging operations. The imported baseline is retained to represent renamed and deleted paths; no GitHub write occurs from these operations. The sidebar Working Tree review, commit preview and explicit single-commit operation are connected. Commit publishes one atomic Git Data API commit for the active repository/branch and updates the local baseline after success. Unsaved Office/HTML edits are blocked until saved. Only the initially selected branch is loaded; branch switching, remote refresh, Push and conflict resolution are not implemented. Git LFS pointers are imported as ordinary Git blobs rather than dereferenced LFS content. Symbolic links and submodules are rejected with an explicit import error. The OAuth token is stored in sessionStorage for the current tab; token refresh/revocation and PKCE are not implemented.
- Do not claim roadmap items are implemented until source, tests and user-visible UI confirm them.
- CI run `46404739295` on commit `3cf41e541ebc84e81bb3fe8bd4d74317efa18921`: the new Working Tree unit suite exposed an expected-order mismatch in its test; the implementation deliberately sorts by path, so `Notes/new.md` precedes `README.md`. The expected array is corrected to the defined stable ordering. Browser/build jobs for that commit are not considered verification; the next full run must pass all three jobs.
- CI run `46325350079` on commit `bfff65a8df8be7b56436372f2febcd2ef52876f8`: unit tests and production build passed; Chromium reported 83 passed and 2 failed. The migration locator and 320px top-bar regressions were fixed. Both remaining failures showed `Failed to execute 'fetch' on 'Window': Illegal invocation`: `GitHubClient` stored the native fetch function and invoked it as an instance method, losing the required global receiver. The client now binds its fetch implementation to `globalThis`, with a unit regression test. The next CI run must verify the browser fix.
- CI run `46325738109` on commit `e44376ee83260dc55c55738976a76523514a4734`: unit tests and production build passed; Chromium reported 83 passed and 2 failed. The unbound `window.fetch` defect was fixed: both GitHub browser scenarios now successfully listed and imported the mocked repository. The remaining failures were test assertions only: the repository-picker opener matched both the toolbar button and the dialog's close button, and the editor's contenteditable input retained a trailing newline. The next run uses an exact button locator and expects the newline produced by CodeMirror.
- CI run `46326096744` on commit `3454fce24bd708033d5a39b9cdc8d813816c72ec`: all three required jobs passed. Unit tests passed, Chromium browser tests passed (85 tests), and the production build passed. The GitHub picker/import flow, active repository switching, local edit persistence, narrow mobile layout and migration assertions are verified.
- CI run `46324158737` on commit `d21ad283b4f5236dcad361519647d307fce7bd4e`: unit tests and production build passed; Chromium reported 81 passed and 4 failed. The failures were two GitHub picker/import browser tests that received an empty repository list, a migration test whose text locator matched both the visible repository name and its select option, and a 320px layout test where the top bar widened the page to 345px. The migration assertion now targets the visible repository-name element; the narrow top bar uses smaller controls and spacing. The GitHub picker/import failure was subsequently traced to an unbound native `window.fetch` call in `GitHubClient`, not to the API fixture.
- CI run `45925386493` on commit `060a43a` passed unit tests and production build but reported 2 failed, 2 flaky and 6 passed Chromium tests. Trace review showed several browser tests began typing immediately after clicking the asynchronous Create Note action, before the new tab became active. Browser tests now wait for the new tab before editing. New note and VFS file creation are also one IndexedDB transaction. CI run `45925981117` on commit `a6f51de` passed all three required jobs (unit tests, Chromium browser tests and production build).
- CI run `45926418333` on commit `ab3f8cd`: unit tests and production build passed; all four new IndexedDB migration browser tests failed before reaching the app because their fixture used `about:blank`, where Chromium denies IndexedDB access for the opaque origin. The fixture was moved to an inert same-origin document in commit `70d38e1`.
- CI run `45929669574` on commit `70d38e1`: unit tests and production build passed; 3 migration browser tests failed because the fixture opened raw IndexedDB versions `1`–`4`, but Dexie schema versions `1.0`–`4.0` map to native IndexedDB versions `10`–`40`. The fixture therefore did not represent the historical Dexie databases and some tests were false positives. Commit `810a21b` changed the seed helper to use `version * 10` and check the native DB version.
- CI run `45930037415` on commit `810a21b`: unit tests and production build passed; 12 browser tests passed and 2 migration tests failed. The v3 migration itself preserved the workspace; its UI assertion matched both the tab label and breadcrumb, so it now uses an exact text match. The v4 migration preserved all three records, but the test incorrectly expected the oldest note to open first; the app sorts notes by updatedAt descending, so the newest note (`Traversal`) is active. The v1 migration test now also asserts the final native IndexedDB version is 50, rather than relying only on the welcome-note UI.
- CI run `45930326700` on commit `c07bcc9`: unit tests and production build passed; 13 of 14 Chromium tests passed. The remaining v3 migration failure was an incorrect expected path in the test: migration fallback paths use the normalized title plus the first eight characters of the document ID, matching the version 2 migration test. The expected path is `Notes/workspace-note-legacy-n.md`; no migration implementation change is required.
- CI run `45939534273` on commit `816748e`: unit tests and production build passed, but Chromium failed the per-note scroll-restoration workflow. A later attempt to use CodeMirror 6 native scroll snapshots also failed the same browser scenario; native snapshots were removed so the logical coordinator remains the sole scroll-position owner.

- CI run `45931056613` on commit `e99dc0e`: all three required jobs passed (Unit tests, Browser tests (Chromium), Production build). The v3 migration browser assertion was corrected to expect the normalized fallback path produced by the migration.
- CI run `45942368099` on PR merge commit `fafedc6`: unit tests and production build passed; 14 of 15 Chromium tests passed. The per-note scroll-restoration test failed after switching away from and back to a note (expected scrollTop above 1549, received 7). The StrictMode coordinator-lifecycle hypothesis did not resolve it. CI run `45946180242` on PR merge commit `5696b3c`: unit tests and production build passed; 14 of 15 Chromium tests passed. The same test now failed earlier, on the first Source-to-Preview switch (Preview scrollTop remained 0). Trace/code inspection identified the cause: cleanup read the Source surface after React had hidden it; `isConnected` remained true, but its scroll offset had reset. The coordinator must not read any surface during detach and must retain the last scroll-event position. Preview DOM is keyed by document ID to prevent reuse across notes.

## Vendored office-engine maintenance policy

- The source in `src/vendor/office-engine` is the authoritative engine code used by GitNote. Do not replace it with an npm dependency, Git dependency, remote runtime import or build-time download.
- The current baseline is upstream `p10node/office-engine` tag `v0.18.0`, commit `d7126505a00a431529d479c11d8d3372aeaf6cd0`, under the MIT license. Keep the upstream provenance and license files with the vendored code.
- Updates are manual, selective and controlled. Review upstream releases/commits and import only changes that fix a relevant defect, address a security issue or provide a capability GitNote actually needs. Do not follow upstream `HEAD` automatically.
- Do not import unrelated upstream components such as `packages/convert`, server/Docker services, playgrounds, examples, upstream tests or build infrastructure unless a separately approved GitNote requirement needs them.
- For each update, record the exact upstream tag/commit in `src/vendor/office-engine/UPSTREAM.md`; inspect the changed files, dependency and license implications, and adapt only the required runtime source. Preserve GitNote-specific adapters and integration code outside the vendored engine.
- Verify the production TypeScript/Vite build, unit tests and Chromium workflows for DOCX, XLSX, PPTX and HTML. A vendor update is complete only after all three required CI jobs pass for the resulting `main` commit.


## Settings

The Settings dialog is implemented in `src/modules/settings`. Preferences are stored independently in the `settings` Dexie table under the existing `gitnote-local` database (schema version 8); the upgrade is additive and leaves notes, binary documents, file nodes, search index and workspace snapshots intact. Schema version 9 adds the `noteAttachments` store for note-owned file Blobs.

Implemented preferences:
- Appearance: system/light/dark/Black (OLED) theme and comfortable/compact workspace density. Black (OLED) uses a true-black workspace background with slightly lighter panels; system mode continues to follow the OS light/dark preference.
- Markdown editor: default Source/Live/Preview mode, editor font size, line wrapping, line numbers, and default visibility of Outline and minimap. CodeMirror 6 compartments reconfigure line wrapping and line-number gutters without replacing the editor state.
- Workspace: restore open tabs on startup and remember the sidebar open/closed state.

Disabling tab restoration starts with no previously open tabs; it does not delete documents. Settings do not configure Office, HTML or PDF viewer behavior. Backup/restore, GitHub connection settings, attachments and localization settings are not part of this dialog.


## Workspace interface direction

The workspace uses a restrained, file-oriented interface inspired by FileWorld's visual simplicity, not its feature set. GitNote prioritizes fast access to files and notes, clear document focus and compact contextual actions; it is not intended to reproduce the Microsoft Word ribbon or compete with a full office suite on toolbar breadth.

The first visual refresh updates the shared application chrome: top bar, repository indicator, file-tree sidebar, document tabs, note header and Markdown editor surface. Shared design tokens cover light, dark and OLED themes. Existing navigation, storage, tab lifecycle, editor modes and document actions remain unchanged. The latest chrome refinement makes the repository context visibly distinct, gives the tab strip its own navigation plane with an accent marker on the active tab, and separates the note identity/actions header from the editing surface. The treatment uses existing theme tokens and retains the compact mobile hierarchy. Mobile keeps the same information hierarchy with a narrower navigation drawer and compact controls. While the drawer is open, a dimmed backdrop blocks the document surface and closes navigation when tapped; it is not rendered on desktop.

The top bar exposes separate Search, Help and Settings actions. Selecting or creating a document automatically scrolls its active tab into view within the horizontally scrollable tab strip. Help opens a compact, responsive in-app reference for workspace navigation, the three Markdown modes, verified keyboard shortcuts, supported document behavior and the current local-only save boundary. Icon actions expose descriptive hover/focus titles. File-tree action buttons also expose item-specific accessible names, so actions for similarly positioned files and folders remain distinguishable to assistive technology. Browser tests that target file and folder rows use exact accessible-name matching so these contextual action labels do not create partial-name collisions. Storage error alerts use semantic danger colors from the shared light, dark and OLED theme tokens rather than fixed light-mode colors. Settings, Help and workspace action dialogs move keyboard focus inside when opened, trap Tab/Shift+Tab within the dialog, and restore focus to the invoking control when closed. In Markdown Preview reading mode, prose blocks use a centered 78ch measure for comfortable scanning on wide displays; tables and fenced code retain the available width. Live mode keeps its existing side-by-side layout and sizing. When no document tab is active, the workspace shows a focused empty state with a direct action to create a note.

- On mobile, compact density preserves the 58px top-bar height and matching sidebar offset so the navigation drawer remains flush beneath the header. The navigation backdrop begins at the same 58px boundary and sits below the drawer. Selecting a file from the drawer opens it and closes the drawer on screens up to 700px; selecting folders keeps the drawer open for continued navigation, and desktop file selection leaves the sidebar open. On narrow phones, fixed brand and action controls retain their size while the repository label truncates (and collapses to its branch icon at 360px and below); the document tab strip scrolls independently without widening the page. On phones, the Markdown note title occupies its own full-width row above the document actions so the title does not compete with compact action controls.