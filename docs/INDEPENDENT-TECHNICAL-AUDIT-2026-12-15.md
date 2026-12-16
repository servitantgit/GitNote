# Незалежний технічний аудит GitNote та план усунення ризиків

**Дата аудиту:** 2026-12-15  
**Перевірена гілка:** `main`  
**Перевірений commit:** `cfa2eee5e47fdff46cb812274fc14e549d3a784a`  
**Репозиторій:** `servitantgit/GitNote`  
**Тип перевірки:** незалежний статичний аудит коду, тестів, CI та архітектурної документації.

## 1. Межі та методика

Аудит починався з актуального стану репозиторію, без використання старих висновків як доказів. Перевірено:

- правила роботи репозиторію та продуктові інваріанти: `docs/AGENT.md`, `docs/PROJECT_DOCS.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`;
- план remote-first і Git-синхронізації;
- CI workflow, `package.json`, `package-lock.json`, Playwright config;
- GitHub mutation client, commit pipeline, document save lifecycle, Zustand/Dexie persistence;
- local workspace і remote manifest моделі;
- Office, PDF та HTML viewers;
- scroll coordinator, його unit tests та браузерні сценарії;
- OAuth handlers і session lifecycle.

**Обмеження:** це аудит вихідного коду та наявних доказів у репозиторії. Під час аудиту не виконувалися нові браузерні сесії, реальний OAuth flow, GitHub commit у тестовий репозиторій або ручні перевірки Firefox/WebKit. Кодові race conditions, для яких наведено висновок, потрібно підтвердити окремими детермінованими regression tests перед виправленням.

Поточний HEAD має успішний CI run `#869` (`49602686185`): Unit tests, Browser tests (Chromium) і Production build завершилися зі статусом success. Це підтверджує працездатність наявних перевірок, але не спростовує ризики, для яких тестів поки немає.

## 2. Підсумок

Початкові пункти 3–7 актуальні, але аудит виявив ризики вищого пріоритету:

1. Можливе очищення dirty-стану новішого редагування після завершення старого flush-запису.
2. Відсутня явна прив'язка спільного IndexedDB cache до GitHub account, хоча токен є tab-scoped.
3. HTML preview дозволяє активному документному коду робити зовнішні мережеві запити.
4. Lazy viewers не ізольовані React Error Boundary на рівні документа.
5. Fallback координації GitHub mutations не є міжвкладковим mutex.
6. Remote-only manifest і Working Tree поки не мають повного спільного baseline-контракту.

Це не означає, що всі сценарії вже відтворені в браузері. Нижче окремо вказано, що підтверджено кодом, а що є ризиком, який потребує відтворення.

## 3. Знахідки аудиту

### A-01. Гонка під час flush локального autosave

**Виправлення:** `src/app/hooks/useDocumentSave.ts` використовує per-document `dirtyGenerations`, тому завершення старого flush не очищає dirty marker новішого редагування. Регресійні тести: [useDocumentSave.test.ts](../src/app/hooks/useDocumentSave.test.ts) — `does not clear a newer edit when an older flush finishes`, `does not clear a newer title edit when an older flush finishes`, а також follow-up autosave та error-path перевірки.


**Пріоритет: P1 — ризик втрати користувацьких змін.**  
**Статус: виправлено через `dirtyGenerations`; regression tests проходять у поточному main.**

Докази:

- `src/app/App.tsx`: звичайний autosave у callback перевіряє, що `currentNote.updatedAt === savedNote.updatedAt`, перш ніж очищати dirty flags.
- Там само `flushPendingNoteSaves()` передає в `flushSave()` callback `note => clearDirty(note.id)` без перевірки версії/updatedAt.
- `src/app/hooks/useDocumentSave.ts`: `flushSave()` очікує завершення операцій, а потім викликає `onSaved` для початкового snapshot; перевірки, чи документ змінився під час await, немає.
- `src/infrastructure/storage/local-document-source.ts`: write зберігає переданий snapshot у IndexedDB.

Механізм ризику: flush починає запис версії A; користувач редагує документ до версії B; новий dirty marker додається; після завершення запису A flush безумовно викликає `clearDirty` і видаляє marker B. Наступний debounced autosave може вже не записати B. Та сама проблема стосується окремого title dirty marker.

Це особливо небезпечно перед Save/Commit/refresh/logout, оскільки ці workflows використовують `flushPendingNoteSaves()`.

**Обов'язкова перевірка:** deferred-promise test для body та title: A починає запис, B змінюється до resolve A, після resolve A B має залишитися dirty і бути записаним наступним flush/autosave. Не послаблювати поточну перевірку звичайного autosave.

