# Zustand and Application Shell: audit and implementation plan

**Status:** Stage 0, Stage 1, Stage 2, Stage 3 and Stage 4 complete. Stage 4 verification evidence: [docs/ZUSTAND-AND-APP-SHELL-STAGE4.md](ZUSTAND-AND-APP-SHELL-STAGE4.md).
**Baseline branch:** `main`
**Baseline commit:** `e22b697eebb7fab850ba41c4de54f6c06ed25868`
**Baseline CI:** GitHub Actions run #710 completed successfully for this commit.

**Latest verified Stage 1 commit:** `689f4a405b4225f643d40aaf46ab32be6c0cea59` — GitHub Actions CI run #738 completed successfully (Unit tests, Chromium browser tests, Production build).

## 1. Audit findings

### 1.1 Workspace state and Zustand

- Zustand 5 is installed, but the only application store is the private `useWorkspaceSessionStore` in `src/app/hooks/useWorkspaceSession.ts`.
- That store contains only `WorkspaceSnapshot | null` and a setter. Repository and tab selection are derived from this snapshot.
- `WorkspaceManager` remains a long-lived mutable object in `managerRef`. Its methods mutate internal Maps/arrays; the Zustand snapshot is refreshed separately through `persistWorkspace(manager)` or a direct `setWorkspace`.
- `App.tsx` still calls `registerRepository`, `removeRepository`, `openTab`, `updateTab`, `closeTab` and `activateRepository` directly. The search for `useWorkspaceSessionStore` finds no other production consumer.
- The result is not one state owner: the manager is the command-time mutable state, Zustand is a published snapshot for React, and IndexedDB is the persisted snapshot. Correctness depends on every mutation being followed by the right publication/persistence call.
- Existing tests cover snapshot-derived selectors, direct snapshot replacement and one manager-to-store persistence path. They do not comprehensively test all workspace commands through the store or prove that UI state cannot become stale after a manager mutation.

### 1.2 Other state in App

The remaining state is not all a Zustand problem:

- **Document collections:** notes, file-tree nodes and binary document records are React state owned by the application controller. They are read and updated by workflows in `App.tsx`; there is no evidence yet that they need to become global store state.
- **Async workflows:** save, Working Tree and remote-open lifecycle state already have dedicated hooks. Keep their operation sequencing, cancellation and diagnostics in those owners unless the audit of a concrete cross-component requirement proves otherwise.
- **Editor runtime:** CodeMirror `EditorState`, scroll positions, DOM references, pending operation guards and dialog promise resolvers are imperative/runtime state. They should remain refs or editor-owned state, not be serialized into Zustand.
- **Ephemeral UI:** open menus, dialogs, sidebar visibility/width, active sidebar view, search visibility and selected folder are local presentation state. Keep them local unless multiple independently mounted components need a shared subscription.
- **Workflow status:** domain transition functions already exist in `src/core/domain/workflow-status.ts`. Do not create a second status model during the store migration.

### 1.3 Application Shell

- There is no separate `AppShell`/ `ApplicationShell` component.
- `App.tsx` is 2,019 lines. Its JSX composition starts around line 1,775 and includes the top bar, account menu, sidebar, workspace/editor surface and dialogs.
- The same component also owns application workflows: startup/hydration, logout, document CRUD, imports, remote refresh/conflict resolution, GitHub repository connection, save/commit coordination and tab lifecycle.
- Therefore extracting only the JSX into another file would move markup without creating a useful architectural boundary. The presentation shell must receive explicit view models and callbacks; application workflows must remain outside it.

### 1.4 Constraints

- Preserve the four completed hooks: `useWorkspaceSession`, `useDocumentSave`, `useWorkingTree` and `useRemoteOpen`.
- Preserve the remote-first/lazy-fetch contract, branch-scoped workspace identity, logout data-isolation contract, MD-Editor-compatible tab behavior and all existing GitHub concurrency/conflict protections.
- Do not put CodeMirror state, Blobs, DOM objects, timers, promises or transient dialog state in Zustand.
- Do not migrate all application state to Zustand merely to make the store larger.
- Keep `WorkspaceManager` domain invariants and tests until a behavior-preserving replacement is proven. Do not delete it as a preliminary cleanup.

