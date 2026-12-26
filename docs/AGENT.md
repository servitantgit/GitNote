# Agent instructions for GitNotes

These instructions are mandatory for every task in this repository.

## 1. Start with repository context

1. Read `docs/PROJECT-MEMORY.md`, `docs/DECISIONS.md`, and the relevant entries in `docs/KNOWN-ISSUES.md` first.
2. Read this file (`docs/AGENT.md`) for the mandatory working rules; search and read only relevant sections of `docs/PROJECT_DOCS.md` rather than loading its entire historical reference for unrelated tasks.
3. For GitHub synchronization, Save/Commit, conflict, concurrency, caching or request-count work, search/read the relevant sections of `docs/GITHUB-SYNC-RESEARCH.md`; update its findings, step status and working log as work proceeds.
4. Verify `servitantgit/GitNote`, branch `main`, and the current head SHA before any write.
4. Read relevant source files and tests before proposing or changing implementation.
5. Treat the current repository state on the target branch as authoritative. Do not rely on old chat summaries or assumptions when they contradict the code.
6. Check the current branch head before writing. Use compare-and-swap when advancing a branch; never force-push.
7. If either required document is missing or stale, restore/update it before feature work.

**Active plan authority:** follow `docs/ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md` for the current execution order and stage scope. Older implementation plans that conflict with it are historical/superseded and must not be resumed. Preserve completed-stage evidence and architecture/product contracts; do not delete historical records merely because a plan is superseded.

## 2. Scope and change discipline

- Implement only the task explicitly requested.
- Do not refactor unrelated code, redesign adjacent UI, add speculative abstractions, or silently change product behavior.
- Preserve existing working behavior unless the task explicitly changes it.
- Ask one concise clarification only when an essential product decision is genuinely ambiguous. Do not ask the user to repeat decisions already recorded here.
- Keep changes small, reviewable, and grouped by purpose. Avoid unnecessary commits.
- Do not modify the separate MD-Editor repository or deployment.
- Do not claim completion until code, documentation and required verification are complete.

## 3. Product decisions that must be preserved

- GitNotes is a separate product from MD-Editor and a multi-format browser workspace whose GitHub-backed repository/branch workspaces are primary and persistent local workspace is secondary/explicit while signed in. The GitHub-backed mode is remote-first: load repository metadata/tree first, fetch file content on demand, and retain a local working cache plus staged edits. IndexedDB is not a mandatory full clone of every remote repository.
- MD-Editor interoperability is one-way: GitNotes must read and preserve supported legacy files/assets created by MD-Editor, but GitNotes-created files may use GitNotes-native conventions. Reverse compatibility is not required. Keep legacy reading in a separate compatibility adapter/parser so native GitNotes creation does not inherit legacy write constraints.
- The intended product is a multi-format personal workspace: OneNote Online + Git, with support for notes, Office documents, PDF, HTML and other file types. It is not a Markdown-first editor, a Google Docs collaboration clone or an Obsidian knowledge-graph clone. Markdown is one supported document format, not the product's organizing principle. The approved repository access model is remote-first with lazy file-content loading; see `docs/Remote-first-workspace.md` for the diagnostic, migration plan and current status.
- The workspace must provide format-appropriate viewers and editors rather than forcing every file through the Markdown editor. Office, PDF, HTML and other formats are part of the product direction; exact per-format editing, conversion and export capabilities must be specified separately and must not be implied before implementation.
- Desktop/laptop is the primary work environment; mobile is mainly for quick notes and viewing.
- CodeMirror 6 is the selected engine for the Markdown source editor, not a universal editor for every format. Do not reintroduce CodeMirror 5 APIs or unpinned CDN dependencies.
- Keep exactly three editor modes: Source (Markdown source editing), Live (editable Source and rendered Preview side by side with bidirectional synchronized scrolling), and Preview (reading). Do not add a separate inline-formatting Live Preview mode.
- Preserve per-tab editor state: text, selection/cursor and undo history; preserve scroll position where implemented. Switching documents must not leak history or content.
- All opened tabs are global. A tab belonging to an inactive repository remains locally editable, but remote Git operations are disabled. Selecting a tab must not silently activate its repository.
- No automatic commit or push. Opening or restoring a GitHub-backed tab revalidates that document against the tab's repository branch and fetches its blob when the path/SHA/mode changed. If local and remote versions diverge, require an explicit local-versus-remote choice; never silently discard local work. The shared Save action persists editable Markdown, HTML, DOCX, XLSX and PPTX content locally; for remote-backed documents it then commits only that document. Read-only PDF/images do not expose Save. Working Tree Commit remains the explicit batch action. All remote mutations stay repository/branch scoped.
- Do not implement GitHub repository manager, GitHub API transport or OAuth before the editor and local workspace foundations are ready, unless the user explicitly changes this order.
- Notes own their attachments. Do not introduce one shared global attachment folder. Deleting a note must not leave unmanaged attachment clutter.
- Preserve the IndexedDB database name gitnote-local for compatibility with existing local data.