### A-02. Відсутня явна ізоляція IndexedDB між GitHub accounts

**Пріоритет: P1 — ризик розкриття кешованих даних іншого акаунта.**  
**Статус: підтверджений архітектурний розрив; реальний сценарій двох акаунтів у браузері ще не відтворено.**

Докази:

- `src/infrastructure/github/github-session.ts`: access token зберігається в `sessionStorage`, тобто окремо для кожної вкладки.
- `src/infrastructure/storage/database.ts`: один спільний IndexedDB database `gitnote-local`; workspace зберігається в одному записі з ключем `default`.
- `src/core/domain/document-source.ts` і `src/core/domain/workspace.ts`: у document metadata та workspace snapshot немає GitHub account ID.
- `src/app/controllers/application-startup.ts`: startup відновлює спільний workspace і завантажує документи без account filter.

Отже, дві вкладки можуть мати різні GitHub tokens, але читати той самий локальний workspace/cache. Logout broadcast очищає сесію в інших вкладках, однак це не є ізоляцією двох одночасно активних account sessions.

**Рішення до реалізації:** або GitNotes явно підтримує лише один GitHub account на origin і примусово синхронізує зміну акаунта між вкладками, або всі account-specific дані ізолюються за стабільним GitHub user ID. Не використовувати login name як єдину незмінну ідентичність. Перевірити notes, binary Blobs, attachments, search index, manifests, baselines, VFS, workspace tabs та logout cleanup.

**Acceptance test:** account A матеріалізує приватний документ; account B входить в іншій вкладці. B не повинен побачити документ A ні в дереві, ні в пошуку, ні через відновлену вкладку. Logout/switch account не повинен видаляти чужу активну сесію без чітко визначеної single-account політики.

### A-03. HTML preview може передавати вміст документа зовнішнім серверам

**Пріоритет: P1 — security boundary для недовірених документів.**  
**Статус: закрито 2026-12-16 для визначеної sandbox boundary.** Safe mode блокує form submission на рівні iframe sandbox; active mode залишається явним opt-in.

Докази поточного стану:

- `src/vendor/office-engine/src/react/source/html-preview.ts` задає default-deny CSP: untrusted scripts, connect/fetch/XHR, зовнішні images/fonts/media, frames, workers та objects заблоковані.
- `src/modules/documents/html/HtmlDocumentViewer.tsx` вимикає active content за замовчуванням і показує явний per-view дозвіл із попередженням про можливу передачу вмісту назовні.
- `src/vendor/office-engine/src/react/DocViewer.tsx` ізолює preview в iframe без `allow-same-origin`; parent DOM та IndexedDB недоступні з preview.
- Попередній E2E перевіряв блокування scripts/fetch і доступність мережі після opt-in, але не перевіряв незалежний form-submit канал.

**Знайдений причинний механізм:** safe-mode iframe мав `allow-forms`. Директива CSP `form-action` не підтримується в CSP, доставленій через meta element, тому `form-action 'none'` не забезпечує блокування submit. Opaque origin не забороняє формі відправити POST на зовнішній endpoint.

**Виправлення Stage 4:** у safe mode iframe sandbox не має `allow-forms`; цей дозвіл додається лише в active-content mode після явної дії користувача. E2E має перевіряти fetch, XHR, image beacon, redirect та form submission, а також збереження opaque-origin boundary.

Детальний план: [HTML-PREVIEW-SECURITY-STAGE-4.md](./HTML-PREVIEW-SECURITY-STAGE-4.md).

### A-04. Немає Error Boundary на рівні вкладки документа

**Пріоритет: P1 — ізоляція відмови viewer.**  
**Статус: підтверджено перевіркою компонентів.**

Докази:

- `src/app/AppWorkspace.tsx` lazy-load-ить Office, PDF, HTML та Image viewers.
- Навколо них є `Suspense`, але пошук у поточному source не виявив `ErrorBoundary`, `getDerivedStateFromError` або `componentDidCatch`.
- `onError` в Office/HTML адаптерах обробляє помилки engine callbacks та async Save/Download, але не React render exception і не відмову lazy import.

Suspense обробляє очікування завантаження, а не помилки рендерингу. Помилка одного viewer може зірвати рендер усього React root замість ізоляції проблемної вкладки.

Додатковий фактор: `AppWorkspace` монтує viewer-и для всіх відкритих binary tabs, приховуючи неактивні через `display: none`. Тому помилка неактивної вкладки теж може бути релевантною.

**Рекомендація:** Error Boundary на кожну document panel, fallback з назвою/форматом документа, Retry/Close, контрольоване логування. Асинхронні помилки iframe/worker/network обробляти окремо, оскільки Error Boundary їх автоматично не ловить.