## 2. Target ownership model

### 2.1 Workspace snapshot

Zustand becomes the single in-memory owner of the serializable workspace snapshot:

- registered repositories and branch metadata;
- ordered open tabs;
- active repository and active tab.

IndexedDB remains persistence/hydration, not a second live state owner. React components subscribe to the Zustand snapshot and its selectors.

Keep `WorkspaceManager` as the domain transition/invariant layer initially, but remove the long-lived mutable manager as a parallel state store. Each workspace command should operate on the current store snapshot, apply the existing `WorkspaceManager` rules to that snapshot, and publish the resulting snapshot atomically through store actions. This retains tested domain behavior while making Zustand the state owner. A later removal of the class is out of scope unless the command API proves it redundant and a separate plan is approved.

Store actions must cover the existing domain commands (register/remove repository, activate repository, open/update/close/select tab, replace/hydrate snapshot) and one explicit persistence boundary. Async persistence errors must remain observable by the application; do not hide rejected writes.

### 2.2 State that stays outside Zustand

- Notes and binary records remain in their current document/storage ownership until a separate data-flow audit demonstrates a need for a shared document store.
- File-tree nodes remain with the workspace VFS/application feature owner.
- Save, Working Tree and remote-open async state remain in their dedicated hooks.
- CodeMirror EditorState, scroll positions, DOM refs, sequence guards and promise resolvers remain imperative.
- Dialog/menu/search/sidebar presentation state remains local to the relevant UI owner.
- Preferences remain in the existing settings persistence flow unless a concrete cross-component consistency defect is found.

### 2.3 Shell boundary

Create a presentation-only `AppShell` boundary. It owns layout composition and presentation of the top bar, sidebar, workspace surface and overlay/dialog slots. It receives grouped, typed view models and callbacks; it does not call GitHub, IndexedDB, WorkspaceManager or document services and does not implement business workflows.

The application controller owns startup, use-case orchestration and feature callbacks. Feature-specific components keep their own presentation and local interaction state. Avoid a giant flat prop list: use cohesive prop groups (header, navigation/sidebar, workspace content, overlays) and render slots where that makes the boundary smaller and clearer.

The shell extraction must not change user-visible layout, responsive behavior, accessibility, keyboard/pointer interactions or existing UI tests.

## 3. Ordered implementation stages

### Stage 0 — Baseline and contract tests

1. Confirm `main` head and required CI are green before implementation.
2. Add/adjust tests around the current workspace command contract before changing ownership. Cover repository registration/removal, branch context, global tabs across repositories, active selection, invalid IDs, duplicate tab identity and snapshot hydration.
3. Record current shell behavior in existing browser tests: desktop/mobile layout, sidebar resize/collapse, active repository picker, tab switching, dialogs and logout gating.
4. No production behavior changes in this stage.

**Exit gate:** focused tests pass and baseline browser coverage is identified.

### Stage 1 — Make Zustand the workspace state owner

1. Extend `useWorkspaceSessionStore` with typed workspace command actions and selectors.
2. Implement commands by applying the existing `WorkspaceManager` invariants to the latest store snapshot and publishing one new snapshot atomically.
3. Centralize snapshot persistence and error propagation; hydration must replace the store snapshot without creating a second mutable manager.
4. Replace `managerRef` access in `App.tsx` with the session command/query API. Remove manual mutation-then-publish sequences only after each call site has been migrated and tested.
5. Keep existing workspace snapshot shape and IndexedDB schema unchanged. No data migration is expected.
6. Add tests for every store action, persistence failure, hydration, and concurrent/re-entrant command ordering where relevant.

**Exit gate:** no long-lived mutable `WorkspaceManager` in the React application; all repository/tab state changes go through Zustand actions; full unit, browser and build CI is green.