### 3.1 Approved GitHub-primary/local-secondary workspace boundary

- GitHub is primary after sign-in and signed-in startup/reload: land in the last/active connected GitHub repository or picker/create flow, never local merely because it was previously active. Persistent local is secondary: a cold signed-out/dead-token launch shows the GitHub-first login gate with an explicit local option (remembered only for that browser session), and while signed in local appears only by explicit picker/tab switch, and is not a temporary guest/import mode or legacy feature scheduled for removal.
- The local workspace stores its own persistent documents and note-owned attachments in browser storage. Each GitHub workspace is remote-first: GitHub is canonical for repository content, while browser storage is that repository/branch's cache and working area for materialized files, editor state and unsaved changes.
- Keep local workspace data separate from every GitHub repository/branch workspace. Repository-scoped documents, file trees, attachments, search results/index entries and Working Tree state must not leak into another workspace. Open tabs remain in the approved global tab strip, but each tab retains its repository/branch identity and inactive tabs must not silently activate remote operations.
- Explicit Save and Git Working Tree Commit remain distinct. Local-workspace Save persists locally; GitHub-backed Save follows the established per-document GitHub workflow. Working Tree Commit publishes a reviewed batch. Do not introduce automatic commits or pushes while typing.
- GitHub logout must name GitHub-unpublished changes and genuinely unsaved in-window edits separately, clear GitHub cache/session token, and preserve local workspace/templates. Unchanged/opened/demo/autosaved local notes are not unsaved/unpublished and must not warn. Separate clear-all deletes saved browser data and must call it that. Do not claim that the GitHub OAuth grant is revoked or alter GitHub repository content.
- After GitHub logout, the next session must not display the previous GitHub account cache; preserved local workspace data is intentionally account-independent. Account-scoped GitHub cache isolation is a security requirement.
- Do not claim that JavaScript can erase every browser/OS trace or all browser-managed HTTP cache. The guarantee is limited to GitNotes-controlled storage and app-managed caches.
- Before logout, if GitHub-unpublished or genuinely unsaved changes exist, present an explicit decision and do not silently discard them. Saved local data alone is not a warning.

## 4. Architecture and implementation rules

- Keep React + TypeScript + Vite and CodeMirror 6.
- Keep domain contracts independent from browser storage and GitHub transport.
- Use DocumentSource for document CRUD. The current local IndexedDB implementation is the first adapter; a future GitHub adapter must not require rewriting the editor.
- Use WorkspaceFileSystem for repository-scoped virtual files and folders. Paths are normalized, relative to repository root, and unique within a repository.
- Keep file-tree operations transactional. Rename/move must update descendant paths and linked document metadata atomically. Recursive deletion must remove linked local documents consistently.
- Keep IndexedDB/Dexie schema upgrades additive and migration-safe. Never delete or recreate existing notes to simplify a migration. Add migration tests for existing data.
- Keep remote state explicit: path, optional baseSha, and sync state local | clean | dirty | conflict. A conflict must never be overwritten automatically.
- Use Lezer syntax-tree information for Markdown-aware editor behavior where code regions must be excluded. Regex-only Markdown parsing is not an acceptable substitute for structural syntax information.
- Sanitize rendered HTML. Do not insert unsanitized user-authored HTML into the DOM.
- Keep modules and CSS scoped. Avoid giant monolithic files and unnecessary frameworks or plugin systems.
- Lazy-load heavy format viewers/adapters where practical.
- Hide only GitNotes-owned marker files in a future file tree; do not hide arbitrary user dotfiles.