**Acceptance test:** штучно зламати render Office viewer і lazy import PDF viewer; shell, sidebar та сусідні вкладки мають залишитися робочими.

### A-05. Міжвкладкова координація GitHub mutations має слабкий fallback

**Пріоритет: P1 для коректності Git operations; P2 для продуктивності.**  
**Статус: підтверджено кодом; multi-tab race не відтворювався під час цього аудиту.**

Докази в `src/infrastructure/github/github-client.ts`:

- `navigator.locks` використовує Web Locks API, якщо воно доступне.
- `fallbackMutationQueues` — звичайний Map у межах одного JavaScript realm, отже він не координує незалежні вкладки.
- `waitForMutationSlot()` читає та записує timestamp у localStorage, але операція read/wait/write не атомарна. Це throttle, не mutex.
- `GITHUB_MUTATION_LOCK` має одну глобальну назву для всіх repository/branch. Вона серіалізує більше операцій, ніж потрібно для захисту одного repository/branch.
- Наявний unit test перевіряє послідовність commit operations в одному test realm; окремого тесту двох вкладок без Web Locks не знайдено.

**Рекомендація:** розділити два завдання: (1) ексклюзивне блокування одного repository+branch між вкладками; (2) глобальне/облікове rate-limit pacing. Вибрати fallback після перевірки браузерної підтримки та гарантій атомарності; не називати localStorage timestamp lock. Тестувати success, exception, timeout, stale lock recovery, дві вкладки та незалежні branches.

### A-06. Playwright не є частиною зафіксованого npm dependency graph

**Пріоритет: P2 — відтворюваність CI та розробницького середовища.**  
**Статус: підтверджено package/config.**

Докази:

- `package.json` не містить `@playwright/test` у `devDependencies`.
- `package-lock.json` не містить `node_modules/@playwright/test`.
- `.github/workflows/ci.yml` після `npm ci` окремо виконує `npm install --no-save --package-lock=false @playwright/test@1.65.1`.
- Версія 1.65.1 фактично зафіксована в YAML-команді, тому це не випадкова плаваюча версія на кожному запуску. Проблема в тому, що runner відсутній у manifest/lockfile і локальне `npm ci` саме по собі не відтворює E2E середовище.
- `playwright.config.ts` має лише Chromium project.

**Рекомендація:** перенести runner у `devDependencies`, зафіксувати lockfile і використовувати `npm ci` як єдиний шлях інсталяції. Залишити повний E2E на Chromium; додати обмежений smoke набір для Firefox і WebKit для IndexedDB, відкриття документа, базового Save/refresh та layout. Не запускати механічно весь E2E suite у трьох браузерах.

### A-07. Remote-only manifest ще не є повноцінною основою Working Tree

**Пріоритет: P2 — неповна реалізація remote-first контракту.**  
**Статус: підтверджений поточний gap, уже відображений у remote-first документації.**

Докази:

- `src/infrastructure/storage/remote-manifest-store.ts` створює remote-only VFS nodes без `documentId`.
- `RemoteFileBaseline` у `src/core/domain/working-tree.ts` вимагає `documentId`.
- `buildWorkingTree()` зіставляє baseline з materialized documents за document ID.
- `commitWorkingTree()` читає `remoteFiles`, notes та binary documents; remote-only manifest entries не стають повноцінними baseline records.
- `docs/Remote-first-workspace.md` прямо позначає remote-only rename/move/delete і manifest-based Working Tree як незавершені етапи.

Незмінені файли зберігаються через base tree Git commit, але remote-only файл без локального документа не має повного lifecycle для staged rename/move/delete.

**Рекомендація:** відокремити remote path/SHA/mode baseline від локального materialized document identity. Далі додати manifest overlay і sparse commit operations без завантаження незмінених Blob-ів. Не створювати фіктивні порожні документи для remote-only entries.

### A-08. Local workspace залишається first-class гілкою поведінки

**Пріоритет: P2 — архітектурний борг і складність міграції.**  
**Статус: підтверджено кодом; продуктове рішення частково відкрите.**

Докази:

- `src/app/controllers/application-startup.ts` реєструє `local-workspace` і створює welcome note, якщо notes порожні.
- `src/app/AppWorkspace.tsx` має окремі Save/Discard гілки для local та GitHub documents.
- `src/app/hooks/useWorkspaceSession.ts`, controllers та VFS досі використовують `LOCAL_REPOSITORY_ID`.
- `docs/ROADMAP.md` R-03 залишає відкритим рішення: прибрати local-workspace entry після міграції чи залишити обмежений transient import flow.