**Completion evidence (2026-12-15):** `useWorkspaceSessionStore` now owns the serializable snapshot and typed repository/tab actions. Each action creates a fresh `WorkspaceManager` from the current Zustand snapshot, applies the existing domain invariant, and publishes the resulting snapshot atomically; no mutable manager instance is retained. `App.tsx` uses the session command/query API rather than direct manager calls. IndexedDB persistence reads the current store snapshot and exposes failures through the existing callback boundary. The hook tests cover the command set, hydration/normalization, cross-repository selection and persistence failure. CI run #738 for `689f4a4` passed all required jobs.

### Stage 2 — Extract application workflow controller from presentation

1. Identify the application-level callbacks/state needed by the rendered UI and group them into stable feature view models.
2. Move startup/session orchestration and use-case callbacks out of the rendering component into a focused application controller hook/module. Keep feature hooks as the owners of their existing lifecycles.
3. Preserve async cancellation, stale-response guards, diagnostic messages, logout checks and error handling.
4. Keep document collections in their existing owner unless the extraction exposes a specific ownership defect; do not expand scope into a document-store rewrite.

**Exit gate:** the controller can be tested independently at its service boundaries, and all existing workflows remain covered.

**Completion evidence (2026-12-15):** Application use-case orchestration is composed by `useApplicationController`; startup hydration and repository selection/connection, logout and unsaved-data gating, remote document refresh, remote workspace inspection/refresh/conflict resolution, workspace tree operations, binary document create/import/save/delete, and GitHub single-document/Working Tree commits are implemented in focused controller modules with dependency-injected service boundaries and dedicated unit tests. The existing feature hooks remain the owners of save, Working Tree and remote-open lifecycles. `App.tsx` now wires those controllers to React state and retains presentation interaction adapters, editor/runtime state and document collections; those were intentionally not migrated into Zustand or rewritten as a document store. Existing browser workflows remain in the CI suite. The latest verified commit `29687321f169779456babb4ca938f4ded5c5213e` passed CI run #825 (Unit tests, Chromium browser tests, Production build). No UX changes were introduced by the controller extraction.

### Stage 3 — Extract presentation-only AppShell