### 4.1 Preventive architecture and maintainability

Architecture quality is a continuous responsibility, not cleanup deferred until a defect or large refactor makes it unavoidable.

- Before proposing an implementation, assess the affected architecture: module responsibilities, dependency direction, coupling, data flow, public interfaces, lifecycle ownership, and likely regression surfaces.
- Proactively identify design choices that could create avoidable technical debt, fragile upgrade paths, duplicated logic, hidden side effects, or expensive future migrations. Explain material risks and recommend preventive measures before implementation.
- Organize code by cohesive responsibility. Keep related types, logic and tests together behind clear module boundaries; avoid circular dependencies and unclear ownership.
- Keep files reasonably small and navigable. Split a growing module when it starts to contain multiple independent responsibilities. Do not let central components become dumping grounds for unrelated state or workflows.
- Avoid both extremes: monolithic files and excessive fragmentation into one-file-per-trivial-helper. A module should represent a meaningful responsibility with a clear interface.
- Prefer stable, explicit contracts between layers. Keep domain logic independent of infrastructure details and isolate external libraries, browser APIs and remote services behind appropriate adapters.
- Before dependency or framework upgrades, check release notes, breaking changes, supported versions, API changes and the impact on direct and transitive dependants. Plan compatibility tests for affected behavior; do not upgrade blindly.
- Add or preserve tests at module boundaries and for important end-to-end workflows so that future changes reveal regressions close to their source.
- Record material architectural decisions, constraints and migration implications in the appropriate documentation. Keep documentation aligned with the actual code, not aspirations.
- The agent must proactively propose worthwhile structural or preventive improvements when evidence from the current code supports them. Separate recommendations from the requested implementation scope; do not silently perform broad refactors or add abstractions without approval.
- Do not optimize for hypothetical future requirements at the expense of current clarity. Choose the simplest design that safely supports approved product direction and known extension points.

- Before implementing a capability that may already exist in the separate MD-Editor project, inspect its current source, tests and documented behavior. Reuse or adapt proven implementations and architectural patterns where they fit GitNotes; do not reinvent an equivalent feature merely because this is a separate repository. Treat MD-Editor as a reference implementation, not as permission to copy blindly: verify current behavior, dependencies, compatibility, security, licensing and fit with GitNotes' domain boundaries. Keep MD-Editor itself untouched.
- Apply the same reuse-first rule to standard UI primitives and workflows: dialogs, confirmation dialogs, prompts, alerts, menus, tooltips, dropdowns and similar common components. Check what MD-Editor already uses and what suitable components are already installed in GitNotes. Prefer reusing or importing a mature, maintained, accessible component/library over writing a basic replacement from scratch.
- Do not add a new UI dependency automatically. If no suitable existing component is available, assess a well-maintained library for compatibility, accessibility, bundle impact, licensing and API stability; explain the choice before adding it when the dependency meaningfully expands project scope.
- Build a custom component only when the required behavior or product design is genuinely specific and cannot be expressed cleanly by an existing implementation. Keep product-specific logic separate from reusable UI primitives.

## 5. Testing and verification