Це не окремий дефект. Але поки local workspace є повноцінним repository identity, Save semantics, startup, logout warning, міграції та тести мають підтримувати дві моделі.

**Рекомендація:** спочатку затвердити поведінку для старих local-only даних і transient imports; потім провести additive migration із перевіркою збереження документів/вкладень; лише після цього прибирати legacy identity. Не видаляти `LOCAL_REPOSITORY_ID` механічно.

### A-09. Scroll E2E має добру базову архітектуру, але обмежений reflow coverage

**Пріоритет: P2 — ризик регресій редактора.**  
**Статус: частково покрито; підтвердженого дефекту в цьому аудиті немає.**

Позитивні факти:

- `scroll-coordinator.ts` має одну логічну позицію документа та echo suppression.
- CodeMirror restoration проходить через `requestMeasure`.
- Preview adapter використовує paragraph/heading/image anchors і ResizeObserver.
- Unit tests перевіряють coordinator та adapters.
- `e2e/editor.spec.ts` уже використовує `__gitnoteScrollDebug` і перевіряє Live → Source за логічною позицією. Поточний сценарій навмисно ізолює стабільну геометрію; line wrapping має окремий тест.

Прогалина: немає достатньо широкого браузерного сценарію, який одночасно перевіряє реальний width reflow, довгі wrapped paragraphs, завантаження зображень та відновлення semantic anchor. Не слід замінювати це assertion-ами на точний fractional `scrollTop` після зміни ширини.

**Рекомендація:** лишити coordinator tests на логічних line/offset значеннях; для user-visible E2E перевіряти той самий heading/paragraph або видимий semantic anchor до/після reflow. Зберегти поточний stable-layout тест як окремий контракт.

### A-10. Persisted workspace snapshot має last-write-wins між вкладками

**Пріоритет: P2 — можлива втрата стану відкритих вкладок/репозиторіїв.**  
**Статус: підтверджений ризик реалізації; практичний конфлікт не відтворено.**

Докази:

- кожна вкладка має власний in-memory Zustand store;
- `workspaceStore.save()` записує весь snapshot у єдиний Dexie row `id: 'default'`;
- немає видимого cross-tab merge/version guard для workspace snapshots; session BroadcastChannel зараз використовується для logout.

Якщо дві вкладки одночасно змінюють tabs/repository selection, останній повний snapshot може перезаписати зміни першої вкладки. Це не повинно зачіпати сам вміст документів, але може втратити persisted tabs/session state.

**Рекомендація:** визначити, чи workspace snapshot є спільною browser session state чи tab-specific state. Додати двовкладковий тест і лише потім обрати merge/versioning або tab-scoped persistence.

### A-11. App orchestration та hidden viewers залишаються зонами складності

**Пріоритет: P3 — maintainability/performance follow-up.**  
**Статус: спостереження, не підтверджений дефект.**

`src/app/App.tsx` залишається великим application orchestrator після винесення controllers/hooks/AppShell. `AppWorkspace` монтує всі binary tab viewers, приховуючи неактивні. Для багатьох великих Office/PDF документів це може створювати зайве споживання пам'яті/CPU.

Не починати ще один великий refactor без вимірювання. Спершу зафіксувати profiling baseline для кількох відкритих великих документів, а потім вирішити, чи потрібні lazy activation, controlled unmount або окремий lifecycle owner. Зберегти per-tab state.

### A-12. OAuth має задокументовані обмеження для окремого security review

**Пріоритет: P2 — security hardening.**  
**Статус: підтверджені властивості поточної реалізації, не доведена експлуатаційна вразливість.**

- OAuth scope зараз `repo`, що надає широкий доступ до репозиторіїв, потрібний поточному OAuth App workflow.
- У login/callback code немає PKCE challenge/verifier.
- Access token повертається в URL fragment, після чого клієнт зберігає його в tab-scoped sessionStorage.
- Logout видаляє локальний токен, але не відкликає OAuth grant на стороні GitHub.

Потрібно окремо перевірити актуальні можливості GitHub OAuth App/PKCE, найменші практичні permissions і користувацьке пояснення logout vs revoke. Не змінювати OAuth flow без суміснісного аналізу та окремих security tests.

## 4. Пріоритети

| Пріоритет | Знахідки | Причина |
|---|---|---|
| P1 | A-01, A-02, A-03, A-04 | Можлива втрата змін, ізоляція акаунтів, виконання недовіреного HTML, відмова всього shell |
| P1/P2 | A-05 | Міжвкладкові конфлікти GitHub mutation; практичний ризик нижчий, але fallback не гарантує взаємного виключення |
| P2 | A-06, A-07, A-08, A-09, A-10, A-12 | Відтворюваність тестів, неповний remote-first lifecycle, legacy identity, reflow coverage, workspace state race, OAuth hardening |
| P3 | A-11 | Вимірювання та поступове зниження складності |