**Baseline inspection (2026-12-15):** `main` was verified at `28dad3b7f90d12cf8b7b98412c409c93f2e1b87b` with all three required CI jobs successful (run #828). `src/app/App.tsx` contains the top-level header, notice, sidebar, document workspace and overlay composition; the existing `e2e/workspace-layout.spec.ts` covers desktop layout, sidebar collapse/resize/persistence, mobile navigation, compact density and empty workspace. Existing GitHub/logout E2E specs cover repository selection and logout gating. The extraction boundary is limited to typed presentation regions and density; event handlers, state, service calls and workflows remain in `App.tsx` and the existing controllers. CSS ownership and markup within each region are preserved.

**Implementation log:** Introduce `src/app/AppShell.tsx` as a presentation-only layout composer with typed `appearance` and `regions` groups. `App.tsx` supplies header, notice, sidebar, workspace and overlay slots. Focused component tests cover slot composition/order and density. The first implementation CI run #832 exposed two independently evidenced extraction/test issues: TypeScript parse errors at the notice slot because JSX child braces were retained outside a JSX parent, and two unit-test failures because the Vitest setup does not register jest-dom matchers. The remaining 352 unit tests passed. The notice slot now uses a normal conditional expression and the tests use native DOM/classList assertions. That initial exit gate was subsequently satisfied after the complete presentation-region extraction and verification recorded below.


1. Move top-level layout composition into `src/app/AppShell.tsx` (or an equally clear app-shell module).
2. Pass cohesive typed view models/callback groups and slots; keep all service calls and business decisions in the controller.
3. Keep shell-specific presentation state local where appropriate. Do not move ephemeral UI state into Zustand without a cross-component need.
4. Preserve CSS ownership and avoid unrelated visual changes.

**Exit gate:** shell renders from supplied props only; no GitHub/storage/domain service imports; existing desktop/mobile and interaction tests pass.

**Completion evidence (2026-12-15):** The presentation regions are now separated into `AppHeader`, `AppSidebar`, `AppWorkspace` and `AppOverlays`, each receiving cohesive typed prop groups. `AppShell` composes the header, notice, sidebar, workspace and overlay slots and applies density from its appearance props; it has no GitHub, storage, WorkspaceManager or document-service imports and performs no application workflows. `App.tsx` remains the application composition/controller adapter: it owns state and passes view models and callbacks into the presentation components. Editor/runtime state and async workflows remain with their existing owners. No CSS or product behavior redesign was part of this extraction. Existing desktop/mobile layout, sidebar interaction, repository, document and logout browser coverage passed alongside unit tests and production build in GitHub Actions run #858 for commit `600c66983c44b49fde58c527a167ea0417f4054e`. The focused `AppShell.test.tsx` verifies region composition/order and density behavior. Stage 3 exit gate is satisfied.

### Stage 4 — Architecture verification and documentation

1. Search for direct workspace mutations outside the Zustand command boundary.
2. Search for duplicate workspace snapshot ownership and stale manager references.
3. Review module dependency direction and shell imports.
4. Update `docs/ARCHITECTURE.md` and `docs/PROJECT_DOCS.md` to describe the implemented state ownership and shell boundary, not the plan.
5. Run the complete required CI suite on the exact final commit.

**Exit gate:** green required CI and documentation matches the code.

**Completion evidence (2026-12-15):** The final architecture audit confirmed that Zustand is the single live owner of the serializable workspace snapshot, typed actions apply the existing `WorkspaceManager` invariants to the latest snapshot atomically, and no long-lived manager remains in the React application. All production workspace snapshot writes now pass through `useWorkspaceSession.persistCurrentWorkspace`; startup normalization no longer creates a second direct IndexedDB write path, and the unused generic `setWorkspace` bypass was removed. Startup hydration reads persisted data and replaces the snapshot through the session API. The presentation shell and its typed regions remain free of GitHub/storage/domain workflows. Detailed findings and exact file scope are recorded in [docs/ZUSTAND-AND-APP-SHELL-STAGE4.md](ZUSTAND-AND-APP-SHELL-STAGE4.md). CI run #865 for commit `680ef25467d39554e14f6d3ac18807c5a3219e2d` completed successfully: Production build, Unit tests and Chromium browser tests all passed. Stage 4 exit gate is satisfied; Stages 0–4 are complete. No release was triggered.

## 4. Regression risks and safeguards

| Risk | Safeguard |
|---|---|
| A workspace command updates the manager but not the UI snapshot | One atomic Zustand command API; tests for every command |
| Persistence races or stale snapshots | Centralized persistence boundary, ordered writes or revision guard, tests for out-of-order completion |
| Tabs/repositories become inconsistent during switching | Preserve WorkspaceManager invariants and test cross-repository tabs/active selection |
| Startup restores a partial or invalid snapshot | Hydration tests for missing repositories, stale tabs and intentionally empty tabs |
| Shell extraction changes responsive behavior or keyboard/pointer interactions | Keep existing Playwright assertions; compare screenshots for affected layouts |
| Error details/progress disappear during extraction | Preserve diagnostics and test both success and failure paths |
| Unplanned global state growth | Keep ephemeral/editor/async state in existing owners unless a concrete shared-state need is demonstrated |

## 5. Explicit non-goals

- No migration of all React state into Zustand.
- No rewrite of GitHub Save/Commit, conflict detection, remote refresh or lazy-loading.
- No IndexedDB schema change or full workspace data migration.
- No change to editor state ownership, document storage, file formats or UI design.
- No mechanical line-count target for `App.tsx`.
- No deletion of `WorkspaceManager` before the new command boundary is verified.
- No weakening or removal of existing tests.

## 6. Working rule

Implement one stage at a time. Before each stage, inspect the current `main` head and CI. After each stage, inspect the full diff and wait for every required CI job to complete successfully for that exact commit before proceeding. If CI fails, follow the root-cause investigation protocol in `docs/AGENT.md`; do not make speculative corrective changes.
