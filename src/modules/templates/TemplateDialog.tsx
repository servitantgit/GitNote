import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { FilePlus2, Trash2, X } from 'lucide-react';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import { findWorkspaceNameCollision } from '../../core/domain/workspace-file-system';
import {
  BUILT_IN_TEMPLATES,
  deleteCustomTemplate,
  listCustomTemplates,
  templateFileName,
  type DocumentTemplate,
} from './document-templates';
import '../workspace/workspace-action-dialog.css';
import './template-dialog.css';

interface Props {
  folderPath: string;
  siblingNames: readonly string[];
  onCreate: (template: DocumentTemplate, fileName: string) => Promise<void>;
  onClose: () => void;
}

export function TemplateDialog({ folderPath, siblingNames, onCreate, onClose }: Props) {
  const dialogRef = useModalDialog<HTMLElement>();
  const [custom, setCustom] = useState<DocumentTemplate[]>([]);
  const [selectedId, setSelectedId] = useState(BUILT_IN_TEMPLATES[0].id);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  useEffect(() => {
    void listCustomTemplates().then(setCustom).catch(() => setError('Не вдалося прочитати власні шаблони з цього браузера.'));
  }, []);

  const templates = useMemo(() => [...BUILT_IN_TEMPLATES, ...custom], [custom]);
  const selected = templates.find(template => template.id === selectedId) ?? BUILT_IN_TEMPLATES[0];
  const preview = useMemo(() => {
    try {
      const fileName = templateFileName(selected, name || selected.name);
      const collision = findWorkspaceNameCollision(fileName, siblingNames);
      return {
        fileName,
        error: collision
          ? collision === fileName
            ? `У цій папці вже є «${fileName}». Виберіть іншу назву.`
            : `У цій папці вже є «${collision}». Назви, що відрізняються лише регістром літер або формою Unicode, вважаються однаковими.`
          : '',
      };
    } catch (caught) {
      return { fileName: '', error: caught instanceof Error ? caught.message : 'Назва неприпустима.' };
    }
  }, [name, selected, siblingNames]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (preview.error || !preview.fileName) { setError(preview.error); return; }
    setWorking(true); setError('');
    try {
      await onCreate(selected, preview.fileName);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не вдалося створити документ із шаблону.');
    } finally { setWorking(false); }
  };
  const backdrop = (event: MouseEvent<HTMLDivElement>) => { if (event.target === event.currentTarget) onClose(); };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  };

  return (
    <div className="workspace-action-backdrop" onMouseDown={backdrop} onKeyDown={keyDown}>
      <section ref={dialogRef} className="workspace-action-dialog template-dialog" role="dialog" aria-modal="true" aria-labelledby="template-title" tabIndex={-1}>
        <header className="workspace-action-header">
          <div><FilePlus2 size={18} /><h2 id="template-title">Створити з шаблону</h2></div>
          <button type="button" className="icon-button" aria-label="Закрити шаблони" onClick={onClose}><X size={17} /></button>
        </header>
        <form className="workspace-action-form" onSubmit={submit}>
          <p className="template-location">Розташування: {folderPath || 'Корінь робочого простору'}</p>
          <div className="template-list" role="radiogroup" aria-label="Шаблон">
            {templates.map(template => (
              <div className="template-option" key={template.id}>
                <label>
                  <input type="radio" name="document-template" checked={selected.id === template.id} onChange={() => setSelectedId(template.id)} />
                  <span><strong>{template.name}</strong><small>{template.description} · {template.extension}</small></span>
                </label>
                {template.custom && (
                  <button type="button" className="icon-button" aria-label={`Видалити шаблон ${template.name}`} onClick={async () => {
                    try {
                      setCustom(await deleteCustomTemplate(template.id));
                      if (selectedId === template.id) setSelectedId(BUILT_IN_TEMPLATES[0].id);
                    } catch { setError('Не вдалося видалити шаблон.'); }
                  }}><Trash2 size={15} /></button>
                )}
              </div>
            ))}
          </div>
          <p className="template-note">Власні шаблони зберігаються лише в цьому браузері на цьому пристрої й не додаються до GitHub-репозиторію.</p>
          <label htmlFor="template-file-name">Назва документа</label>
          <input id="template-file-name" value={name} onChange={event => setName(event.target.value)} placeholder={selected.name} autoFocus />
          {preview.fileName && <p className="workspace-rename-preview">Буде створено: <strong>{folderPath ? `${folderPath}/` : ''}{preview.fileName}</strong></p>}
          {(error || (name && preview.error)) && <p className="workspace-rename-error" role="alert">{error || preview.error}</p>}
          <div className="workspace-action-footer">
            <button type="button" className="secondary" onClick={onClose}>Скасувати</button>
            <button type="submit" className="primary" disabled={working || Boolean(preview.error)}>{working ? 'Створення…' : 'Створити'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
