# Remote-first workspace: діагностика, порівняння та план переходу

**Актуальний статус станом на 2026-12-20:** metadata-only manifest, remote-only VFS tree та fetch-on-open залишаються основою GitHub workspace. Remote-only Working Tree завершено: rename/move/delete, branch-scoped path overlays, sparse commit, manifest reconciliation та explicit Markdown link-rewrite workflow реалізовані й перевірені. Деталі та точні SHA наведені в `docs/ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md` і `docs/REMOTE-ONLY-WORKING-TREE-STAGE-7.md`.

**Гілка:** `main`  
**Поточний перевірений main SHA:** `2bd8bf8839deaa6c730222eaf5a34d1da36a80a5`  
**Еталон для порівняння:** окремий репозиторій [MD-Editor](https://github.com/servitantgit/MD-Editor). Його код і deployment не змінювати.

Цей документ зберігає початкову діагностику та історію переходу. Старі статуси нижче відображають стан на дату відповідного запису; актуальний стан визначається цим блоком і завершальним розділом документа. Remote-first стосується основного GitHub-backed workspace і не скасовує погоджений persistent local workspace, який з 2026-12-26 є додатковим/явним режимом під час входу.



## Відкриття віддаленого файла та Save

Поточна реалізація має проміжну перевірку актуальності відкритого документа, не завершений remote-first перехід:

- Відновлення активної GitHub-вкладки після перезавантаження та повторне відкриття файла перевіряють актуальне дерево відповідної гілки.
- Локальний baseline порівнюється за шляхом, SHA та Git mode. Якщо віддалений blob не змінився, використовується локальний кеш; якщо змінився, завантажується лише цей blob.
- Якщо документ має локальні зміни, діалог пропонує відкрити локальну або віддалену версію. Вибір локальної версії оновлює базовий remote SHA, але залишає локальний документ dirty; вибір віддаленої замінює локальний вміст. Discard після підтвердження примусово завантажує віддалену версію.
- Якщо точний baseline-шлях зник після перейменування файла/каталогу, пошук перевіряє унікальний збіг за basename, потім за blob SHA. Унікальний відповідник вважається віддаленим переміщенням: resolver переносить локальний вузол, оновлює baseline і переписує внутрішні посилання. За кількох кандидатів автоматичного вибору немає.
- Кожне відкриття GitHub-вкладки повторно перевіряє metadata tree і шлях активного файла; blob завантажується лише коли шлях/SHA/mode відрізняються від baseline. HEAD оновлюється лише після успішної перевірки/розв’язання активного файла.
- Save виконує явне збереження поточного editable-документа: локальні документи зберігаються в IndexedDB, remote-backed документи після локального збереження commit-яться окремо. Він не публікує інші staged changes. Batch Commit у Working Tree не змінює призначення.
- Початкове підключення більше не завантажує повний snapshot blob bodies: воно зберігає manifest і проєктує remote-only VFS nodes. Явний safe refresh поки завантажує повний snapshot, а remote-only rename/move/delete відкладені до manifest-based Working Tree та sparse commit.

## 1. Архітектурне рішення

GitHub-backed workspace у GitNotes має бути **remote-first браузерним робочим середовищем над GitHub**, а не повним локальним клоном репозиторію. Окремий продуктовий контракт з 2026-12-26: persistent local workspace залишається незалежним, але додатковим режимом; GitHub має пріоритет після входу/перезавантаження.

Цільова послідовність:

1. Авторизація GitHub і вибір репозиторію/гілки.
2. Отримання HEAD та метаданих дерева: шляхи, каталоги, blob SHA, Git mode, розмір і тип.
3. Негайне відображення дерева та робочого простору.
4. Завантаження вмісту конкретного файлу лише під час його відкриття або коли вміст справді потрібен для явно запущеної операції.
5. Кешування вже отриманого вмісту в IndexedDB; повторне відкриття використовує кеш, якщо SHA відповідає поточному remote baseline.
6. Редагування та файлові операції залишаються локально staged. Commit і перевірка віддалених змін виконуються лише за явною дією користувача.

GitHub є канонічним джерелом віддалених файлів. IndexedDB зберігає локальний робочий набір: кеш відкритих/використаних файлів, локальні зміни, чернетки, налаштування, стан вкладок, attachments та метадані. Наявність локального Blob для кожного remote-файлу не є передумовою показу дерева, перевірки Working Tree або коміту незмінених файлів.

Це не означає відмову від локального редагування чи кешу. Змінюється межа: **локально зберігаємо те, з чим працювали або що змінили, а не обов'язково весь репозиторій**.

## 2. Діагностика поточної реалізації GitNotes

Цей розділ зберігає вихідну діагностику до remote-first змін. Актуальний implementation status і перевірені CI SHA наведені в розділах 8–9 та журналі змін нижче.

### 2.1 Підтверджена причина довгого першого входу

У `src/infrastructure/github/github-client.ts`:

- `getRepositorySnapshot(branch)` отримує branch HEAD, commit, а потім recursive Git tree.
- Tree містить метадані файлів: `path`, `sha`, `size`, `mode`, `type`.
- Якщо recursive tree повертає `truncated: true`, reader обходить non-recursive directory trees за SHA; malformed або truncated окрему директорію відхиляє, не приймаючи неповне дерево.

У `src/infrastructure/github/github-repository-loader.ts`:

- Для нового підключення App викликає `readGitHubRepositoryManifest()`: branch tree перетворюється на metadata-only manifest без GET blob.
- `persistRemoteManifestWorkspace()` записує manifest і створює VFS folder/file nodes без note/binary document records.
- `downloadGitHubRepositoryFiles()` досі послідовно завантажує кожен blob, але використовується explicit safe refresh, а не initial connect.
- `downloadGitHubRepositoryFile()` викликає `client.getBlobBase64(file.sha)`; Markdown декодується у текст, решта файлів перетворюється на Blob.

Цей повний import helper лишився для явного snapshot refresh/legacy сценаріїв. Початкове підключення використовує manifest projection; вміст створює локальний document/Blob лише після відкриття відповідного remote-only node.

Отже, первинне підключення більше не чекає на всі blob bodies. Послідовне повне завантаження залишилося в explicit safe refresh і досі може бути повільним для великих репозиторіїв.

### 2.2 Інші архітектурні залежності від повної копії

- VFS tree будується з repository-scoped `fileNodes`; remote-only file node існує без `documentId`, note record або binary Blob.
- `remoteManifests` зберігає branch-scoped metadata baseline; `remoteFiles` залишається document-linked baseline для матеріалізованих документів.
- `inspectRemoteRepository()` порівнює manifest entries remote-only nodes і `remoteFiles` для матеріалізованих документів з актуальним tree metadata без GET blob.
- `applyRemoteWorkspaceRefresh()` досі приймає повний список `RemoteWorkspaceImportFile[]`, тобто explicit refresh спочатку завантажує тіла remote-файлів.
- Conflict resolver для прийняття remote-версії очікує завантажений вміст.
- Working Tree UI і commit plan досі спираються на матеріалізовані VFS/document records та `remoteFiles`; remote-only nodes уже є в дереві й remote inspection, але ще не повноцінні clean entries Working Tree. Їхні rename/move/delete actions приховані до manifest-based Working Tree overlay.
- Commit pipeline вже вміє повторно використовувати SHA незмінених blob-ів для move/rename і завантажувати нові blob-и для записаного вмісту. Але підготовка коміту має бути перевірена на випадок, коли незмінений remote файл узагалі не має локального документа.
- Global search зараз працює з локально збереженим вмістом. Перенесення на remote-first вимагає окремого рішення про межі індексації, а не непомітного завантаження всього репозиторію під час входу.

### 2.3 Що вже можна повторно використати

Не переписувати GitHub integration з нуля. Зберегти й адаптувати:

- GitHub OAuth, repository/branch picker і repository-scoped context.
- `getRepositorySnapshot()` та метадані Git tree.
- `remoteFiles` як основу remote manifest/baseline.
- Domain Working Tree diff і remote inspection за SHA/mode.
- Guarded Git Data commit, non-force branch update, stale HEAD checks, mutation serialization і rate-limit cooldown.
- Branch-isolated workspace IDs.
- Локальні чернетки, note attachments, format-specific viewers/editors і локальне збереження змін.
- Explicit conflict workflow, але змінити момент отримання remote body: тільки коли користувач приймає remote-версію або коли це потрібно для порівняння/редагування.

### 2.4 Перевірена карта викликів і припущень (етап 0)

**Підключення репозиторію**
1. Обробник підключення в `src/app/App.tsx` читає branch tree через `readGitHubRepositoryManifest()`; blob bodies не запитуються.
2. `persistRemoteManifestWorkspace()` атомарно зберігає branch manifest і створює remote-only VFS folders/file nodes.
3. `WorkspaceFileTree` показує повне дерево; remote-only file nodes не мають `documentId`, note або binary records.
4. При відкритті `openFileNode()` знаходить file metadata у branch manifest, показує попередження для файлів понад 50 MiB і запитує один blob за SHA.
5. `cacheRemoteWorkspaceFile()` перевіряє SHA/mode/size/kind, матеріалізує note/Blob, прив'язує document ID до існуючого VFS node і створює `remoteFiles` baseline. Повторне відкриття використовує локальний документ.

**Відкриття файлів**
- `WorkspaceFileTree` передає file node в `openFileNode()`. Якщо `documentId` уже є, відкривається IndexedDB документ; інакше App читає manifest і виконує fetch-on-open.
- Перший open робить один blob GET; після перевірки вміст кешується в note/binary store та існуючий VFS node отримує `documentId`. Повторне відкриття робить 0 blob GET.
- Під час завантаження конкретний рядок дерева має `aria-busy`, spinner і disabled state. Повторний клік того самого файла не створює другого запиту; open sequence не дозволяє повільній відповіді першого файла перехопити активну вкладку після пізнішого вибору іншого файла.
- Для файлів понад 50 MiB показується явне підтвердження до GET blob; понад 100 MiB діалог попереджає про GitHub file-size policy. Відміна не робить blob-запит.

**Перевірка, refresh і конфлікти**
- `inspectRemoteRepository()` отримує metadata snapshot, branch manifest, remote-only VFS paths і матеріалізовані `remoteFiles`; `compareRemoteRepository()` порівнює path/SHA/mode та перетини з локальними змінами без blob GET.
- `refreshRemoteRepository()` у `App.tsx` після inspection все одно викликає `downloadGitHubRepositoryFiles()` для всіх файлів, перевіряє HEAD, а тоді передає повний body snapshot в `applyRemoteWorkspaceRefresh()`. Після цього App повторно читає всі локальні notes і binaries.
- `resolveRemoteConflict()` отримує свіжий metadata snapshot, але викликає `downloadGitHubRepositoryFile()` для конфліктного шляху перед resolver незалежно від Keep local / Take remote. Для Keep local це зайве завантаження body.
- `resolveRemoteWorkspaceConflict()` транзакційно змінює IndexedDB; мережевий запит виконує App до виклику resolver.

**Working Tree і Commit**
- `readWorkingTree()` читає всі baseline, notes і binary records репозиторію. `buildWorkingTree()` зіставляє записи за `RemoteFileBaseline.documentId`; відсутність документа трактує як delete. Отже, clean remote-only file зараз неможливо відрізнити від локально видаленого.
- `buildWorkingTreeCommitPlan()` вимагає локальний document для кожної add/modify/rename destination. Для unchanged rename повторно використовує baseline SHA, але через попередні кроки все одно очікується документ.
- `commitWorkingTree()` завантажує з IndexedDB всі notes/binaries і baseline; нові/змінені файли стають blob writes, unchanged rename використовує blob SHA, delete видаляє tree entry. App виходить до GitHub викликів, якщо Working Tree порожній.
- Git Data commit і non-force branch update залишаються атомарними/guarded механізмами; їх не потрібно замінювати під час lazy-loading переходу.

**Поточна Dexie-модель**
- DB: `gitnote-local`. Таблиці: `drafts`, `notes`, `workspaces`, `fileNodes`, `binaryDocuments`, `searchDocuments`, `settings`, `noteAttachments`, `remoteFiles`, `remoteManifests` (schema v12).
- `fileNodes`: індекси `id`, `repositoryId`, `[repositoryId+path]`, `[repositoryId+parentPath]`, `[repositoryId+kind]`, `documentId`. `documentId` optional і тепер реально відсутній у remote-only file nodes.
- `remoteFiles`: індекси `id`, `repositoryId`, `path`, `documentId`; `RemoteFileBaseline.documentId` наразі required, поля size немає.
- `notes` та `binaryDocuments` мають repository/path/syncState індекси. `searchDocuments` індексує локально матеріалізований текст, не remote manifest.

**Очікувані GitHub API запити за поточним кодом (source-derived, не live network capture)**
| Сценарій | Поточні GitHub API запити |
|---|---|
| Нове підключення гілки | GET branch ref → GET commit → GET tree (recursive або non-recursive fallback); 0 blob GET |
| Перше відкриття remote-only файла | 1 GET blob за SHA з manifest; потім локальне збереження |
| Повторне відкриття матеріалізованого файла | 0 blob GET; читання локального note/Blob |
| Explicit refresh | GET branch ref → GET commit → GET tree → GET blob для кожного файла; metadata-first refresh ще не реалізований |
| Keep local / Take remote conflict | GET metadata snapshot → GET blob для одного конфліктного файла в обох режимах |
| Commit без локальних змін | 0 GitHub API запитів з commit flow: App завершує дію до `commitWorkingTree()` |

Ця таблиця описує виклики, виведені з поточного source code. Реальні мережеві лічильники production і часові вимірювання ще не зібрані; для цього потрібен окремий тестовий GitHub repository та авторизований сценарій.

## 3. Порівняння з MD-Editor

Порівняння виконано за кодом окремого репозиторію MD-Editor, зокрема `js/app.js`, `js/tabs-session.js`, `js/search-sync.js` і GitHub client.

| Поведінка | MD-Editor | GitNotes зараз | Ціль GitNotes |
|---|---|---|---|
| Підключення репозиторію | Отримує дерево | Отримує дерево | Отримує дерево |
| Відображення дерева | За метаданими файлів | Після локального імпорту snapshot | Одразу за remote manifest |
| Вміст при першому відкритті | Завантажує файл за потреби | Зазвичай уже імпортований | Завантажує конкретний файл |
| Повторне відкриття | Кеш вкладки/локальний стан | IndexedDB | IndexedDB/cache за SHA |
| Бінарні файли | Завантажує при відкритті | Завантажує всі при імпорті | Завантажує при відкритті |
| Пошук | Фоново індексує підтримувані текстові файли | Індекс локально імпортованих документів | Окрема керована стратегія |
| Remote diff | Дерево + SHA | Дерево + SHA + локальні записи | Дерево + SHA + локальний overlay |
| Commit | Відправляє явні зміни | Явний атомарний Git Data commit | Зберегти поточний guarded commit |

### 3.1 Важливий нюанс щодо MD-Editor

MD-Editor не є повністю lazy для кожного сценарію. Його `SearchSync` після отримання дерева завантажує текстові файли, які входять до allowlist пошуку, з concurrency 4 і зберігає індекс пакетами. Це фонове завантаження для пошуку, а не повне завантаження всіх blob-ів і бінарних файлів перед показом дерева.

`tabs-session.js` під час відкриття документа спочатку перевіряє кеш вкладки; якщо кешу немає, викликає `getFileB64(path)`. Таким чином, саме відкриття файлу не вимагає попереднього імпорту всіх інших файлів.

Для GitNotes не потрібно сліпо копіювати MD-Editor search sync. Спочатку потрібно визначити продуктову політику пошуку для великих репозиторіїв.

## 4. Цільова модель даних

Розділити три поняття, які зараз надто тісно пов'язані.

### 4.1 Remote manifest

Повний перелік файлів вибраної гілки без їхніх тіл:

- repository/workspace ID і branch;
- path;
- blob SHA;
- Git mode;
- size;
- blob kind/type;
- commit/tree HEAD, до якого належить snapshot.

Manifest має дозволяти побудувати дерево, виявити remote add/update/delete/move і створити commit tree без завантаження незмінених blob-ів.

Перевірити, чи можна розширити наявну таблицю `remoteFiles`, або потрібен окремий manifest store. Не створювати дубльований store без доведеної потреби. Поле `documentId` не повинно бути обов'язковим для remote-only entry.

### 4.2 Local materialized content

Локальний документ/Blob створюється, коли:

- користувач відкриває remote-файл;
- файл імпортується явно;
- файл потрібен для операції, яка реально читає його вміст.

Матеріалізований запис повинен мати remote SHA, з яким він синхронізований. Якщо manifest SHA змінився, кешований вміст стає stale і має бути повторно завантажений перед відкриттям або показом актуальної remote-версії. Не підміняти локальні незбережені зміни.

### 4.3 Local overlay / staged changes

Локальні операції мають працювати навіть без завантаження remote body:

- локально створений файл;
- локальна зміна відкритого файла;
- rename/move;
- delete;
- conflict;
- локальна чернетка.

Working Tree повинен об'єднувати remote manifest і local overlay. Для unchanged remote entry досить path/SHA/mode; Blob не потрібен.

## 4. Сумісність із MD-Editor (обов'язкова вимога)

GitNotes є наступним етапом MD-Editor для роботи з GitHub workspace. Сумісність означає читання наявних файлів без конвертації або переписування їхнього вмісту лише заради відкриття. MD-Editor залишається окремим продуктом; його код і deployment не змінюються.

### 4.1 Встановлені формати та conventions MD-Editor

Перевірені реалізації MD-Editor на `main`:
- Markdown-файли з GFM: headings, emphasis, lists, blockquotes, tables, fenced code, task lists, inline links та images.
- Зображення зберігаються як звичайні файли GitHub repository, а не як GitNotes `attachment:UUID`. Markdown може посилатися на них відносними шляхами від папки нотатки або root-relative шляхами, наприклад `../Images/photo.png`, `./photo.png`, `/Images/shared.png`. Пробіли та special characters можуть бути URL-encoded.
- Image resolver MD-Editor підтримує зовнішні HTTP(S)/protocol-relative image URLs та окремі віртуальні GitHub Actions badge paths.
- MD-Editor розпізнає звичайні Markdown links та wiki-link syntax `[[target]]`, `[[path/to/note]]`, `[[target|alias]]`; відносні `./` і `../` wiki targets мають відносну семантику, інші wiki targets трактуються від repository root або як basename для fuzzy match.
- Backlinks MD-Editor враховують обидва типи внутрішніх note links, ігнорують images, external links, anchors та code examples.
- Мова fenced code визначається language tag після відкривального fence; невідомі tags залишаються звичайним code block.
- Бінарні файли відкриваються окремим read-only viewer, а не як UTF-8 текст.

### 4.2 Фактичний стан GitNotes на `main` (2026-12-13)

| Можливість | Стан GitNotes | Вимога сумісності |
|---|---|---|
| Базовий Markdown/GFM | Підтримується через Marked | Зберігати source без конвертації; перевірити fixtures MD-Editor |
| Relative/root-relative images у VFS | Локальний resolver уже підтримує ці шляхи | У remote-first отримувати remote-only image Blob за manifest SHA тільки при потребі; не копіювати в note attachments |
| `attachment:UUID` | Підтримується як власний формат GitNotes | Зберегти окремо; не переписувати шляхи MD-Editor на цей формат |
| Wiki links `[[...]]` | Preview перетворює розв'язані legacy wiki links на внутрішні Markdown links лише для рендерингу; source не змінюється. Підтримано root/relative/basename, aliases і пропуск code spans/fences | Завершити remote-only indexing для посилань на ще не матеріалізовані нотатки |
| Backlinks | Враховуються звичайні Markdown links і legacy wiki links для матеріалізованих нотаток; images/external/code пропускаються | Додати background Markdown indexing, щоб знаходити backlinks у remote-only нотатках без повного синхронного завантаження |
| Fenced code languages | Частина language tags підсвічується; невідомі залишаються plain code | Зберігати будь-який language tag і не пошкоджувати code source; розширювати parser лише за перевіреним списком MD-Editor |
| Бінарні assets / документи | Форматні viewers залежать від локального Blob | Lazy-load відповідний Blob за remote manifest SHA при відкритті/preview |
| GitHub Actions badge path | Спеціальна віртуальна обробка MD-Editor; еквівалент не підтверджений у GitNotes | Додати compatibility test і визначити безпечне відображення, не трактувати badge path як звичайний відсутній blob |

Важлива різниця: GitNotes `[[` completion і далі вставляє стандартний Markdown link, але окремий legacy adapter уже читає збережені `[[wiki links]]` у Preview та backlinks. Перетворення існує тільки в rendered Preview; оригінальний Markdown source не переписується.

### 4.3 Обов'язкові acceptance criteria

- Відкрити існуючий MD-Editor repository у GitNotes без повного blob download.
- Відкрити Markdown note і відобразити relative/root-relative images, які ще не матеріалізовані локально; запитувати тільки потрібні image blobs і кешувати їх за SHA.
- Зберегти original Markdown bytes/text, wiki syntax, aliases, URL-encoded paths і case-sensitive path semantics під час простого відкриття/перегляду.
- Wiki links відкривають правильну note за path/basename rules MD-Editor; backlinks знаходять обидва синтаксиси серед матеріалізованих нотаток. Remote-only notes потребують background indexing, який ще не реалізований.
- Code examples у fenced/inline code не повинні ставати links або images.
- Перевірити note з декількома image references, однаковими назвами в різних папках, пробілами/дужками в назвах і root-relative assets.
- Звичайні зовнішні links/images не повинні перетворюватися на локальні шляхи; зберегти GitNotes поточну політику безпечного зовнішнього image rendering.
- Перевірити вкладення MD-Editor як звичайні repository files окремо від GitNotes note-owned `attachment:UUID`.
- Не робити автоматичної конвертації або переписування source при імпорті, відкритті чи lazy materialization. Rewrite дозволений тільки як наслідок явної rename/move операції та має бути протестований.
- Додати реальні fixture-файли/сценарії, що відтворюють conventions MD-Editor; тести мають перевіряти не тільки parser output, а й відкриття з remote-only manifest/cache.

### 4.4 Межа між legacy reader і native writer

Сумісність із MD-Editor є **односторонньою**. GitNotes має читати підтримувані старі документи та assets, але не повинен відтворювати правила створення/запису MD-Editor.

- Wiki-link Preview/navigation і backlinks parser для матеріалізованих нотаток реалізовані в окремому legacy adapter; remote-only image loading, raw HTML image resolution, GitHub Actions badges і background indexing залишаються відкритими.
- Native GitNotes writer може створювати нові документи за власними правилами, включно з власними metadata/format conventions. MD-Editor не зобов'язаний читати такі файли.
- Не дублювати весь редактор: спільний Markdown rendering/parser можна використовувати там, де семантика збігається; legacy-specific parsing та asset resolution ізолювати.
- Визначати legacy поведінку за вмістом/ознаками документа й repository context, не лише за розширенням `.md`.
- При відкритті legacy файла не переписувати source. При редагуванні та збереженні не втрачати невідомі legacy-конструкції: якщо round-trip без втрат не забезпечується, зберігати оригінальний source або явно блокувати/попереджати про небезпечне перетворення.
- Assets MD-Editor залишаються звичайними файлами repository; не перетворювати їх автоматично на GitNotes note-owned attachments.
- Нові GitNotes файли не повинні отримувати legacy syntax/conventions лише заради зворотної сумісності.

Отже, acceptance перевірки мають охоплювати legacy read/open/edit safety та native creation окремо. Перевіряти сумісність запису GitNotes → MD-Editor не потрібно.
## 5. План переходу

Етапи виконувати послідовно, невеликими перевірюваними змінами. Не починати масовий рефакторинг. Після кожного етапу оновлювати цей документ, `docs/PROJECT_DOCS.md` та за потреби `docs/ARCHITECTURE.md`.

### Етап 0. Зафіксувати контракти та baseline

- [x] Звірити актуальний `main` і повторно прочитати цей документ.
- [x] Побудувати карту викликів підключення, snapshot/blob download, refresh, conflict resolver, Working Tree та commit preparation.
- [x] Визначити Dexie stores/indexes, domain contracts і залежності від локального document.
- [x] Зафіксувати очікувану послідовність GitHub API запитів для connect/open/reopen/refresh/conflict/empty commit; відокремити source-derived очікування від ще не виконаного live capture.
- [x] Уточнити characterization test, який перевіряє, що поточний full downloader запитує blob body кожного файла в порядку дерева.
- [x] Не змінювати runtime поведінку на цьому етапі.

Критерій завершення: карта залежностей і API сценаріїв задокументовані, а поточна поведінка full import зафіксована тестом. Runtime реалізація не змінювалася.

### Етап 1. Remote manifest і дерево без blob bodies

- [x] Визначити manifest contract та відповідальність за snapshot HEAD: `RemoteRepositoryManifest` містить repository ID, branch, HEAD, шляхи, blob SHA, mode, size та класифікацію формату; без blob body і локального document ID.
- [x] Зберігати всі remote paths/SHA/mode/size без завантаження blob content у branch-scoped таблиці `remoteManifests` (schema v12); існуючі `remoteFiles` записи не змінюються. Reader і store не завантажують blob bodies.
- [x] Побудувати VFS/tree view з remote manifest плюс локальних папок/файлів; початкове підключення зберігає metadata tree і не викликає Git Blob endpoint.
- [x] Відокремити remote-only file node від локально матеріалізованого документа: такий VFS file node не має `documentId`, note record або binary Blob.
- [x] Зберегти branch isolation і глобальні вкладки; manifest та VFS nodes scoped до repository workspace ID, який включає branch.
- [x] Перевірити великі дерева: recursive tree може повертати `truncated`; реалізовано контрольований non-recursive traversal за directory tree SHA. Якщо окрема директорія також truncated або malformed, manifest відхиляється, а неповне дерево не приймається.

Критерій завершення: підключення показує повне дерево без викликів Git blob endpoint для всіх файлів.

### Етап 2. Fetch-on-open і локальний кеш

- [x] Відкриття remote-only файла отримує blob за SHA з manifest і створює локальний document/Blob record; матеріалізує існуючий VFS node, не створюючи дубль.
- [x] Перевіряти вміст через immutable blob SHA та очікуваний розмір; повторне відкриття використовує локальний документ і не завантажує blob повторно.
- [x] Запит прив'язаний до repository/branch manifest snapshot; якщо branch HEAD змінився після snapshot, відкрита вкладка додатково проходить наявну перевірку версії файла й explicit local/remote choice.
- [x] Додати per-file loading state (spinner, aria-busy, disabled row), guard від дубльованих запитів та open-sequence захист від race між повільним і новим відкриттям.
- [x] Перед завантаженням файлів понад 50 MiB показувати підтвердження; для понад 100 MiB пояснювати GitHub file-size policy. Поріг відповідає [офіційній документації GitHub про великі файли](https://docs.github.com/repositories/working-with-files/managing-large-files/about-large-files-on-github).
- [x] Зберегти форматний dispatch Markdown/Office/HTML/PDF/image та fallback для інших файлів через чинний binary document handler.
- [x] Додати окремий legacy adapter для MD-Editor wiki links: Preview/navigation, aliases, root/relative/basename resolution і backlinks для матеріалізованих нотаток; source не переписується, code spans/fences пропускаються.
- [ ] Додати lazy resolution remote-only relative/root-relative images і raw HTML `<img>`; repository assets залишаються звичайними файлами.
- [ ] Додати background Markdown indexing за MD-Editor SearchSync pattern, щоб backlinks включали remote-only нотатки без повного синхронного завантаження.
- [ ] Відновлення відкритих вкладок має lazy-load тільки вміст документів, потрібних цим вкладкам.

Критерій завершення: відкриття репозиторію не завантажує blob-и; відкриття файла завантажує тільки його; повторне відкриття з незміненим SHA не робить зайвого blob-запиту.

### Етап 3. Working Tree без повного локального clone

- [ ] Переробити Working Tree як diff між remote manifest і локальним overlay.
- [ ] Незмінений remote file без локального документа має бути clean, а не missing/error.
- [ ] Rename/move unchanged remote file повинні використовувати baseline SHA/mode без завантаження тіла.
- [ ] Delete remote file має бути представлене локальною операцією без завантаження тіла.
- [ ] New local file не повинен вимагати remote baseline.
- [ ] Commit preview має бути повним для add/update/delete/move, не читаючи Blob незмінених файлів.

Критерій завершення: повний Working Tree та preview формуються з metadata + локальних змін; для clean remote-only files немає body fetch.

### Етап 4. Refresh і конфлікти metadata-first

- [ ] Remote refresh спочатку порівнює manifests за SHA/mode/path.
- [ ] Remote-only add може з'явитися в дереві без негайного скачування body.
- [ ] Remote delete прибирає чистий локальний кеш/вузол, але не втрачає локальні dirty/conflict зміни.
- [ ] Remote modification позначає кеш stale або conflict; не завантажувати body до відкриття чи явного прийняття remote-версії.
- [ ] Keep local оновлює базовий remote SHA, зберігаючи локальний вміст і dirty state.
- [ ] Take remote завантажує потрібний blob тільки під час підтвердженої дії.
- [ ] Зберегти перевірку узгодженості snapshot HEAD і stale-branch guard.

Критерій завершення: звичайний refresh не завантажує кожен blob і ніколи не перезаписує локальні зміни автоматично.

### Етап 5. Commit з sparse local cache

- [ ] Commit має отримувати remote HEAD/tree і перевіряти локальний overlay проти baseline.
- [ ] Завантажувати blob тільки для нових або змінених файлів.
- [ ] Для незмінених файлів і rename/move використовувати існуючі blob SHA.
- [ ] Delete представляти tree entry з `sha: null`.
- [ ] Не вимагати локального Blob/document для кожного файлу репозиторію.
- [ ] Зберегти один атомарний Git Data commit, non-force update ref, expected HEAD/CAS, серіалізацію mutation та rate-limit cooldown.
- [ ] Після успіху оновити manifest/baseline; не очищати staged changes до підтвердженого branch update.
- [ ] Unsaved Office/HTML edits мають і далі блокувати Commit до Save.

Критерій завершення: можна змінити один невеликий файл у багатогігабайтному репозиторії та створити commit без завантаження решти його вмісту.

### Етап 6. Пошук, кеш і offline policy

- [ ] Визначити режими пошуку: локальний індекс уже завантажених документів, явна індексація вибраної папки/репозиторію або керований background indexing.
- [ ] Не запускати приховане завантаження всіх текстових файлів під час входу.
- [ ] Відображати межі індексу: які файли проіндексовані, коли оновлені та що пропущено.
- [ ] Визначити кеш-політику: зберігання важливих/відкритих файлів, LRU або інша контрольована eviction strategy, pinned/offline files і поведінка при нестачі IndexedDB quota.
- [ ] Визначити offline semantics: кешовані файли й локальні зміни доступні; remote-only файли без кешу потребують мережі; Commit/refresh потребують мережі.
- [ ] Не видаляти dirty drafts, staged files, attachments або відкриті документи через eviction.

Критерій завершення: користувач розуміє, які дані доступні offline; пошук не порушує lazy-loading контракт.

### Етап 7. Великий репозиторій, обмеження API та безпека

- [ ] Визначити межі допустимого розміру для відкриття одного файла; показувати зрозумілу помилку/попередження до завантаження дуже великих файлів.
- [ ] Перевірити GitHub REST API обмеження для Git Trees, Blobs, rate limits та великих файлів на дату реалізації.
- [ ] Визначити поведінку Git LFS: наразі LFS pointer blob імпортується як звичайний blob; не стверджувати, що LFS object завантажується.
- [ ] Визначити підтримку submodules і symlinks; нині вони відхиляються.
- [ ] Обробити `truncated` tree без втрати файлів.
- [ ] Обмежити паралельність fetch-on-open і поважати rate-limit/cooldown; не запускати неконтрольовані масові запити.
- [ ] Валідувати path, SHA, mode, розмір, MIME та вміст; не довіряти remote metadata як безпечному вводу.

Критерій завершення: визначена й протестована поведінка для великої кількості файлів, великих blobs, LFS, rate limits і часткових помилок.

### Етап 8. Перевірка повного реального сценарію

- [ ] Unit tests: manifest diff, missing local body, stale cache SHA, local overlay, rename/move/delete, commit plan.
- [ ] IndexedDB integration: lazy materialization, restart, cache reuse, quota/error, migration з уже імпортованого full snapshot.
- [ ] Playwright з GitHub API fixtures: tree-only connect, one-file fetch, repeated open cache hit, multi-format open, branch switch, refresh, conflict resolution, commit sparse cache.
- [x] Playwright fixture для MD-Editor `[[path|alias]]`: Preview відкриває існуючу remote note без зміни source; unit tests охоплюють backlinks, root/relative/basename resolution і code examples.
- [x] Playwright fixture для note-relative remote-only Markdown image: fetch рівно одного image blob за manifest SHA, Preview отримує Blob URL, а image зберігається у binaryDocuments/remoteFiles без зміни Markdown source.
- [ ] Playwright fixtures для relative/root images у raw HTML Preview, URL-encoded HTML asset paths і різниці між note-owned GitNotes attachments та repository assets.
- [ ] Real GitHub integration на окремому тестовому репозиторії: connect, tree, open, edit, commit, external remote change, refresh, conflict, resolution.
- [ ] Performance fixture з великою кількістю шляхів і сумарним розміром blobs у гігабайтах (без реального завантаження всіх blobs).
- [ ] Переконатися, що перший екран залежить від розміру metadata tree, а не від сумарного розміру всіх файлів.
- [ ] Усі три CI jobs мають бути зеленими на точному останньому SHA; реальне GitHub тестування фіксувати окремо від mocked CI.

Критерій завершення: реальний сценарій пройшов на окремому тестовому репозиторії; великий fixture не спричиняє повного blob download.

## 6. Інваріанти, які не можна зламати

- Немає автоматичного Commit/Push. Відкриття або відновлення GitHub-вкладки автоматично перевіряє лише активний файл; повний refresh репозиторію залишається явною дією.
- Кожен документ, таб і remote action мають явний repository + branch context.
- Вкладка іншого репозиторію не перемикає активний repository автоматично.
- Локальні dirty зміни не перезаписуються remote refresh.
- Conflict не зникає без явного Keep local / Take remote.
- Commit не використовує force push і перевіряє очікуваний HEAD.
- Один commit для одного підтвердженого набору змін.
- Branch workspaces ізольовані.
- IndexedDB database name `gitnote-local` зберігається; migrations тільки additive та з тестами.
- Note-owned attachments залишаються прив'язаними до нотатки; видалення/eviction не повинно залишати сироти або видаляти attachment-и dirty note.
- Format-specific viewers/editors не повинні знати деталі GitHub transport.
- GitNotes повинен відкривати Markdown-файли та repository assets, створені MD-Editor, без source conversion; wiki links і backlinks повинні зберігати їхню семантику.
- MD-Editor залишається окремим продуктом і не змінюється.

## 7. Відомі ризики та рішення, які ще потрібно уточнити кодом/тестами

1. **Tree truncation:** recursive tree може бути truncated. Реалізовано fallback на контрольований non-recursive traversal; якщо окремий каталог також повертає truncated, завантаження завершується явною помилкою, а неповний manifest не приймається.
2. **Manifest ownership:** наявний `remoteFiles` вже близький до manifest, але його зв'язок з `documentId` треба послабити без втрати існуючих записів.
3. **VFS contract:** поточний file node має посилання на локальний document. Потрібен чіткий remote-only стан без фіктивного порожнього документа.
4. **Rename/move/delete:** логіка зараз покладається на локальні записи; перевірити кожну операцію для remote-only entries та folder subtree.
5. **Commit implementation:** існуючий reuse SHA для move корисний, але всі підготовчі кроки повинні обходитися без локального body clean files.
6. **Refresh/conflict:** не можна просто передати manifest у старий refresh, який очікує body; треба розділити metadata reconciliation і content materialization.
7. **Search:** MD-Editor має background text indexing; це окремий компроміс між повнотою пошуку й швидкістю підключення. Рішення для GitNotes не зафіксоване до окремого вимірювання.
8. **Offline behavior:** не обіцяти повний offline repository; доступні offline лише кешовані документи та локальні staged changes.
9. **GitHub API/large blobs/LFS:** перевірити актуальні офіційні обмеження перед реалізацією; не вигадувати підтримку LFS object storage.
10. **Data migration:** існуючі повні імпорти мають лишитися придатними як кешовані документи. Не видаляти їх при переході; нова схема має бути additive.

## 8. Що вважається успіхом

- Підключення репозиторію не викликає Git Blob endpoint для кожного файла.
- Дерево відображається до завантаження вмісту.
- Відкриття файла завантажує лише потрібний Blob.
- MD-Editor wiki links/backlinks читаються для матеріалізованих нотаток; remote-only backlinks потребують background indexing. Remote image references ще не пройшли acceptance tests.
- Повторне відкриття з тим самим SHA використовує кеш.
- Working Tree, refresh і commit працюють, навіть якщо більшість remote blobs відсутні в IndexedDB.
- Зміни користувача захищені від перезапису.
- Великі репозиторії не вимагають повної локальної копії.
- Документація й CI відображають фактичний стан, а реальний GitHub сценарій перевірено на окремому тестовому репозиторії.

## 9. Журнал перевірок та змін

| Дата | SHA / джерело | Дія | Результат |
|---|---|---|---|
| 2026-12-13 | GitNotes `39221a97c283c5b62ab3785dbaeb46f401b3a79e` | Перевірено loader, client, remote inspection, local workspace storage та docs | Підтверджено повний послідовний blob download під час initial import; remote inspection уже працює за metadata/SHA |
| 2026-12-13 | MD-Editor `main` | Перевірено `js/app.js`, `js/tabs-session.js`, `js/search-sync.js` та GitHub client | Дерево завантажується окремо; файл завантажується при відкритті; SearchSync додатково індексує searchable text у фоні з concurrency 4 |
| 2026-12-13 | GitNotes `70b85f857bce9593fdb85bf2c647e87d36607a35` | Завершено Stage 0 source review; додано characterization assertion у `github-repository-loader.test.ts` | Підтверджені call graph, обов'язковий зв'язок remote baseline з documentId та очікувані API сценарії. Live network capture не виконувався. Runtime без змін |
| 2026-12-13 | MD-Editor + GitNotes `526ad467d94de7e173b49ccf3a85742acee208bc` | Додано interoperability contract | Зафіксовано підтримку repository images, wiki-link syntax/backlinks, source preservation, code fences та різницю між repository assets і GitNotes note-owned attachments. Runtime змін немає |

### Поточний статус станом на 2026-12-20

- Архітектурний напрямок remote-first для GitHub-backed workspaces: **затверджений**; persistent local workspace залишається окремим first-class режимом.
- Етап 0 (контракти та baseline): **завершений**.
- Етап 1 (metadata-only manifest і remote-only VFS tree): **завершений**.
- Етап 2 (fetch-on-open): **частково завершений**. Remote-only Markdown і binary nodes матеріалізуються при відкритті; працюють кешування, per-file loading/race guard і large-file confirmation. Remote-only Markdown images завантажуються за branch-manifest SHA. Задокументовані залишки: relative/root asset resolution у raw HTML Preview та lazy restoration відкритих вкладок.
- Remote-only Working Tree contract (A-07): **завершений**. Remote-only rename/move/delete, branch-scoped path overlays, tombstones, sparse commit, manifest reconciliation і explicit Markdown link rewriting мають unit/E2E coverage. Див. `docs/REMOTE-ONLY-WORKING-TREE-STAGE-7.md` та Stage 4 у `docs/ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md`.
- Explicit safe refresh усе ще може завантажувати повний blob snapshot; це окремий request-count/performance follow-up, а не незавершеність remote-only rename/move/delete.
- Production network/time profiling: **не виконано**.

| 2026-12-13 | GitNotes `a7ecbd65c69702dcb4c334362a9b13083d66facd` | Stage 1: manifest contract and metadata reader | Added a validated metadata-only manifest contract and a GitHub tree reader that makes no blob requests. Unit tests cover metadata mapping and path/mode/size validation. CI run `49062243395` passed Unit tests, Chromium and Production build. |
| 2026-12-13 | GitNotes `59bdd3da6ff8c828abb22f2e38beb95e82911c8b` | Test correction | Aligned the traversal-path assertion with the shared path validator's established error. CI run `49063215308` passed Unit tests, Chromium and Production build. |

| 2026-12-13 | GitNotes `ba06d8ef50907eb3b9cc6232fe065b15644354f7` | Stage 1: manifest persistence | Added additive Dexie schema v12 and a branch-scoped manifest store. CI run `49064096554`: Unit tests and Production build passed; Chromium failed in four tests. Diagnosis and correction are recorded below. |


### CI diagnostic: schema v12 migration and remote-refresh browser tests

CI run `49064096554` on `ba06d8ef50907eb3b9cc6232fe065b15644354f7` passed Unit tests and Production build; Chromium reported 86 passed and 4 failed.

- Two migration tests (schema v6 and schema v1) still asserted native IndexedDB version `110`. Dexie schema v12 correctly opens at native version `120`; the assertions were stale after the new additive schema.
- The v11→v12 migration fixture seeds a note under `github:owner/repo#main`, but the app opens the local workspace by default. The test incorrectly expected that inactive repository note to appear in the active Markdown editor. The migration must be verified through persisted database records, not an unrelated active-tab UI assertion.
- The remote-refresh test used Playwright `fill()` on CodeMirror's contenteditable surface after switching tabs. CI observed the second edit appended to the original text (`# Local second retained# Original second`). The regression test now waits for the expected remote source text, explicitly selects all editor content, inserts the replacement, and asserts the resulting editor text before checking IndexedDB.


| 2026-12-13 | GitNotes `3174f54f906b87168480d3059a7eed50b2669ccd` | Stage 1 and Stage 2: remote-only VFS and fetch-on-open | Initial connection loads metadata only; remote-only nodes materialize one blob on open and reuse the cache. CI run `49067786265` passed Unit tests, Chromium and Production build. |

| 2026-12-13 | GitNotes `4a76556ef517175e83aefe6ff71d907419de3127` | Stage 2: per-file loading and large-file confirmation | Added per-file spinner/aria-busy, duplicate-open guard, latest-open sequence and confirmation before downloading files over 50 MiB. E2E covers cancel-without-blob, concurrent opens and preservation of an unmaterialized file through commit. CI run `49069196149` passed Unit tests, Chromium and Production build. |

| 2026-12-13 | GitNotes `659673b08941d049f2f709c5ae21e5b34fac2881` | CI regression diagnosis | CI run `49069490859` found two E2E issues: the remote-link fixture dropped a linked note from later mocked branch trees, falsely simulating its deletion; the branch-switch test edited a note before its initial remote validation completed, leaving a version-choice dialog over the repository picker. The next test correction retains the linked blob in each branch snapshot and waits for initial validation before editing. |

| 2026-12-13 | GitNotes `cd2f9c49bd519a8de58d53115eee796825aa1124` | E2E fixture correction | Retained the linked remote Markdown file in mocked branch snapshots and waited for initial remote validation before editing in the branch-isolation test. CI run `49070227456` passed Unit tests, Chromium (90 tests) and Production build. |

### Implementation note: manifest-backed VFS and fetch-on-open

- Initial repository connection now calls the metadata-only tree reader and persists the branch manifest; it no longer calls `getBlobBase64` for every path.
- `persistRemoteManifestWorkspace()` atomically persists the manifest and projects remote paths into VFS folders/file nodes. A remote-only file node intentionally has no `documentId` and no corresponding local note or binary record.
- Opening a remote-only node fetches the exact blob SHA from the saved branch manifest. The returned bytes are validated against the manifest size and then materialized into the existing VFS node; the per-document `remoteFiles` baseline is created at that time. Reopening the cached document does not request the blob again.
- Rename/move/delete actions and drag operations are withheld for remote-only files and folders containing them. This is a temporary safety boundary until Stage 3 supports metadata-only local overlays and commit planning.
- Reconnect preserves the previous manifest if the live branch HEAD has advanced. A refresh advances the manifest only when the apply cycle has no local conflicts; materialized `remoteFiles` baselines override their manifest entries during inspection after a partial refresh.
- Explicit safe refresh still downloads the full snapshot at this stage. This is not yet a complete remote-first implementation.


| 2026-12-13 | GitNotes `0d3162294c8ccbaca68af9450557e1931de48ac3` → next main commit | Stage 2: remote-only Markdown image assets | Markdown Preview resolves a repository-relative/root-relative image against the active note's branch manifest, fetches only the exact image blob SHA, validates byte size, and persists the image through the normal binary VFS/cache path. Unit and Chromium regression coverage verify source preservation, lazy single-blob loading and baseline materialization. |

### CI diagnostic: remote Markdown image resolver unit test

- CI run `49075626908` on commit `7c308780b249543f64527a5dcfda046f09731fdf`: Production build passed; Unit tests failed in the new `remote-workspace-image-resolver.test.ts` because the Vitest DOM environment's Blob shim does not implement `arrayBuffer()`. The resolver had already validated the decoded byte length before constructing the Blob. This is a test-environment API mismatch, not evidence of a runtime resolver failure.
- Correction: assert the generated Blob's MIME type and size in the unit test; Chromium additionally verifies the rendered image decodes to its expected 1px width. No production behavior is changed. The new commit must pass all three CI jobs on its exact SHA.


### CI diagnostic: nested remote Markdown image fixture

- CI run `49075746286` on commit `6dafcc7d7456dcb28c3462b6fd3178ee4e2af556`: Unit tests and Production build passed; Chromium reported 90 passed and 1 failed. The new image scenario correctly placed its Markdown source at `docs/README.md` so that `../assets/pixel.png` exercises parent-relative resolution, but the test searched for `README.md` before expanding the `docs` folder. The file-tree UI keeps folders collapsed by default, so the locator could not find the nested file; the scenario failed before opening Markdown or requesting either blob. This is a fixture-navigation defect, not evidence of an image-loader regression.
- Correction: explicitly assert and expand the `docs` folder before locating/opening `README.md`. Keep the assertion that initial connection makes no blob requests, then verify the exact README and image blob requests and cached binary baseline. Do not loosen selectors or change application behavior. The correction commit must pass Unit tests, Chromium and Production build on its exact SHA.
