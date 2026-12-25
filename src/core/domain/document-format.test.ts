import { describe, expect, it } from 'vitest';
import { detectDocumentFormat, isSensitivePlainTextFileName } from './document-format';

describe('detectDocumentFormat', () => {
  it.each([
    ['notes/Plan.MD', '', 'markdown'],
    ['report.docx', 'application/octet-stream', 'docx'],
    ['budget.xlsx', '', 'xlsx'],
    ['slides.pptx', '', 'pptx'],
    ['manual.pdf', 'application/octet-stream', 'pdf'],
    ['page.html', '', 'html'],
    ['data.csv', 'text/plain', 'csv'],
    ['photo.jpeg', '', 'image'],
    ['voice.m4a', '', 'audio'],
    ['clip.webm', '', 'video'],
    ['backup.tar.gz', '', 'archive'],
  ])('detects %s', (fileName, mimeType, expected) => {
    expect(detectDocumentFormat(fileName, mimeType).id).toBe(expected);
  });

  it('uses MIME type when the extension is missing', () => {
    expect(detectDocumentFormat('download', 'application/pdf').id).toBe('pdf');
  });

  it('normalizes MIME parameters and case', () => {
    expect(detectDocumentFormat('download', 'Text/HTML; charset=utf-8').id).toBe('html');
  });

  it('prefers a recognized extension over a conflicting MIME type', () => {
    expect(detectDocumentFormat('report.docx', 'text/plain').id).toBe('docx');
  });

  it('does not treat a dotfile as an extension', () => {
    const result = detectDocumentFormat('.gitignore', 'text/plain');
    expect(result.id).toBe('text');
    expect(result.extension).toBeNull();
  });

  it.each([
    '.gitignore', '.gitattributes', '.gitmodules', '.dockerignore',
    '.editorconfig', '.npmrc', '.nvmrc', '.env', '.env.local', '.env.example',
    'Dockerfile', 'Makefile', 'LICENSE',
    'config.json', 'tsconfig.jsonc', 'ci.yaml', 'ci.yml', 'pyproject.toml',
    'app.ini', 'app.cfg', 'nginx.conf', 'app.properties', 'pom.xml',
    // Code, dotfiles, lockfiles and text documents from the obvious batch.
    'src/app.ts', 'src/App.tsx', 'main.py', 'deploy.sh', 'style.css',
    'query.sql', 'Main.java', 'lib.rs', 'main.go', 'Component.vue',
    '.gitconfig', '.npmignore', '.prettierrc', '.bashrc', '.vimrc',
    'Gemfile', 'Procfile', 'Jenkinsfile', 'yarn.lock', 'Cargo.lock',
    'README.rst', 'guide.adoc', 'subs.srt', 'subs.vtt', 'fix.diff',
    'fix.patch', 'server.log', 'notes.text',
  ])('detects plain-text config file %s without MIME metadata', fileName => {
    expect(detectDocumentFormat(fileName).id).toBe('text');
    expect(detectDocumentFormat(`repo/${fileName}`, 'application/octet-stream').id).toBe('text');
  });

  it('marks secret-bearing plain text so search never indexes it', () => {
    expect(isSensitivePlainTextFileName('.env')).toBe(true);
    expect(isSensitivePlainTextFileName('repo/.env.local')).toBe(true);
    expect(isSensitivePlainTextFileName('.npmrc')).toBe(true);
    expect(isSensitivePlainTextFileName('.envrc')).toBe(true);
    expect(isSensitivePlainTextFileName('.netrc')).toBe(true);
    expect(isSensitivePlainTextFileName('.pypirc')).toBe(true);
    expect(isSensitivePlainTextFileName('.env.example')).toBe(false);
    expect(isSensitivePlainTextFileName('.gitignore')).toBe(false);
    expect(isSensitivePlainTextFileName('config.json')).toBe(false);
    expect(isSensitivePlainTextFileName('prod.env')).toBe(true);
    expect(isSensitivePlainTextFileName('.git/config')).toBe(true);
  });

  it('returns unknown for unsupported files', () => {
    expect(detectDocumentFormat('database.sqlite').id).toBe('unknown');
    // Secret material is not pulled into the text editor by this batch.
    expect(detectDocumentFormat('private.pem').id).toBe('unknown');
    expect(detectDocumentFormat('id_rsa.key').id).toBe('unknown');
    // Credential configs are editable plain text like .npmrc; import and
    // commit guards, not the editor, are where they get quarantined.
    expect(detectDocumentFormat('.envrc').id).toBe('text');
    expect(detectDocumentFormat('.netrc').id).toBe('text');
    expect(detectDocumentFormat('.pypirc').id).toBe('text');
    // SVG stays an image; editing its source is a separate decision.
    expect(detectDocumentFormat('logo.svg').id).toBe('image');
  });
});
