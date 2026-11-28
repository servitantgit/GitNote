import { Link2 } from 'lucide-react';
import type { BacklinkItem } from './backlinks';

interface Props {
  items: BacklinkItem[];
  onOpen: (documentId: string) => void;
}

export function Backlinks({ items, onOpen }: Props) {
  return (
    <nav className="editor-backlinks" aria-label="Зворотні посилання">
      <div className="editor-backlinks-heading"><Link2 size={15} /><span>Посилання на цю нотатку</span></div>
      {items.length === 0
        ? <p className="editor-backlinks-empty">Інші нотатки ще не посилаються сюди</p>
        : <ul>
          {items.map(item => (
            <li key={item.id}>
              <button type="button" title={item.path} onClick={() => onOpen(item.id)}>
                <span>{item.title}</span>
                <small>{item.path}</small>
              </button>
            </li>
          ))}
        </ul>}
    </nav>
  );
}