## 5. Рекомендована послідовність робіт

Етапи виконувати послідовно. Після кожного етапу потрібні regression tests і повний green CI на конкретному commit. Не об'єднувати декілька високоризикових змін в один великий refactor.

### Stage 0 — Baseline і продуктові/security рішення

- [ ] Зафіксувати reproduction harness для A-01, A-02, A-03, A-04 та A-05.
- [x] Визначити storage/account model. Початкова пропозиція account-scoped databases була замінена рішенням користувача від 2026-12-15: **один активний GitHub account на browser origin**, перехід між акаунтами тільки через logout + очищення кешу + новий login. Виконання: [ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md](./ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md), [ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md](./ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md).
- [ ] Визначити default trust/network policy для HTML preview.
- [ ] Перевірити, які browser targets є обов'язковими для GitNotes.
- [ ] Зафіксувати expected behavior для remote-only file rename/move/delete.
- [ ] Не змінювати runtime до завершення цього baseline.

### Stage 1 — Усунути ризик втрати локальних змін (A-01)

- [x] Додати deferred-promise tests для body та title edits під час `flushSave`.
- [x] Перевірити взаємодію flush із запланованим autosave та sequence invalidation.
- [x] Виправити підтверджений race: старий snapshot не очищає новішу dirty generation.
- [x] Додати перевірку, що нова версія реально проходить наступний autosave.
- [x] Перевірити error path: невдалий запис не очищає dirty state.

**Реалізація:** `d6e82eb` — generation guard у `useDocumentSave`; `c675311` — тести повторного autosave та помилки flush. CI run #873 (`49612206280`) пройшов усі три job: Unit tests, Browser tests (Chromium), Production build.

### Stage 2 — Відтворюваний browser test harness (A-06)

- [x] Додати точно зафіксований `@playwright/test@1.65.1` у `devDependencies` та lockfile разом із відповідними `playwright` і `playwright-core`.
- [x] Прибрати окремий `npm install --no-save --package-lock=false`; усі CI jobs використовують `npm ci`.
- [x] Зберегти повний Chromium E2E.
- [x] Додати Firefox/WebKit smoke projects для відкриття документа, IndexedDB, Save, reload/restore та базового layout.
- [x] Зберігати HTML reports, traces і screenshots для browser failures.

**Реалізація та перевірка завершені.** Playwright `pressSequentially()` використовується для вводу в CodeMirror у Firefox smoke; тест перевіряє вміст редактора до Save, а потім IndexedDB persistence та reload/restore. CI run #877 (`49619870864`) на commit `d27f580ad88b670a58efc7b67ca80de9ed31fc36` завершив усі п'ять job успішно: Unit tests, Production build, Chromium E2E, Firefox smoke і WebKit smoke.

### Stage 3 — Account isolation (A-02)

**Продуктове рішення затверджено:** окремі workspace і кеш для кожного GitHub акаунта, ключ — незмінний numeric GitHub user ID. Звичайний logout зберігає кеш акаунта для наступного входу; сигнал logout має бути account-scoped. Детальний implementation plan, invariants і acceptance scenarios: [docs/ACCOUNT-ISOLATION-STAGE-3.md](./ACCOUNT-ISOLATION-STAGE-3.md).

- [ ] Реалізувати затверджену account-scoped data model.
- [ ] Ізолювати/перевірити notes, binary Blobs, attachments, search index, manifests, baselines, VFS та workspace state.
- [ ] Додати two-account/two-tab browser tests.
- [ ] Перевірити login, account switch, logout, повторний login тим самим та іншим акаунтом.
- [ ] Не допускати, щоб startup відновлював записи без перевірки account scope.

### Stage 4 — Безпечна HTML preview policy (A-03)

- [x] Зафіксувати safe default для недовіреного HTML.
- [x] Заборонити зовнішній egress у safe mode або вимагати явного дозволу на active content.
- [x] Додати CSP/network tests для fetch, XHR, forms, images, scripts та redirects.
- [x] Переконатися, що preview не отримує доступ до parent origin/IndexedDB.
- [x] Описати різницю між safe preview і trusted active preview у UI/help.

**Stage 4 завершено:** commits `fc75ba5` і `74e205d`; CI #985 (`49704087134`) — усі п'ять jobs success. Деталі та межі перевірок: [HTML-PREVIEW-SECURITY-STAGE-4.md](./HTML-PREVIEW-SECURITY-STAGE-4.md).

