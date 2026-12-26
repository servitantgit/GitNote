import { useState } from 'react';
import { AlertTriangle, ArrowRight, BookOpen, FileText, GitBranch, Github, HardDrive, Link2, LockKeyhole, Search, ShieldCheck, Smartphone } from 'lucide-react';
import { SESSION_ENDED_NOTICE_KEY } from '../../shared/unsaved-work';
import { BrandMark } from '../../shared/BrandMark';
import { chooseLocalWorkspace } from '../../app/entry-choice';
import './landing-page.css';

interface LandingPageProps {
  githubAuthorized: boolean;
}

export function LandingPage({ githubAuthorized }: LandingPageProps) {
  const primaryHref = githubAuthorized ? '/app' : '/auth/login';
  const [sessionEnded] = useState(() => {
    try {
      const ended = window.sessionStorage.getItem(SESSION_ENDED_NOTICE_KEY) === 'true';
      if (ended) window.sessionStorage.removeItem(SESSION_ENDED_NOTICE_KEY);
      return ended;
    } catch {
      return false;
    }
  });

  return (
    <main className="landing-page">
      <header className="landing-header">
        <a className="landing-brand" href="/" aria-label="GitNotes, головна">
          <BrandMark className="landing-brand-mark" />
          <span>GitNotes</span>
        </a>
        <nav className="landing-nav" aria-label="Головна навігація">
          <a href="#possibilities">Можливості</a>
          <a href="#workflow">Як це працює</a>
        </nav>
        <a className="landing-header-login" href={primaryHref}>
          {githubAuthorized ? 'Відкрити простір' : 'Увійти'}
          <ArrowRight size={16} />
        </a>
      </header>

      <section className="landing-hero">
        <div className="landing-copy">
          <div className="landing-eyebrow"><span />Особистий простір для ваших файлів</div>
          <h1>Нотатки й документи. <span>Під вашим контролем.</span></h1>
          <p className="landing-lead">
            Markdown-нотатки й Office-документи насамперед у ваших GitHub-репозиторіях; локальний простір є додатковим варіантом у цьому браузері.
            Повнотекстовий пошук, посилання між нотатками й явні коміти — без вендорного замкнення.
          </p>

          {sessionEnded && (
            <div className="landing-auth-success" role="alert">
              <AlertTriangle size={19} />
              <span><strong>Сесію GitHub завершено.</strong> Зміни, ще не збережені на GitHub, збережено в цьому браузері — увійдіть знову, щоб продовжити з того самого місця.</span>
            </div>
          )}
          {githubAuthorized ? (
            <div className="landing-auth-success" role="status">
              <ShieldCheck size={19} />
              <span><strong>GitHub авторизовано.</strong> Відкрийте робочий простір, щоб обрати репозиторій і гілку.</span>
            </div>
          ) : (
            <p className="landing-github-note">Увійдіть через GitHub, щоб підключити власний репозиторій. Без акаунта доступний додатковий локальний простір; його файли залишаються тільки в цьому браузері на цьому пристрої.</p>
          )}

          <div className="landing-actions">
            <a className="landing-primary-action" href={primaryHref}>
              {githubAuthorized ? <ArrowRight size={18} /> : <Github size={18} />}
              {githubAuthorized ? 'Перейти до робочого простору' : 'Увійти через GitHub'}
            </a>
            {!githubAuthorized && <a className="landing-secondary-action" href="/app" onClick={() => chooseLocalWorkspace()}><HardDrive size={18} />Відкрити локальний простір</a>}
            <a className="landing-secondary-action" href="#workflow">Як це працює</a>
          </div>
          <div className="landing-trust-line"><LockKeyhole size={14} /> Локальні зміни живуть у браузері. Коміт у GitHub — тільки явною дією, автоматичних комітів немає.</div>
        </div>

        <div className="landing-preview" aria-label="Приклад інтерфейсу GitNotes">
          <div className="landing-preview-window">
            <div className="landing-preview-top">
              <div className="landing-preview-brand"><BrandMark className="landing-preview-brand-mark" /> GitNotes</div>
              <div className="landing-preview-dots"><i /><i /><i /></div>
            </div>
            <div className="landing-preview-body">
              <aside className="landing-preview-sidebar">
                <div className="landing-preview-side-title">РОБОЧИЙ ПРОСТІР</div>
                <div className="landing-preview-folder"><span>▾</span> Мої нотатки</div>
                <div className="landing-preview-file active"><FileText size={14} /> Ідеї проєкту</div>
                <div className="landing-preview-file"><FileText size={14} /> План на тиждень</div>
                <div className="landing-preview-folder"><span>▸</span> Документи</div>
                <div className="landing-preview-file"><span className="landing-preview-doc-icon">W</span> Пропозиція.docx</div>
                <div className="landing-preview-file"><span className="landing-preview-doc-icon sheet">X</span> Бюджет.xlsx</div>
              </aside>
              <div className="landing-preview-document">
                <div className="landing-preview-tabs"><span className="selected">Ідеї проєкту</span><span>План на тиждень</span></div>
                <div className="landing-preview-content">
                  <div className="landing-preview-breadcrumb">Мої нотатки / Особисте</div>
                  <div className="landing-preview-heading">Ідеї проєкту</div>
                  <div className="landing-preview-line long" />
                  <div className="landing-preview-line medium" />
                  <div className="landing-preview-section">Основні напрямки</div>
                  <div className="landing-preview-bullet"><i /> Нотатки та сторінки</div>
                  <div className="landing-preview-bullet"><i /> Робота з документами</div>
                  <div className="landing-preview-bullet"><i /> Контроль версій</div>
                  <div className="landing-preview-callout"><GitBranch size={15} /> Власний GitHub-репозиторій</div>
                </div>
              </div>
            </div>
            <div className="landing-preview-footer"><span>Source&nbsp;&nbsp; Live&nbsp;&nbsp; Preview</span></div>
          </div>
          <div className="landing-preview-caption"><span>Ваш простір</span><span>Без зайвого шуму</span></div>
        </div>
      </section>

      <section className="landing-features" id="possibilities">
        <div className="landing-section-heading">
          <span>ОДИН ПРОСТІР</span>
          <h2>Усе потрібне для щоденної роботи</h2>
        </div>
        <div className="landing-feature-grid">
          <article className="landing-feature">
            <div className="landing-feature-icon"><BookOpen size={19} /></div>
            <h3>Нотатки й сторінки</h3>
            <p>Створюйте нотатки, структуруйте їх у папках і швидко знаходьте потрібне через пошук.</p>
          </article>
          <article className="landing-feature">
            <div className="landing-feature-icon"><FileText size={19} /></div>
            <h3>Різні формати</h3>
            <p>Працюйте з Markdown, Word, Excel, PowerPoint, PDF, HTML, TXT, CSV, кодом і текстовими конфігами в одному робочому просторі.</p>
          </article>
          <article className="landing-feature">
            <div className="landing-feature-icon"><HardDrive size={19} /></div>
            <h3>Локальне збереження</h3>
            <p>Редагування та звичайні файлові операції зберігаються у браузері й не створюють комітів.</p>
          </article>
          <article className="landing-feature">
            <div className="landing-feature-icon"><Search size={19} /></div>
            <h3>Пошук по всьому</h3>
            <p>Повнотекстовий пошук за вмістом, назвами й шляхами — включно з файлами репозиторію, які ви ще не відкривали.</p>
          </article>
          <article className="landing-feature">
            <div className="landing-feature-icon"><Link2 size={19} /></div>
            <h3>Посилання, що не ламаються</h3>
            <p>Wiki-посилання, backlinks і індекс залежностей: перейменування й переміщення оновлюють посилання у всьому просторі.</p>
          </article>
          <article className="landing-feature">
            <div className="landing-feature-icon"><Smartphone size={19} /></div>
            <h3>Встановлюється як застосунок</h3>
            <p>PWA для телефона й комп’ютера: GitHub-простір відкривається першим після входу, додатковий локальний простір після явного вибору працює офлайн, вкладки синхронізуються між вікнами браузера.</p>
          </article>
        </div>
      </section>

      <section className="landing-workflow" id="workflow">
        <div>
          <span className="landing-section-kicker">ПРОЗОРО І ПЕРЕДБАЧУВАНО</span>
          <h2>Ваші файли залишаються вашими</h2>
          <p>GitNotes поєднує робочий кеш браузера з вашими GitHub-репозиторіями: файли лишаються звичайним Markdown у вашому Git, з повною історією. Токен ніколи не потрапляє в URL — авторизація йде через PKCE та одноразову передачу.</p>
        </div>
        <div className="landing-workflow-steps">
          <div><span>01</span><p><strong>Увійдіть через GitHub</strong><small>GitHub-репозиторій є основним простором після входу. Додатковий локальний простір не потребує акаунта й відкривається лише свідомо. OAuth із PKCE; токен не світиться в адресі.</small></p></div>
          <div><span>02</span><p><strong>Оберіть або створіть репозиторій</strong><small>Вкажіть наявний GitHub-репозиторій і гілку або створіть новий приватний просто в GitNotes.</small></p></div>
          <div><span>03</span><p><strong>Працюйте з файлами</strong><small>Редагуйте, шукайте, переглядайте Working Tree і комітьте явно.</small></p></div>
        </div>
      </section>

      <footer className="landing-footer">
        <a className="landing-brand" href="/"><BrandMark className="landing-brand-mark" /><span>GitNotes</span></a>
        <span>Особистий простір для нотаток і документів.</span>
      </footer>
    </main>
  );
}
