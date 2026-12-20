# Незалежний технічний аудит GitNotes — 2026-12-20

**Repository:** `servitantgit/GitNote`  
**Branch:** `main`  
**Audited SHA:** `2bd8bf8839deaa6c730222eaf5a34d1da36a80a5`  
**CI:** run `50670468225` (#1150), усі п'ять jobs успішні; Cloudflare Pages deployment успішний.

## 1. Висновок

Загальна мета надійності не зводиться до зменшення `App.tsx`. Значна частина correctness/security робіт уже виконана: autosave generation guard, account/session fence, HTML safe mode, per-document viewer error boundaries, cross-tab GitHub mutation coordination, remote-only Working Tree і workspace search isolation.

Погоджений targeted App workflow extraction завершений на main. Але це не означає, що вся application orchestration винесена з App або що всі ризики усунені. Поточний App залишається composition/orchestration hotspot, а кілька follow-up ризиків потребують окремої перевірки.

Під час цього статичного аудиту нового підтвердженого runtime-дефекту не встановлено. Тому runtime-код і погоджена продуктова поведінка не змінювалися. Виявлені документальні суперечності виправлені в цьому коміті.

## 2. Межі та метод

Перевірено поточний main, активний план, рішення користувача, відомі дефекти, старий незалежний аудит, targeted App extraction plan, App/controller composition, workspace persistence, viewer lifecycle, scroll tests, GitHub mutation lock і поточні OAuth handlers.

Це статичний аудит коду й документації з перевіркою CI на exact SHA. Він не є профілюванням production memory/CPU/network і не замінює ручну браузерну перевірку.

## 3. Стан погоджених робіт

### 3.1 Надійність і correctness

| Напрям | Статус на audited main |
|---|---|
| A-01 autosave dirty-generation race | Закрито: `useDocumentSave.ts` перевіряє generation після in-flight flush; є deferred-promise тести для body/title edits та error paths. |
| A-02 account/session isolation | Закрито за затвердженою моделлю одного активного GitHub account на browser origin, із identity gate, active-account claim, session-generation fence та logout cleanup. Multi-account одночасно не підтримується. |
| A-03 HTML preview safe mode | Закрито: safe-mode sandbox не надає `allow-forms`; active content вимагає явного opt-in; opaque-origin boundary збережено. |
| A-04 document viewer failure isolation | Закрито: окремий Error Boundary для кожної binary document panel; async/iframe failures мають окремі callbacks. |
| A-05 GitHub mutation coordination | Закрито: repository/branch commit lock плюс origin-wide request pacing; fallback використовує atomic IndexedDB lease; двовкладкові тести покривають Web Locks і fallback. |
| A-06 reproducible browser test harness | Закрито: pinned Playwright, `npm ci`, Chromium E2E, Firefox/WebKit smoke, failure artifacts. |
| A-07 remote-only Working Tree | Закрито: branch-scoped path operations, tombstones, sparse commit, manifest reconciliation, explicit Markdown link rewrite з progress/failure handling. |
| A-08 local workspace product ambiguity | Superseded: local і GitHub workspaces залишаються рівноправними незалежними режимами; Stage 5 parity/isolation завершено. |

### 3.2 Погоджений App workflow extraction

План `docs/APP-WORKFLOW-EXTRACTION-PLAN.md` охоплював лише три use cases: binary open, VFS/internal-link open і note deletion, плюс tests/docs. Усі вони інтегровані на main:

- `document-open-workflow-controller.ts` володіє binary open, file-node open і workspace internal links.
- `note-document-operations-controller.ts` володіє deletion lifecycle активної Markdown note.
- `useApplicationController` компонує ці контролери з наявними application services.
- Старий branch App.tsx не переносився цілком; зміни адаптовано до актуальної архітектури.

Це не blanket refactor і не критерій `App.tsx < 500 lines`.

## 4. Поточні структурні hotspots

Розміри виміряні з файлів audited SHA; vendor office-engine не включений до власних GitNotes модулів:

| Файл | Розмір |
|---|---:|
| `src/app/App.tsx` | 1,367 рядків, 69 KB |
| `src/infrastructure/storage/local-workspace-file-system.ts` | 872 рядки |
| `src/modules/editor/EditorWorkspace.tsx` | 677 рядків |
| `src/infrastructure/github/github-client.ts` | 551 рядок |
| `src/infrastructure/storage/database.ts` | 418 рядків |
| `src/app/AppWorkspace.tsx` | 272 рядки |
| `src/app/hooks/useApplicationController.ts` | 149 рядків |

### App.tsx

Уже винесені startup/repository/logout, remote refresh/sync, tree operations, binary document operations, GitHub commit, document open і note deletion controllers. Проте App ще містить composition wiring разом із деякими use-case callbacks: create/update note, flush autosave, discard/close tab, attachment/image resolution, dialog promise lifecycle і startup dependency adapters.

Це maintainability ризик, а не доведений runtime bug. Подальше винесення має групувати цілісні workflows з явними typed dependencies. Не переносити React/editor state у controllers і не робити mechanical split за кількістю рядків.

### Інші великі модулі

- `local-workspace-file-system.ts` поєднує VFS CRUD із remote manifest/materialization/refresh helpers. Це кандидат на окремий dependency-boundary review, але не доказ помилки.
- `EditorWorkspace.tsx` є великим editor presentation/interaction module; будь-який split має зберегти per-tab EditorState і єдиний scroll coordinator.
- `github-client.ts` містить transport, request throttling і mutation coordination. Зараз це infrastructure boundary; не розділяти без перевірки lock semantics.
- `database.ts` містить schema/migrations та Dexie stores; schema changes мають залишатися additive й migration-tested.

## 5. Відкриті ризики

### A-09 — scroll/reflow browser coverage

**Статус:** coverage часткова, підтвердженого дефекту немає.

Є coordinator/unit tests, Source/Live synchronization E2E, Preview image-load/ResizeObserver coverage та перевірки навігації. Не знайдено одного браузерного сценарію, який разом перевіряє width reflow, довгі wrapped paragraphs, завантаження зображення, semantic-anchor visibility і Source → Live → Source. Додати E2E на semantic anchor/line visibility; не прив'язувати тест до дробового `scrollTop`.

### A-10 — persisted workspace snapshot між browser tabs

**Статус:** підтверджений implementation risk; race не відтворено.

`useWorkspaceSession` має per-tab in-memory Zustand store, але `workspaceStore.save()` записує повний snapshot в один Dexie row `id: 'default'`. Видимий cross-tab merge/version guard для цього snapshot відсутній. Два browser tabs можуть перезаписати зміни один одного за принципом last-write-wins.

Перш ніж змінювати код, потрібно визначити продуктову семантику: persisted workspace snapshot є спільним між browser tabs чи tab-specific. Потім додати детермінований двовкладковий reproducer і вибрати merge/versioning або tab-scoped persistence. Не додавати speculative lock без рішення.

### A-11 — App orchestration і hidden viewers

**Статус:** maintainability/performance observation, не підтверджений дефект.

`AppWorkspace` монтує viewer для кожної binary tab, а неактивні panels приховує через `display: none`. Error Boundaries ізолюють render failures, але не усувають споживання пам'яті/CPU змонтованими Office/PDF/HTML viewers. Потрібен profiling baseline на кількох великих документах перед зміною lifecycle; зберегти per-tab viewer/editor state.

### A-12 — OAuth security hardening

**Статус:** security review follow-up, не доведена вразливість.

Поточні handlers підтверджують: scope `repo`; random CSRF state у Secure/HttpOnly/SameSite=Lax cookie; server-side code exchange; token повертається через URL fragment і клієнт зберігає його в tab-scoped sessionStorage. PKCE challenge/verifier та OAuth grant revocation не реалізовані в перевірених handlers.

Потрібен окремий аналіз актуальних можливостей GitHub OAuth, least-privilege permissions, PKCE compatibility, token exposure і logout-vs-revoke UX. Не змінювати flow до окремого security design і тестів.

### Remote-first залишки поза A-07

Документація досі позначає raw HTML relative/root asset resolution та lazy restoration відкритих remote tabs як неповні. Explicit safe refresh також може завантажувати повний blob snapshot. Це окремі remote-first/performance задачі; вони не скасовують завершення remote-only Working Tree A-07.

## 6. Документаційні дефекти, виправлені цим аудитом

- `ARCHITECTURE.md` суперечив затвердженому рішенню, називаючи local workspace legacy mode. Тепер зафіксовано дві рівноправні моделі.
- `ARCHITECTURE.md` і `PROJECT_DOCS.md` помилково стверджували, що remote-only rename/move/delete вимкнені. Статус оновлено на completed manifest overlay/sparse commit.
- `Remote-first-workspace.md` мав застарілий верхній і підсумковий статус; його позначено як історичну діагностику з актуальним статусом на 2026-12-20.
- `GITHUB-SYNC-RESEARCH.md` досі вказував A-01/A-05 як актуальні знахідки та A-07 як наступний етап. Виправлено статуси, залишивши окремі sync research steps 3–6 pending.
- `PROJECT-MEMORY.md`, `CURRENT-TASK.md` і `KNOWN-ISSUES.md` синхронізовано з актуальним main/CI та ризиками A-09–A-12.
- Погоджений targeted extraction plan збережено в main як `APP-WORKFLOW-EXTRACTION-PLAN.md`.

## 7. Рекомендований порядок подальших робіт

1. A-09: додати deterministic semantic-anchor reflow E2E без зміни runtime, якщо тест може бути стабільним.
2. A-10: узгодити shared-vs-tab-specific snapshot semantics; після цього відтворити multi-tab race і лише тоді реалізувати захист.
3. A-12: окремий OAuth security review і decision record перед будь-якою зміною auth.
4. A-11: профілювання hidden viewers; лише після вимірювання вирішувати про lazy activation/unmount.
5. Після цього, за потреби, скласти окремий вузький план подальшої декомпозиції App та інших hotspots.

## 8. Межі аудиту

- Це статичний огляд source/docs на SHA `2bd8bf8`; production memory/CPU/network profiling не виконувався.
- Не проводилася ручна перевірка UI у реальному браузері.
- Повний CI для audited SHA пройшов: run `50670468225`, усі п'ять jobs success; Cloudflare Pages deployed successfully.
- Нових runtime змін у межах аудиту не внесено, оскільки жоден новий дефект не був доведений відтворенням.