### Stage 5 — Ізоляція помилок document viewers (A-04) — завершено

**Реалізація:** commits `959f972`, `be94a26`, `bf3102f`. CI #988 (`49706744313`) — усі п'ять jobs success: unit tests, production build, Chromium E2E, Firefox smoke та WebKit smoke.

- [x] Per-document boundary ізолює lazy import і render failures; fallback підтримує Retry/Close.
- [x] Async viewer failures маршрутизуються до межі відповідної document panel.
- [x] Office/HTML document-load errors використовують окремий `onLoadError`; operation/save errors залишаються окремими.
- [x] Image viewer errors і помилки створення PDF Blob URL передаються до document boundary.
- [x] Тести перевіряють fallback, retry/close та збереження сусідніх вкладок.
- [x] Усі browser smoke suites і Chromium E2E пройшли.

**Обмеження:** браузери не гарантують `error` event для native PDF iframe load failure. Тому цей сигнал не вважається надійно спостережуваним; перевіряється помилка ініціалізації Blob URL, яка реально доступна застосунку. Це обмеження задокументоване, а не приховане фальшивим тестом.

### Stage 6 — Надійна GitHub mutation coordination (A-05) — завершено

- [x] Побудувати source map усіх GitHub write entry points.
- [x] Визначити lock key за repository+branch та окремий origin-wide rate-limit pacing scope.
- [x] Замінити per-realm fallback на атомарний IndexedDB lease; localStorage timestamp не вважати mutex.
- [x] Перевірити release, expiry/recovery, operation errors, втрату lease та stale commits.
- [x] Додати двовкладкові тести з Web Locks API і без нього.
- [x] Перевірити незалежні repository/branch lock keys та спільний origin-wide pacing lock.

**Результат аудиту:** усі client-side Git repository writes проходять через GitHubClient.request(), який охоплює кожен mutative HTTP request origin-wide lock. Повний commitChanges() pipeline додатково використовує lock для нормалізованої пари repository + branch. Єдиний інший знайдений POST — server-side OAuth code/token exchange; це не Git repository mutation.

Fallback атомарно читає/записує lease у Dexie mutationLocks в одній IndexedDB transaction. Lease має строк 5 хвилин і поновлюється кожні 60 секунд; release видаляє лише запис із власним owner ID. Якщо lock store недоступний, операція не продовжується без блокування. Rate-limit timestamp залишається в localStorage, але доступ до нього серіалізований origin-wide lock; якщо localStorage недоступний, mutex зберігається, однак міжзапитний інтервал не може бути гарантований.

**Залишкове обмеження:** втрата IndexedDB lease виявляється після завершення захищеної операції, а не скасовує вже відправлений HTTP request. Для commit pipeline збережені expected-HEAD перевірка, повторна перевірка branch HEAD перед ref update та non-force update; конфлікт не перезаписується і не повторюється автоматично. Це обмеження зафіксоване, а не приховане твердженням про абсолютне fencing усіх in-flight запитів.

Перевірка: commit 2e367c4a70bdf53c4e8da7278514321f2d9e8876, CI run #994 (49711549000) — усі п'ять jobs success. Chromium E2E: 107 passed; Firefox smoke, WebKit smoke, Unit tests і Production build також success.

### Stage 7 — Завершити remote-only Working Tree contract (A-07)

**Статус:** baseline підтверджено; план реалізації зафіксовано в docs/REMOTE-ONLY-WORKING-TREE-STAGE-7.md; кодова реалізація ще не починалася. Політика переписування посилань для remote-only Markdown потребує окремого продуктового рішення.

- [ ] Розділити remote manifest baseline та локально materialized document identity.
- [ ] Додати remote-only add/delete/rename/move overlay без створення порожніх документів.
- [ ] Реалізувати sparse commit, який зберігає незмінені remote blobs без завантаження їхніх тіл.
- [ ] Додати тести великого репозиторію з мінімальною кількістю materialized blobs.
- [ ] Перевірити refresh/conflict та branch isolation.

### Stage 8 — Scroll/reflow regression coverage (A-09)

- [ ] Зберегти coordinator unit tests і наявний stable-layout E2E.
- [ ] Додати браузерний сценарій із width reflow, wrapped paragraphs та завантаженням зображень.
- [ ] Перевіряти semantic anchor/line visibility, а не точний fractional DOM scroll offset після reflow.
- [ ] Перевірити Source → Live → Source та зміну viewport width.
- [ ] Не створювати другий scroll coordinator або дубльоване джерело позиції.

