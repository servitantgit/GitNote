# App.tsx — завершення декомпозиції application workflows

**Статус:** завершено; зміни перевірені повним required CI.
**Гілка виконання:** `refactor/finish-app-workflow-extraction`
**Базовий main SHA:** `9cc7ba79ff0313a770da690e8d649687fbad1e7a`
**Базова перевірка:** GitHub Actions run #1031 для цього SHA завершився зі статусом success.
**Обсяг:** лише залишкові application workflows у `src/app/App.tsx`. Це не продовження міграції Zustand і не новий загальний рефакторинг.

## Мета

Залишити в `App.tsx` React composition boundary: виклики hooks, React/editor/runtime state, адаптацію UI callbacks і передачу типізованих props у presentation-компоненти. Перенести залишкові use-case workflows у наявні або вузькі application controllers, не змінюючи поведінку продукту.

## Погоджені кроки

### 1. Відкриття binary-документа

- Перенести orchestration із `openBinaryDocument` до `binary-document-operations-controller` або окремого binary-open controller, якщо це дасть чіткішу межу.
- Зберегти читання запису, перевірку актуального контексту, відкриття/активацію tab, оновлення UI state, workspace persistence та запуск remote refresh.
- Не переносити в controller React hooks, editor runtime або presentation-only state.

### 2. Відкриття файлів і внутрішніх посилань

- Винести orchestration `openFileNode` та `openWorkspaceLink) у чітко названий application workflow controller.
- Зберегти remote lazy-fetch: не завантажувати весь репозиторій або непотрібні blob-и. Обов'язково зберегти детальну діагностику internal-link failures: repository/branch/source/target, remote tree, exact-path match, blob/cache/document stages та GitHub API status/endpoint.
- Зберегти remote/local branching, workspace confirmation, path resolution, manifest/tree lookup, stale-operation guards, diagnostics та наявні помилки.
- Controller отримує залежності через явний typed interface; не імпортує React UI або App-компоненти.

### 3. Видалення активної Markdown-нотатки

- Перенести use-case orchestration `deleteActiveNote` у відповідний document/workspace controller.
- Зберегти підтвердження, очищення note і attachment data за чинними правилами, закриття tab, оновлення tree/workspace та обробку помилок.
- Не змінювати продуктову семантику видалення.

### 4. Перевірка та документація

- Додати unit tests на кожний винесений controller workflow, включно з успішними, скасованими та помилковими шляхами.
- Переконатися, що наявні browser/E2E сценарії відкриття файлів, внутрішніх посилань, binary tabs і видалення не регресували.
- Перевірити повний required CI на точному SHA PR head: unit, Chromium E2E, production build, Firefox smoke, WebKit smoke та deployment check, якщо він запускається для PR.
- Перевірити diff на відсутність UX/поведінкових змін і випадкового розширення scope.
- Після завершення оновити цей документ фактичними controller boundaries, тестами, SHA та CI run.

## Що залишається в App.tsx

- React hooks та їх lifecycle wiring.
- React state, який безпосередньо належить composition/UI boundary.
- CodeMirror/editor runtime, DOM refs, діалоги та presentation state.
- Адаптери callback-ів та передача typed props у `AppShell`, `AppHeader`, `AppSidebar`, `AppWorkspace`, `AppOverlays`.
- Тонкі event adapters, які лише передають параметри в controller.

Не переносити handler механічно лише тому, що він довший за умовні 15 рядків. Критерій — цілісний use case і зрозуміла межа відповідальності.

## Не входить у цей план

- Повторна міграція Zustand, `WorkspaceManager` або workspace snapshot ownership.
- Повторне винесення `AppShell`, `AppHeader`, `AppSidebar`, `AppWorkspace` чи `AppOverlays`: ця presentation-декомпозиція вже має окреме завершене підтвердження в `docs/ZUSTAND-AND-APP-SHELL-STAGE4.md`.
- UI redesign, mobile UX, стилі, навігація та інші незавершені продуктові UI-пункти. Вони залишаються у відповідному розділі `docs/ROADMAP.md) і не видаляються.
- Механічне зменшення кількості рядків `App.tsx`.
- Remote-only Working Tree Stage 7 (A-07), окремі performance/security роботи та інші roadmap етапи.

## Порядок виконання та критерії завершення

1. Перед кожною зміною звіряти актуальний `main` і required CI.
2. Реалізовувати кроки вузькими логічними змінами; не маскувати червоні тести послабленням assertions.
3. Якщо CI падає, спершу встановити root cause за `docs/AGENT.md`, а не робити серію припущених виправлень.
4. Не зливати PR, доки всі required jobs не завершилися успішно на його точному head SHA. Не послаблювати наявний Chromium assertion для internal-link diagnostics.
5. План закривається лише після виконання кроків 1–4, зеленого CI, перевіреного diff та оновлення цього документа.

## Журнал виконання

- План створено на гілці `refactor/finish-app-workflow-extraction` від `main` SHA `9cc7ba79ff0313a770da690e8d649687fbad1e7a`; базовий push CI run #1031 — success.


## Фактичний результат

- Binary open orchestration перенесено до `document-open-workflow-controller.ts`. Наявний `binary-document-operations-controller.ts` і далі володіє створенням, імпортом, збереженням та видаленням binary-документів; React/UI binary viewer state залишається в App composition boundary.
- `openFileNode` та `openWorkspaceLink` перенесено до `document-open-workflow-controller.ts`. Збережено remote lazy materialization, source-tab branch, manifest/tree lookup, logout guards і повний internal-link diagnostic payload.
- `deleteActiveNote` перенесено до `note-document-operations-controller.ts` без зміни попередньої семантики підтвердження, видалення, replacement note, tab/workspace persistence та помилок.
- `App.tsx` скорочено на 207 рядків чистого diff (70 additions / 277 deletions у файлі); залишилися hooks, React/runtime state, адаптери й composition props.
- Додано controller unit tests: binary open, cached/remote file open, internal-link success/miss/logout guard, note delete confirm/cancel/storage error і шлях без workspace path.
- На точному PR head SHA `7388ac30ee1c01707020e815a153cc826a0840db` успішний GitHub Actions run #1034: 443 unit tests, 110 Chromium E2E, Firefox smoke 1/1, WebKit smoke 1/1, production build та Cloudflare Pages deployment check.
- PR: [#10](https://github.com/servitantgit/GitNote/pull/10). Перевірка run: [Actions #1034](https://github.com/servitantgit/GitNote/actions/runs/49828827897).
- UI redesign, mobile UX та інші незавершені продуктові задачі не змінювалися й залишаються в `docs/ROADMAP.md`.

**Критерії плану виконані на PR head SHA.** Злиття PR і перевірка merge commit виконуються окремо.
