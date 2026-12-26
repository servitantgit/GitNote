import { AlertTriangle, Github, HardDrive, LockKeyhole } from 'lucide-react';
import { BrandMark } from '../../shared/BrandMark';
import './entry-gate.css';

interface EntryGateProps {
  sessionEnded: boolean;
  onOpenLocal: () => void;
}

export function EntryGate({ sessionEnded, onOpenLocal }: EntryGateProps) {
  return (
    <main className="entry-gate">
      <section className="entry-gate-card" aria-labelledby="entry-gate-title">
        <a className="entry-gate-brand" href="/" aria-label="GitNotes, головна">
          <BrandMark className="entry-gate-brand-mark" />
          <span>GitNotes</span>
        </a>

        <h1 id="entry-gate-title">Увійдіть до GitNotes</h1>
        <p className="entry-gate-lead">
          Основний простір — ваші GitHub-репозиторії. Локальний простір доступний як додатковий варіант без акаунта.
        </p>

        {sessionEnded && (
          <div className="entry-gate-session-ended" role="alert">
            <AlertTriangle size={19} aria-hidden="true" />
            <span>
              <strong>Сесію GitHub завершено.</strong>{' '}
              Локальні файли й зміни, ще не збережені на GitHub, залишилися в цьому браузері. Увійдіть знову тим самим акаунтом, щоб продовжити з того самого місця.
            </span>
          </div>
        )}

        <div className="entry-gate-actions">
          <a className="entry-gate-primary" href="/auth/login">
            <Github size={19} aria-hidden="true" />
            Увійти через GitHub
          </a>
          <button className="entry-gate-secondary" type="button" onClick={onOpenLocal}>
            <HardDrive size={19} aria-hidden="true" />
            Відкрити локальний простір
          </button>
        </div>

        <p className="entry-gate-local-note">
          <LockKeyhole size={15} aria-hidden="true" />
          <span>Локальні файли залишаються тільки в цьому браузері на цьому пристрої й не синхронізуються з GitHub.</span>
        </p>
      </section>
    </main>
  );
}
