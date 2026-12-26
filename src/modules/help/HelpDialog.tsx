import { type KeyboardEvent, type MouseEvent } from 'react';
import { BookOpen, Keyboard, X } from 'lucide-react';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import './help.css';

interface Props {
  onClose: () => void;
}

export function HelpDialog({ onClose }: Props) {
  const dialogRef = useModalDialog<HTMLElement>();
  const closeOnBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <div className="help-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={handleKeyDown}>
      <section ref={dialogRef} className="help-dialog" role="dialog" aria-modal="true" aria-labelledby="help-title" tabIndex={-1}>
        <header className="help-header">
          <div><BookOpen size={18} /><h2 id="help-title">Довідка GitNotes</h2></div>
          <button type="button" className="icon-button" aria-label="Закрити довідку" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="help-body">
          <section className="help-section">
            <h3>Робочий простір</h3>
            <p>Після входу через GitHub GitNotes відкриває останній підключений GitHub-репозиторій; якщо репозиторію ще немає, відкривається вибір або створення репозиторію. Локальний простір є додатковим: він з’являється без входу або лише коли ви свідомо обираєте його у списку репозиторіїв чи відкриваєте його вкладку. Незмінені й уже збережені в браузері локальні нотатки не вважаються незбереженими під час дій із GitHub-акаунтом.</p>
            <p>Створюйте нотатки Markdown або порожні документи Word, Excel і PowerPoint через меню створення. Виберіть папку в дереві файлів, щоб створювати або імпортувати документи саме до неї.</p>
            <p>Файли й папки можна перейменовувати, переміщувати та видаляти через меню <strong>⋯</strong> біля елемента. Під час перейменування файла розширення на кшталт .docx показано окремо й не змінюється; змінити тип файла можна лише через явну дію «Змінити розширення» з попередженням. «Перемістити…» відкриває окреме вікно з пошуком папки та кінцевим шляхом; перетягування на папку або в корінь дерева теж працює.</p>
          </section>
          <section className="help-section">
            <h3>Режими Markdown</h3>
            <dl className="help-modes">
              <div><dt>Source</dt><dd>Редагування Markdown-тексту.</dd></div>
              <div><dt>Live</dt><dd>Редагування Source і перегляд результату поруч із синхронізованою прокруткою.</dd></div>
              <div><dt>Preview</dt><dd>Перегляд відформатованої нотатки без редагування.</dd></div>
            </dl>
          </section>
          <section className="help-section">
            <h3>Налаштування</h3>
            <p>Розмір шрифту, переноси, номери рядків, Tab/пробіли, ширина табуляції та перевірка правопису діють і в Markdown, і в текстових файлах. Режим Source/Live/Preview, зміст і мінімапа стосуються лише Markdown.</p>
            <p>Фонове індексування невідкритих файлів GitHub можна вимкнути: тоді їхній вміст завантажиться лише під час явного пошуку. Скидання налаштувань не видаляє документи, робочий простір чи пошуковий кеш.</p>
          </section>
          <section className="help-section">
            <h3><Keyboard size={14} /> Клавіатурні скорочення</h3>
            <dl className="help-shortcuts">
              <div><dt><kbd>Ctrl</kbd> + <kbd>F</kbd></dt><dd>Пошук і заміна в поточній нотатці.</dd></div>
              <div><dt><kbd>Ctrl</kbd> + <kbd>K</kbd></dt><dd>Вставити посилання.</dd></div>
              <div><dt><kbd>Ctrl</kbd> + <kbd>B</kbd></dt><dd>Напівжирний текст.</dd></div>
              <div><dt><kbd>Ctrl</kbd> + <kbd>I</kbd></dt><dd>Курсив.</dd></div>
              <div><dt><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd></dt><dd>Закреслений текст.</dd></div>
            </dl>
            <p className="help-note">У macOS замість Ctrl використовуйте ⌘ Command.</p>
          </section>
          <section className="help-section">
            <h3>Документи та збереження</h3>
            <p>DOCX, XLSX, PPTX, TXT, CSV, код, dotfiles (.gitignore та інші) і текстові конфіги (JSON, YAML, TOML, INI, XML) можна редагувати як звичайний текст, без підсвітки синтаксису. PDF та зображення відкриваються для перегляду. HTML має редактор джерела й ізольований інтерактивний перегляд.</p>
            <p>Для підключеного GitHub-репозиторію локальні додавання, редагування, переміщення та видалення відображаються на вкладці <strong>Git</strong>. Збереження на GitHub записує всі поточні зміни одним комітом у вибрану гілку. Історія комітів доступна окремо на вкладці <strong>Історія</strong>.</p>
            <p>Якщо той самий документ змінено або видалено в іншому вікні GitNotes, старе вікно не перезапише новішу версію мовчки: з’явиться порівняння версій і вибір — залишити вашу, взяти версію з іншого вікна або вирішити пізніше. Поки вибір не зроблено, ваша версія існує тільки в цьому вікні.</p>
            <p>Незбережені правки відкритого документа (Office, HTML, TXT, CSV та інші) захищені: браузер попередить перед закриттям або перезавантаженням вкладки, оновлення застосунку не перезавантажить сторінку саме, а вкладка Git показує такий документ і рахує його у бейджі — «Усе збережено на GitHub» не з’явиться, доки він не збережений. Якщо сесія GitHub завершиться посеред роботи, GitNotes спершу збереже відкриті правки в цьому браузері й пояснить це на сторінці входу.</p>
            <p className="help-note">GitNotes автоматично перевіряє активну гілку GitHub під час відкриття, повернення у вкладку, відновлення мережі та раз на хвилину, поки застосунок видимий. Нові папки й файли з іншого пристрою з’являються без виходу з акаунта, чисті локальні копії оновлюються, а перетин із вашими незбереженими змінами показується як конфлікт і нічого не перезаписує мовчки. Кнопка «Перевірити GitHub» лишається для ручної перевірки й лише показує відмінності.</p>
            <p>Вкладення нотаток зберігаються лише в цьому браузері й на GitHub не потрапляють: діалог вкладень GitHub-нотатки попереджає про це, а перед збереженням на GitHub GitNotes покаже список нотаток і вкладень, посилання на які там не працюватимуть. Файли, схожі на секрети (.env, .npmrc, .netrc, .envrc, ключі, вміст .git), не імпортуються мовчки у GitHub-простір: з’явиться поіменний список із вибором пропустити, імпортувати свідомо або скасувати, а перед комітом попередження повториться з видимістю репозиторію. .env.example та подібні зразки не попереджають. У локальному просторі такі файли лише називаються в повідомленні, бо нікуди не надсилаються.</p>
          </section>
        </div>
      </section>
    </div>
  );
}