### Stage 9 — Міграція local identity (A-08)

- [ ] Закрити рішення ROADMAP R-03.
- [ ] Інвентаризувати local-only notes, attachments, VFS nodes і старі workspace snapshots.
- [ ] Додати additive migration/transfer flow із перевіркою цілісності та rollback strategy.
- [ ] Прибрати local-only Save path лише після підтвердженої міграції.
- [ ] Зберегти можливість відновлення старих даних до завершення міграційного вікна.

### Stage 10 — Multi-tab workspace persistence та maintainability (A-10, A-11, A-12)

- [ ] Визначити tab-scoped чи shared workspace persistence.
- [ ] Додати multi-tab tests на одночасні tab/repository updates.
- [ ] Виміряти пам'ять/CPU при кількох відкритих Office/PDF viewers.
- [ ] За результатами profiling оптимізувати viewer lifecycle без втрати per-tab state.
- [ ] Окремо провести OAuth security review і задокументувати рішення.
- [ ] Не робити великий App.tsx refactor до усунення correctness/security risks.

## 6. Правила виконання та критерії завершення

- Кожну regression виправляти після встановлення причинного механізму, а не лише за повідомленням тесту.
- Для кожного дефекту додавати тест, який падає на старій поведінці з правильної причини.
- Не видаляти/послаблювати наявні assertions для отримання green CI.
- Для browser failures одразу аналізувати trace, screenshot, console та network.
- Після кожного stage перевіряти unit tests, усі потрібні browser projects і production build.
- Наступний stage починати лише після green CI на HEAD попереднього stage.
- Оновлювати цей документ, `docs/GITHUB-SYNC-RESEARCH.md` та `docs/PROJECT_DOCS.md` після підтверджених змін.
- Не запускати release окремо від звичайного автоматичного Cloudflare deploy без прямого прохання користувача.

## 7. Поточний статус

**Stage 1, Stage 2, погоджений account/session scope Stage 3, Stage 4, Stage 5 і Stage 6 завершено. Наступний етап — Stage 7: remote-only Working Tree contract (A-07).** Stage 3 реалізований за спрощеним рішенням: один активний GitHub account на browser origin, logout із очищенням workspace cache перед входом в інший акаунт; одночасні ізольовані account workspaces не входять у погоджений scope.

- Початковий HEAD аудиту: cfa2eee5e47fdff46cb812274fc14e549d3a784a.
- Stage 1: d6e82eb + c675311; CI run #873 (49612206280) — усі три jobs success.
- Stage 2: b823585, 24d0a82, 6a6e801, d27f580; CI run #877 (49619870864) — усі п'ять jobs success.
- Stage 3: identity gate, shared active-account claim, session-generation fence, logout/cache cleanup; CI runs #904, #977, #981 — усі п'ять jobs success на відповідних перевірених commits.
- Stage 4: HTML Preview safe-mode sandbox policy; CI run #985 (49704087134) — усі п'ять jobs success.
- Stage 5: per-document viewer error isolation; CI run #988 (49706744313) — усі п'ять jobs success.
- Stage 6: cross-tab GitHub mutation coordination; commit 2e367c4a70bdf53c4e8da7278514321f2d9e8876; CI run #994 (49711549000) — усі п'ять jobs success, Chromium 107 passed.

Наступний етап починати лише після фіксації окремого Stage 7 design/baseline та збереження green CI на поточному HEAD.

## Addendum — account-session decision and verification (2026-12-16)

The original A-02 recommendation considered per-account Dexie databases. The product decision was subsequently simplified: GitNotes supports one active GitHub account per browser origin, with explicit logout and cache cleanup before another account is authenticated. Simultaneous account workspaces and account-switching UI are out of scope.

The shared workspace is protected by:
- identity verification through GitHub `/user` before mounting `App`;
- an origin-wide active-account claim serialized by the cross-tab mutation lock, so a different account cannot mount the shared workspace while another account owns it;
- logout session-generation invalidation, which fences stale Dexie handles and GitHub requests across tabs;
- explicit unsaved-work confirmation, complete IndexedDB/cache cleanup, and release of the active-account claim only after successful cleanup.

The lifecycle and regression coverage were verified on commit `23ee62daec9cf2942df3ee7e2b7d34197aa08434`, CI run #977, all five jobs successful. CI #976 confirmed the expected empty-document state after refresh when restoreTabs is false; the E2E assertion was corrected, not the application behavior. CI #980 then exposed the expected OAuth repository picker intercepting an account-menu click in the test; the test now closes the picker, and CI #981 passed all five jobs. This closes the account-session scope; it does not claim simultaneous multi-account database isolation.