- Unit tests cover pure functions, path rules, domain state transitions, parsers and error cases.
- Integration tests cover IndexedDB migrations, transactional file operations, document-source behavior and React/storage boundaries where practical.
- Playwright covers user-visible workflows, IndexedDB persistence, editor state, keyboard behavior, navigation, responsive layout and browser rendering.
- For visual issues, DOM assertions alone are insufficient. Use screenshots or pixel-level/visual inspection for the affected state, and retain CI artifacts.
- A browser test must wait for the app's actual ready state before interacting with the editor. Do not hide startup failures by weakening selectors or skipping assertions.
- Add a regression test for every fixed defect. The test should fail before the fix for the intended reason.
- Run npm test, npm run test:e2e and npm run build when the environment supports them. CI has five required jobs: Unit tests, Production build, full Chromium E2E, Firefox smoke and WebKit smoke. Cloudflare Pages deployment is an additional check when triggered.
- A workflow is fully verified only when all required jobs conclude success for the latest commit. Passing unit tests/build does not imply browser tests passed.
- If local browser execution is unavailable, state that explicitly and rely on CI; inspect failed logs, screenshots and traces rather than guessing.
- Do not report a test as passing based on a queued, started, cancelled or earlier-commit run.

## 6. Documentation and commits

- Update docs/PROJECT_DOCS.md whenever implementation, architecture, test setup, migrations or roadmap status changes.
- Update docs/ARCHITECTURE.md for material architecture changes and docs/MIGRATION.md for compatibility/schema migration changes.
- Clearly separate implemented, partially implemented and planned capabilities. Never describe a plan as a working feature.
- Keep this file stable; change it only when project-wide working rules or approved product decisions change.
- Use concise Conventional Commit messages, e.g. fix(editor): preserve per-tab selection.
- Before pushing, inspect the diff and ensure no generated artifacts, secrets, unrelated formatting or accidental lockfile changes are included.
- After pushing, report commit SHA, changed files, test/build status and remaining limitations accurately.

## 7. Security and data safety

- Treat note content, imported documents, filenames, URLs and repository metadata as untrusted input.
- Validate and normalize paths; prevent traversal, duplicate paths and moving a folder into itself/its descendants.
- Do not expose OAuth client secrets or access tokens in client bundles, logs, URLs, screenshots or committed files.
- Keep authorization scopes minimal and remote operations bound to the exact repository and branch.
- Do not force-push or overwrite a changed remote branch. Detect stale base SHAs and surface conflicts.
- Avoid irreversible local data changes without an explicit user action and a tested migration path.

## 8. Controlled task execution protocol

Apply this protocol to every implementation task. The goal is to make changes predictable, reviewable and reversible without preventing the agent from identifying defects in the task specification.

### 8.1 Preflight analysis

Before editing:

1. Read this file and `docs/PROJECT_DOCS.md` completely, then inspect the relevant implementation, tests, and recent history.
2. Confirm the current branch and HEAD. Do not base changes on stale summaries or an earlier checkout.
3. Classify the task as small, medium, complex or architectural. Identify high-risk areas, cross-module dependencies and likely regression surfaces.
4. Prepare an explicit scope:
   - files to modify and the intended change in each;
   - files and behavior that must remain untouched;
   - expected structural impact and relevant existing behavior to preserve.
5. Trace the affected behavior through its callers, data flow and tests. Identify edge cases and failure modes before choosing an implementation.
6. Define verification before coding: tests to add or update, existing tests to run, browser scenarios, build checks and any manual visual inspection required.

Do not start implementation while a material product or architecture decision remains ambiguous. Ask one focused question when the missing decision cannot be resolved from approved project requirements.

### 8.2 Change boundaries

- Preserve the existing file structure and unrelated code.
- Make the smallest coherent change that solves the requested problem.
- Do not rewrite whole files when a localized edit is sufficient.
- Do not reformat untouched code, reorder unrelated imports, remove comments, rename public symbols, add dependencies or perform neighboring refactors unless explicitly required and approved.
- Do not create files outside the agreed scope. If investigation proves an additional file is necessary, explain why and obtain approval before expanding scope.
- For high-risk files or broad changes, split implementation into reviewable atomic steps. These steps do not require separate commits.
- Inspect the diff after each meaningful step. Stop if unexpected deletions, unrelated changes or a substantial unexplained reduction in file content appears.

