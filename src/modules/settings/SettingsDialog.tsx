import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Download, RotateCcw, Settings, X } from 'lucide-react';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import type { AppPreferences } from './preferences';
import './settings.css';

interface Props {
  preferences: AppPreferences;
  onChange: (preferences: AppPreferences) => void;
  onReset: () => void;
  onDownloadLocalBackup: () => Promise<string>;
  onClose: () => void;
}

type BooleanPreference =
  | 'lineWrapping'
  | 'lineNumbers'
  | 'spellcheck'
  | 'backgroundSearchIndexing'
  | 'outlineOpenByDefault'
  | 'minimapOpenByDefault'
  | 'restoreTabs'
  | 'rememberSidebarState';

export function SettingsDialog({ preferences, onChange, onReset, onDownloadLocalBackup, onClose }: Props) {
  const dialogRef = useModalDialog<HTMLElement>();
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [backupState, setBackupState] = useState<'idle' | 'working'>('idle');
  const [backupMessage, setBackupMessage] = useState('');
  const [backupError, setBackupError] = useState('');

  function update<K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) {
    onChange({ ...preferences, [key]: value });
  }
  const checkbox = (key: BooleanPreference, label: string) => (
    <label className="settings-check" key={key}>
      <input type="checkbox" checked={preferences[key]} onChange={event => update(key, event.target.checked)} />
      <span>{label}</span>
    </label>
  );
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
    <div className="settings-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={handleKeyDown}>
      <section ref={dialogRef} className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1}>
        <header className="settings-header">
          <div><Settings size={18} /><h2 id="settings-title">Налаштування</h2></div>
          <button type="button" className="icon-button" aria-label="Закрити налаштування" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="settings-body">
          <section className="settings-section" aria-labelledby="settings-appearance">
            <h3 id="settings-appearance">Оформлення</h3>
            <label className="settings-field"><span>Тема інтерфейсу</span>
              <select aria-label="Тема інтерфейсу" value={preferences.theme} onChange={event => update('theme', event.target.value as AppPreferences['theme'])}>
                <option value="system">Як у системі</option><option value="light">Світла</option><option value="dark">Темна</option><option value="black">Black (OLED)</option>
              </select>
            </label>
            <label className="settings-field"><span>Щільність інтерфейсу</span>
              <select aria-label="Щільність інтерфейсу" value={preferences.density} onChange={event => update('density', event.target.value as AppPreferences['density'])}>
                <option value="comfortable">Звичайна</option><option value="compact">Компактна</option>
              </select>
            </label>
          </section>

          <section className="settings-section" aria-labelledby="settings-editor">
            <h3 id="settings-editor">Редактор</h3>
            <label className="settings-field"><span>Розмір шрифту редактора</span>
              <select aria-label="Розмір шрифту редактора" value={String(preferences.editorFontSize)} onChange={event => update('editorFontSize', Number(event.target.value))}>
                {[12,13,14,15,16,17,18].map(size => <option key={size} value={size}>{size} px</option>)}
              </select>
            </label>
            <label className="settings-field"><span>Відступ клавішею Tab</span>
              <select aria-label="Відступ клавішею Tab" value={preferences.indentationStyle} onChange={event => update('indentationStyle', event.target.value as AppPreferences['indentationStyle'])}>
                <option value="tabs">Табуляція</option><option value="spaces">Пробіли</option>
              </select>
            </label>
            <label className="settings-field"><span>Ширина табуляції</span>
              <select aria-label="Ширина табуляції" value={String(preferences.tabWidth)} onChange={event => update('tabWidth', Number(event.target.value))}>
                {[2,3,4,8].map(size => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            {checkbox('lineWrapping', 'Переносити довгі рядки')}
            {checkbox('lineNumbers', 'Показувати номери рядків')}
            {checkbox('spellcheck', 'Перевіряти правопис')}
            <p className="settings-note">Ці параметри діють у Markdown і текстових файлах: TXT, CSV, коді, dotfiles та конфігах. Уже наявний текст не переформатовується.</p>
          </section>

          <section className="settings-section" aria-labelledby="settings-markdown">
            <h3 id="settings-markdown">Markdown</h3>
            <label className="settings-field"><span>Режим за замовчуванням</span>
              <select aria-label="Режим Markdown за замовчуванням" value={preferences.defaultMode} onChange={event => update('defaultMode', event.target.value as AppPreferences['defaultMode'])}>
                <option value="source">Source</option><option value="live">Live</option><option value="preview">Preview</option>
              </select>
            </label>
            {checkbox('outlineOpenByDefault', 'Автоматично відкривати зміст')}
            {checkbox('minimapOpenByDefault', 'Автоматично відкривати мінімапу')}
          </section>

          <section className="settings-section" aria-labelledby="settings-search">
            <h3 id="settings-search">Пошук</h3>
            {checkbox('backgroundSearchIndexing', 'Індексувати невідкриті файли GitHub у фоні')}
            <p className="settings-note">Якщо вимкнено, GitNotes не завантажує вміст невідкритих файлів сам. Пошук усе одно зможе знайти їх, але тоді завантажить та проіндексує вміст під час пошуку. Уже готовий пошуковий кеш не видаляється.</p>
          </section>

          <section className="settings-section" aria-labelledby="settings-workspace">
            <h3 id="settings-workspace">Робочий простір</h3>
            {checkbox('restoreTabs', 'Відновлювати відкриті вкладки після запуску')}
            {checkbox('rememberSidebarState', 'Запам’ятовувати стан бічної панелі')}
            <p className="settings-note">Якщо відновлення вкладок вимкнене, документи залишаються у сховищі, але попередні вкладки не відкриваються автоматично.</p>
          </section>

          <section className="settings-section" aria-labelledby="settings-local-backup">
            <h3 id="settings-local-backup">Локальний робочий простір</h3>
            <p className="settings-note">Завантажте всі локальні файли, папки й вкладення одним ZIP-архівом. GitHub-робочі простори, налаштування й токени до архіву не входять. Якщо в локальному просторі є .env чи інші секрети, вони теж потраплять до ZIP — зберігайте архів обережно.</p>
            <button type="button" className="settings-reset-button" disabled={backupState === 'working'} onClick={async () => {
              setBackupState('working'); setBackupMessage(''); setBackupError('');
              try { setBackupMessage(await onDownloadLocalBackup()); }
              catch (error) { setBackupError(error instanceof Error ? error.message : 'Не вдалося створити резервну копію.'); }
              finally { setBackupState('idle'); }
            }}><Download size={15} />{backupState === 'working' ? 'Створення архіву…' : 'Завантажити резервну копію (.zip)'}</button>
            {backupMessage && <p className="settings-note" role="status">{backupMessage}</p>}
            {backupError && <p className="settings-note" role="alert">{backupError}</p>}
          </section>

          <section className="settings-section settings-reset" aria-labelledby="settings-reset">
            <h3 id="settings-reset">Скидання</h3>
            {!confirmingReset ? (
              <button type="button" className="settings-reset-button" onClick={() => setConfirmingReset(true)}>
                <RotateCcw size={15} />Скинути налаштування
              </button>
            ) : (
              <div className="settings-reset-confirmation" role="group" aria-label="Підтвердження скидання налаштувань">
                <p>Повернути всі параметри до значень за замовчуванням? Документи, робочий простір і пошуковий кеш не видаляються.</p>
                <div>
                  <button type="button" className="settings-reset-button danger" onClick={() => {
                    onReset();
                    setConfirmingReset(false);
                  }}>Так, скинути</button>
                  <button type="button" className="settings-reset-button" onClick={() => setConfirmingReset(false)}>Скасувати</button>
                </div>
              </div>
            )}
          </section>
        </div>
      </section>
    </div>
  );
}