## Addendum — Stage 4 HTML Preview security closed (2026-12-16)

Stage 4 for audit item A-03 is complete. The safe-mode iframe sandbox no longer grants `allow-forms`; active mode receives that capability only after explicit user opt-in. `allow-same-origin` remains absent in both modes. The browser regression test covers safe-mode form blocking and network restrictions, active-mode opt-in behavior, parent DOM isolation, and the print bridge.

Implementation: `fc75ba526e8b4f170d8d459cbd194ab396679754`. Test correction: `74e205dae091bddbe0931a0f8cf282940f0e46a6`. CI run #985 (`49704087134`) passed all five jobs: Production build, Unit tests, Chromium E2E, Firefox smoke and WebKit smoke.

**Next planned work: Stage 7 — complete the remote-only Working Tree contract (A-07).** Preserve metadata-only remote files through add/delete/rename/move and sparse commits without downloading unchanged blob bodies.


## Addendum — Stage 6 GitHub mutation coordination closed (2026-12-16)

The independent source inventory found no client-side Git repository write path outside GitHubClient.request(). The server-side OAuth token exchange is a separate authentication operation, not a repository write. The client classifies POST/PATCH/PUT/DELETE as mutations and wraps each request in the origin-wide rate-limit lock. commitChanges() additionally holds a repository-and-branch scoped lock for the complete read/build/compare/update pipeline.

The preferred lock is the browser Web Locks API. The fallback is an atomic Dexie/IndexedDB lease transaction in the shared mutationLocks table, with a five-minute expiry, 60-second renewal, owner-checked release, and fail-closed behavior if the lock store cannot be used. The localStorage timestamp is only a pacing value protected by the origin-wide lock; it is not itself a mutex.

Coverage now includes:
- unit tests for same-key exclusion, independent lock keys, expired lease recovery, closed sessions, lease loss, operation-error cleanup and native Web Locks delegation;
- GitHub client tests for same-branch commit serialization, expected-HEAD conflict handling, distinct branch locks and origin-wide request pacing;
- deterministic two-tab Chromium E2E for both native Web Locks and IndexedDB fallback. The test holds the first operation behind an explicit gate and confirms the second tab observes the contention before the first operation is released; it no longer relies on a fixed sleep.

Residual boundary: if a fallback lease is lost while an HTTP mutation is already in flight, the request cannot be recalled. The lease loss is surfaced when the protected operation completes. Commit correctness remains guarded by expected-HEAD comparison, a second branch-head read before ref update and non-force ref updates; ambiguous results are not blindly retried.

Verified on commit 2e367c4a70bdf53c4e8da7278514321f2d9e8876, CI run #994 (49711549000): all five jobs passed. Chromium E2E reported 107 passed; Firefox smoke, WebKit smoke, Unit tests and Production build passed.


## Stage 7 approved link rewrite policy (2026-12-16)

The user approved Option A: explicit Markdown rename/move must preserve MD-Editor link behavior by rewriting the moved file's own relative links and scanning repository Markdown files for inbound links. This is an explicit operation only; opening or refreshing a repository remains metadata-only. The implementation must disclose possible Markdown blob fetches, report progress and failures, write only changed files, and commit path plus content changes atomically. No partial sequence of per-file GitHub commits is acceptable.


## Addendum — Stage 7 progress (2026-12-16)

A-07 remains open. The remote-only path overlay, VFS move/delete persistence, manifest projection, sparse Working Tree representation, remote-only commit planning and post-commit manifest reconciliation are implemented and covered by unit tests. Opening a moved remote-only file now fetches by its original source SHA and materializes it at the destination.

The approved repository-wide Markdown link policy is now connected to explicit rename/move operations:
- candidate count and confirmation precede blob fetches;
- only unopened Markdown blobs are fetched, with bounded concurrency;
- local materialized notes continue through the existing relocation rewriter;
- changed remote-only Markdown notes are atomically materialized as dirty notes with their original remote baselines;
- scan progress and a final checked/rewritten summary are visible;
- scan failure aborts the relocation, and incomplete apply is reported as an error.

Verified on commit `edca5643c4f06ac5144ded15e71369d7da8a87ab`, CI run #1013: Unit tests, Production build, Chromium, Firefox and WebKit all passed. A prior CI failure on #1012 was traced to a duplicate import that caused Vite parsing to fail in both Firefox and WebKit smoke jobs; it was corrected, not treated as a browser-specific defect.

A-07 is not closed yet. Remote-only tree actions are still hidden, single-document Save still needs manifest reconciliation for a moved materialized document, and large-manifest plus end-to-end coverage remain outstanding.