### 8.3 Specification deviation protocol

The agent is expected to identify mistakes in requirements and assumptions, not blindly implement known defects.

If the actual code, existing behavior or repository contract conflicts with the task description:

1. Stop before applying the conflicting change.
2. State what the task says and what the repository actually contains.
3. Explain the impact and why a deviation may be necessary.
4. Propose the smallest correction.
5. Wait for user approval before changing the agreed scope or product behavior.

Correcting an obvious locator typo is not permission to redesign adjacent code. Never silently reinterpret requirements, change expected behavior or weaken a test to make implementation pass.

### 8.4 Verification discipline

- Tests are part of the implementation, not optional cleanup. Add a regression test for each fixed defect when practical.
- A regression test must exercise the actual defect and should fail against the pre-fix behavior for the intended reason.
- Never change an assertion merely because the implementation disagrees. First establish the expected behavior from approved requirements, existing contracts and independent evidence. If the test is wrong, explain why and correct only that test.
- Do not remove, skip, loosen or make tests flaky to obtain a green result.
- Run the narrowest relevant tests during development, then the complete required suite: `npm test`, `npm run test:e2e` and `npm run build`, when the environment supports them.
- Check adjacent workflows and regression surfaces, not only the exact line changed.
- For UI changes, inspect the actual browser state. For visual defects, use screenshots or pixel-level comparison where possible; a passing DOM assertion alone does not prove visual correctness.
- If local execution is unavailable, state that explicitly. Use CI evidence and inspect failure logs, screenshots and traces. Never claim a check passed unless its result was observed.
- A CI result counts only when every required job has completed successfully for the exact latest commit being reported.

### 8.5 Diff review and commit policy

Before committing:

- Review the complete diff, not just the intended hunk.
- Confirm only scoped files changed and no generated files, secrets, unrelated formatting or accidental dependency changes are included.
- Confirm documentation accurately describes the resulting implementation and test status.
- Confirm all required local checks passed, or clearly record which checks could not be run.
- Prepare one logical commit for the completed task. Do not create intermediate commits and then a chain of avoidable corrective commits.
- If verification fails, diagnose the first failure and its root cause before editing again. Do not make speculative patches or repeatedly change assertions.
- After pushing, verify the branch head and all required CI jobs for that exact commit before reporting completion.

### 8.6 Failure and rollback

If a step fails or produces an unexpected result:

1. Stop further edits.
2. Record the failing step, exact error, affected files and expected versus actual behavior.
3. Determine whether the cause is the implementation, the test, the environment or an incorrect assumption.
4. Preserve the last known-good state. Revert only the task's changes when rollback is needed.
5. Report the diagnosis and proposed next action before attempting a materially different fix.

Do not conceal partial completion. Report what changed, what was verified, what failed or remains unverified, the commit SHA (if committed), and the specific rollback point.

### 8.7 Mandatory regression investigation

A failed test's error message is a symptom, not a root-cause analysis. Do not edit code or tests after merely identifying which assertion failed.

For every suspected regression, complete and record the following investigation before proposing a fix:

1. **Establish the regression window.** Identify the latest known-good commit and the first known-bad commit for the same test/scenario. Verify that the test passed on the good commit and fails on the bad commit; do not infer this only from timestamps or unrelated CI runs.
2. **Compare the actual changes.** Inspect the commit range and per-commit diffs, including moved code, deleted branches, changed callbacks, error handling, state ownership, dependencies and test changes. Identify the smallest change set that could explain the behavior.
3. **Reconstruct the behavior.** Trace the full path from user action/test setup through callers, state, services and UI/error rendering. Compare the good and bad implementations line by line where behavior changed. Follow both success and failure paths, including asynchronous ordering and stale-operation guards when relevant.
4. **Check the test contract independently.** Read the test before and after the regression window. Establish the intended behavior from existing product requirements, earlier working implementation, related tests and user-visible contracts. A test passing in isolation is not proof that the product behavior is preserved.
5. **Use evidence to discriminate causes.** Reproduce or isolate the scenario when possible. Inspect complete CI logs, Playwright trace, screenshot, browser console/network activity and relevant persisted state. Distinguish implementation regression from test defect, environment issue, race/flakiness or changed fixture. Do not guess when evidence is available.
6. **State a causal explanation.** Name the specific code change and explain the mechanism by which it produces the observed failure. Connect the regression to the known-good behavior and the failing assertion. If the evidence does not isolate one cause, say what remains unproven and continue investigating.
7. **Only then define the fix.** Describe the smallest behavior-preserving correction and the regression test that will prove it. Do not weaken, skip or rewrite an assertion to match a regression. If a test itself is demonstrably wrong, show the independent evidence before changing it.
8. **Verify the fix against the regression window.** Run the focused test and adjacent scenarios, then the complete required CI suite. Confirm the original failing behavior is restored and no neighboring behavior regressed.

For non-trivial regressions, send the user the concise investigation result (known-good commit, first known-bad commit, changed code, causal mechanism and evidence) before making the fix. Do not create a sequence of speculative corrective commits. A green unit-test job does not close a regression while its browser-level contract remains broken.

## 9. Fast regression triage and diagnostic preservation

Use this sequence to shorten investigation time without skipping root-cause analysis:

1. Fetch the failing workflow's jobs and logs together; identify the first failing step and exact test/scenario before reading unrelated output.
2. For browser failures, inspect the assertion plus its trace, screenshot, console and network evidence. For build/type failures, use the first compiler error rather than downstream noise.
3. Establish the latest green and first red commits for that same scenario, then inspect only the relevant changed paths first. Expand the comparison if the causal path crosses module boundaries.
4. Re-run the narrowest deterministic reproducer locally or in CI where possible. After a confirmed fix, run adjacent tests and the complete required workflow.
5. Keep an evidence note containing the regression window, causal code path, observed symptom and proof that the fix restores the intended contract. Do not repeat already completed investigation unless new evidence contradicts it.

**Diagnostics are part of the behavior contract.** When extracting or reusing a workflow, preserve its structured progress stages, contextual details and failure information unless a deliberate replacement is specified. Treat diagnostic output as user-visible functionality when tests or support workflows depend on it. Add tests for both successful stage progression and failure rendering; do not replace detailed diagnostics with a generic error string.


## 9. Mandatory external-write identity guard

Before every GitHub connector/API write:

1. Verify the exact repository name servitantgit/GitNote, branch main, and live full HEAD SHA from GitHub in the current operation. Do not trust a remembered SHA or a prior conversation summary.
2. Re-read the target file and its current blob SHA when updating an existing file.
3. Create the change against the observed parent and advance main with compare-and-swap using that exact expected SHA. Never force-push. If the lease fails, re-fetch and review the new commit before deciding whether to rebuild the change.
4. Keep MD-Editor untouched. A local preflight script cannot guard connector/API writes; this explicit remote check remains mandatory.

For local work, run pwsh -File scripts/repo-preflight.ps1 from the repository root before editing/committing. It checks origin, branch, worktree cleanliness and local-vs-remote HEAD.

## 10. Compact task handoff

Keep docs/CURRENT-TASK.md current. It must state the exact repo/branch, last observed HEAD and timestamp, one active task (or explicitly no approved implementation task), completed work, exact CI run/SHA, remaining verification and the next concrete action. Do not invent a next product stage when the active plan is complete. Refresh the live SHA before any write; this note is a handoff, not authority to write to a stale head.

## 11. Root-cause gate

For regressions, apply the full protocol in section 8.7 before editing. The minimum evidence record is: known-good SHA, first-bad SHA, first failing test/log, causal code path, confirmed mechanism (or explicitly unresolved hypothesis), minimal fix, regression coverage, exact final CI SHA/run, and browser/device verification. Never turn a failing test green by weakening it, and do not reopen closed audit findings without new evidence.
