import type { DocumentRecord, BinaryDocumentRecord } from '../../core/domain/document-source';
import { detectDocumentFormat, isPlainTextFormatId, isSensitivePlainTextFileName, type DocumentFormatId } from '../../core/domain/document-format';
import { binaryDocumentSource } from '../../infrastructure/storage/local-document-source';
import { database, type LocalSearchDocument } from '../../infrastructure/storage/database';
import { createSearchGrams, createWorkspaceSearchGrams, hasCurrentSearchGrams } from './search-index';
import { findSimilarTextMatches, type SearchMatchRange } from './search-query';
import { DocumentClient } from '../../vendor/office-engine';
import type { Block } from '../../vendor/office-engine/src/core/docx/types';
import { docxToText, slidesToText } from '../../vendor/office-engine/src/react/file/text';
import { decodePlainTextBlob } from '../documents/plain-text-codec';
import { noteTitleFromPath } from '../../core/domain/workspace-rename';
import { isWorkspaceSystemFile, workspacePathName } from '../../core/domain/workspace-file-system';

function searchTitle(documentType: 'note' | 'binary', path: string | undefined, title: string): string {
  if (!path) return title || 'Без назви';
  return documentType === 'note' ? noteTitleFromPath(path) : workspacePathName(path);
}

export interface WorkspaceSearchResult {
  documentId: string;
  documentType: 'note' | 'binary';
  title: string;
  path?: string;
  format: DocumentFormatId;
  matchCount: number;
  matchKind: 'exact' | 'similar';
  matchRanges: SearchMatchRange[];
  snippet: string;
}

export type WorkspaceSearchSkippedReason =
  | 'unopened-office'
  | 'remote-too-large'
  | 'sensitive'
  | 'pdf'
  | 'unsupported'
  | 'remote-unavailable'
  | 'error';

export interface WorkspaceSearchSkippedGroup {
  reason: WorkspaceSearchSkippedReason;
  count: number;
  /** Capped examples; count always covers every skipped file in the group. */
  examples: string[];
}

export interface WorkspaceSearchReport {
  results: WorkspaceSearchResult[];
  scannedCount: number;
  /** Content that was not checked, grouped by the honest reason. */
  skipped: WorkspaceSearchSkippedGroup[];
  skippedPdfCount: number;
  errors: string[];
}

const SKIPPED_REASON_ORDER: WorkspaceSearchSkippedReason[] = [
  'unopened-office',
  'remote-too-large',
  'sensitive',
  'pdf',
  'unsupported',
  'remote-unavailable',
  'error',
];
const MAX_SKIPPED_EXAMPLES = 5;

type SkippedAccumulator = Map<WorkspaceSearchSkippedReason, WorkspaceSearchSkippedGroup>;

function addSkipped(
  skipped: SkippedAccumulator,
  reason: WorkspaceSearchSkippedReason,
  example: string,
): void {
  const group = skipped.get(reason) ?? { reason, count: 0, examples: [] };
  group.count += 1;
  if (group.examples.length < MAX_SKIPPED_EXAMPLES) group.examples.push(example);
  skipped.set(reason, group);
}

function skippedGroups(skipped: SkippedAccumulator): WorkspaceSearchSkippedGroup[] {
  return SKIPPED_REASON_ORDER.flatMap(reason => {
    const group = skipped.get(reason);
    return group ? [group] : [];
  });
}

export interface WorkspaceSearchProgress {
  completed: number;
  total: number;
  currentTitle: string;
}

export function findTextMatches(text: string, query: string): { count: number; snippet: string; ranges: SearchMatchRange[] } | null {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return null;
  const normalized = text.toLocaleLowerCase();
  const first = normalized.indexOf(needle);
  if (first < 0) return null;

  let count = 0;
  let cursor = 0;
  const ranges: SearchMatchRange[] = [];
  while (cursor < normalized.length) {
    const index = normalized.indexOf(needle, cursor);
    if (index < 0) break;
    count += 1;
    if (ranges.length < 500) ranges.push({ from: index, to: index + needle.length });
    cursor = index + needle.length;
  }

  const start = Math.max(0, first - 72);
  const end = Math.min(text.length, first + needle.length + 96);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  const snippet = prefix + text.slice(start, end).replace(/\s+/g, ' ').trim() + suffix;
  return { count, snippet, ranges };
}

async function loadXlsxSheet(client: DocumentClient, sheet: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let unsubscribe = () => {};
    unsubscribe = client.on('xlsx:progress', progress => {
      if (progress.sheet !== sheet || !progress.done) return;
      unsubscribe();
      if (progress.error) reject(new Error(progress.error));
      else resolve();
    });
    void client.call('xlsx.load', sheet).catch(error => {
      unsubscribe();
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

async function extractOfficeText(document: BinaryDocumentRecord, format: DocumentFormatId): Promise<string> {
  const client = await DocumentClient.open(document.content, { name: document.title });
  try {
    if (format === 'docx' && client.kind === 'docx') {
      const blocks: Block[] = [];
      await new Promise<void>((resolve, reject) => {
        let removeBlocks = () => {};
        let removeDone = () => {};
        const cleanup = () => { removeBlocks(); removeDone(); };
        removeBlocks = client.on('docx:blocks', chunk => blocks.push(...chunk));
        removeDone = client.on('docx:done', result => {
          cleanup();
          if (result.error) reject(new Error(result.error));
          else resolve();
        });
        void client.call('docx.start').catch(error => {
          cleanup();
          reject(error instanceof Error ? error : new Error(String(error)));
        });
      });
      return docxToText(blocks);
    }

    if (format === 'xlsx' && client.kind === 'xlsx') {
      const sheets = client.info.xlsx?.sheets ?? [];
      const contents = await Promise.all(sheets.map(async sheet => {
        await loadXlsxSheet(client, sheet.index);
        const blob = await client.call('xlsx.text', sheet.index, '\t') as Blob;
        return sheet.name + '\n' + await blob.text();
      }));
      return contents.join('\n');
    }

    if (format === 'pptx' && client.kind === 'pptx') {
      const slides = client.info.pptx?.slides ?? [];
      const models = await Promise.all(slides.map(slide => client.call('pptx.slide', slide.index)));
      return slidesToText(models);
    }

    return await client.call('plain.source') ?? '';
  } finally {
    client.destroy();
  }
}

function materializedSkipReason(
  pathOrTitle: string,
  format: DocumentFormatId,
): WorkspaceSearchSkippedReason | null {
  if (isSensitivePlainTextFileName(pathOrTitle)) return 'sensitive';
  if (format === 'pdf') return 'pdf';
  if (isPlainTextFormatId(format) || format === 'markdown' || format === 'html'
    || format === 'docx' || format === 'xlsx' || format === 'pptx') return null;
  if (pathOrTitle.toLocaleLowerCase().endsWith('.svg')) return null;
  return 'unsupported';
}

async function extractBinaryText(document: BinaryDocumentRecord, format: DocumentFormatId): Promise<string | null> {
  if (materializedSkipReason(document.path ?? document.title, format)) return null;
  if (isPlainTextFormatId(format)) {
    return (await decodePlainTextBlob(document.content)).text;
  }
  if (format === 'markdown') return document.content.text();

  if (format === 'html') {
    const source = await document.content.text();
    const parsed = new DOMParser().parseFromString(source, 'text/html');
    parsed.querySelectorAll('script,style,noscript,template').forEach(element => element.remove());
    return parsed.body.textContent ?? '';
  }

  if (document.title.toLocaleLowerCase().endsWith('.svg')) {
    const source = await document.content.text();
    const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
    if (parsed.querySelector('parsererror')) throw new Error('Некоректний SVG-документ.');
    return parsed.documentElement.textContent ?? '';
  }

  if (format === 'docx' || format === 'xlsx' || format === 'pptx') {
    return extractOfficeText(document, format);
  }

  return null;
}

async function saveSearchDocument(
  document: Pick<DocumentRecord, 'id' | 'repositoryId' | 'title' | 'path' | 'updatedAt'> | Pick<BinaryDocumentRecord, 'id' | 'repositoryId' | 'title' | 'path' | 'updatedAt'>,
  documentType: 'note' | 'binary',
  format: DocumentFormatId,
  text: string,
): Promise<void> {
  const record: LocalSearchDocument = {
    id: document.id,
    repositoryId: document.repositoryId,
    workspaceGrams: createWorkspaceSearchGrams(document.repositoryId, text),
    documentType,
    title: searchTitle(documentType, document.path, document.title),
    path: document.path,
    format,
    text,
    grams: createSearchGrams(text),
    sourceUpdatedAt: document.updatedAt,
  };
  await database.searchDocuments.put(record);
}

function hasCurrentWorkspaceGrams(stored: string[] | undefined, repositoryId: string, text: string): boolean {
  const expected = createWorkspaceSearchGrams(repositoryId, text);
  return Boolean(stored) && stored!.length === expected.length
    && expected.every((gram, index) => stored![index] === gram);
}

async function syncSearchIndex(
  repositoryId: string,
  notes: DocumentRecord[],
  onProgress?: (progress: WorkspaceSearchProgress) => void,
): Promise<{
  total: number;
  skippedPdfCount: number;
  errors: string[];
  skipped: SkippedAccumulator;
  materializedPaths: Set<string>;
}> {
  const workspaceNotes = notes.filter(note => note.repositoryId === repositoryId);
  const binaryMetas = (await binaryDocumentSource.list()).filter(document => document.repositoryId === repositoryId);
  const sourceIds = new Set([...workspaceNotes.map(note => note.id), ...binaryMetas.map(document => document.id)]);
  const indexedIds = await database.searchDocuments.where('repositoryId').equals(repositoryId).primaryKeys();
  const staleIds = indexedIds.filter(id => !sourceIds.has(String(id)) && !String(id).startsWith('remote-search:'));
  if (staleIds.length) await database.searchDocuments.bulkDelete(staleIds);

  const total = workspaceNotes.length + binaryMetas.length;
  const errors: string[] = [];
  const skipped: SkippedAccumulator = new Map();
  const materializedPaths = new Set<string>([
    ...workspaceNotes.map(note => note.path).filter(Boolean) as string[],
    ...binaryMetas.map(document => document.path).filter(Boolean) as string[],
  ]);
  let completed = 0;
  let skippedPdfCount = 0;

  for (const note of workspaceNotes) {
    if (note.path && isSensitivePlainTextFileName(note.path)) {
      // An imported .env.md is a real note, but becoming a note must not
      // bypass the sensitive-content search quarantine.
      await database.searchDocuments.delete(note.id);
      addSkipped(skipped, 'sensitive', note.path);
      completed += 1;
      onProgress?.({ completed, total, currentTitle: searchTitle('note', note.path, note.title) });
      continue;
    }
    const cached = await database.searchDocuments.get(note.id);
    if (!cached || cached.repositoryId !== repositoryId || cached.documentType !== 'note' || cached.sourceUpdatedAt !== note.updatedAt || cached.text !== note.content || !hasCurrentSearchGrams(cached.grams, note.content) || !hasCurrentWorkspaceGrams(cached.workspaceGrams, repositoryId, note.content)) {
      await saveSearchDocument(note, 'note', 'markdown', note.content);
    } else if (cached.title !== searchTitle('note', note.path, note.title) || cached.path !== note.path) {
      await database.searchDocuments.update(note.id, { title: searchTitle('note', note.path, note.title), path: note.path });
    }
    completed += 1;
    onProgress?.({ completed, total, currentTitle: searchTitle('note', note.path, note.title) });
  }

  for (const meta of binaryMetas) {
    const format = detectDocumentFormat(meta.path ? workspacePathName(meta.path) : meta.title, meta.mediaType).id;
    if (isWorkspaceSystemFile(meta.path ?? meta.title)) {
      // GitNotes' own empty-folder marker is not a user document and must
      // not appear in search results or in the skipped-content report.
      await database.searchDocuments.delete(meta.id);
      completed += 1;
      onProgress?.({ completed, total, currentTitle: searchTitle('binary', meta.path, meta.title) });
      continue;
    }
    const skipReason = materializedSkipReason(meta.path ?? meta.title, format);
    if (skipReason) {
      if (skipReason === 'pdf') skippedPdfCount += 1;
      addSkipped(skipped, skipReason, meta.path ?? meta.title);
      // A stale extracted copy must never keep sensitive/unsupported content
      // searchable after a rename or a classification change.
      await database.searchDocuments.delete(meta.id);
      completed += 1;
      onProgress?.({ completed, total, currentTitle: searchTitle('binary', meta.path, meta.title) });
      continue;
    }

    const cached = await database.searchDocuments.get(meta.id);
    if (cached && cached.documentType === 'binary' && cached.sourceUpdatedAt === meta.updatedAt) {
      const updates: Partial<LocalSearchDocument> = {};
      if (cached.title !== searchTitle('binary', meta.path, meta.title) || cached.path !== meta.path || cached.format !== format) {
        updates.title = searchTitle('binary', meta.path, meta.title);
        updates.path = meta.path;
        updates.format = format;
      }
      if (!hasCurrentSearchGrams(cached.grams, cached.text)) updates.grams = createSearchGrams(cached.text);
      if (cached.repositoryId !== repositoryId || !hasCurrentWorkspaceGrams(cached.workspaceGrams, repositoryId, cached.text)) {
        updates.repositoryId = repositoryId;
        updates.workspaceGrams = createWorkspaceSearchGrams(repositoryId, cached.text);
      }
      if (Object.keys(updates).length) await database.searchDocuments.update(meta.id, updates);
      completed += 1;
      onProgress?.({ completed, total, currentTitle: searchTitle('binary', meta.path, meta.title) });
      continue;
    }

    try {
      const document = await binaryDocumentSource.read(meta.id);
      const content = await extractBinaryText(document, format);
      if (content !== null) await saveSearchDocument(document, 'binary', format, content);
      else {
        await database.searchDocuments.delete(meta.id);
        addSkipped(skipped, 'unsupported', meta.path ?? meta.title);
      }
    } catch (error) {
      // Never leave stale text searchable after a source document changed.
      await database.searchDocuments.delete(meta.id);
      const message = (meta.path ?? meta.title) + ': ' + (error instanceof Error ? error.message : String(error));
      errors.push(message);
      addSkipped(skipped, 'error', message);
    }
    completed += 1;
    onProgress?.({ completed, total, currentTitle: searchTitle('binary', meta.path, meta.title) });
  }

  return { total, skippedPdfCount, errors, skipped, materializedPaths };
}

export interface RemoteSearchSource {
  files: Array<{ path: string; sha: string; size: number; kind: 'note' | 'binary' }>;
  readTextBlob(sha: string, options?: { force?: boolean; background?: boolean }): Promise<string>;
}

export const MAX_REMOTE_SEARCH_FILE_BYTES = 2 * 1024 * 1024;
const REMOTE_SEARCH_CONCURRENCY = 4;

function remoteSkipReason(
  file: RemoteSearchSource['files'][number],
): WorkspaceSearchSkippedReason | null {
  if (isWorkspaceSystemFile(file.path)) return null;
  if (isSensitivePlainTextFileName(file.path)) return 'sensitive';
  const format = detectDocumentFormat(file.path).id;
  if (format === 'docx' || format === 'xlsx' || format === 'pptx') return 'unopened-office';
  if (format === 'pdf') return 'pdf';
  const indexableWithoutOpening = file.kind === 'note' || isPlainTextFormatId(format);
  if (!indexableWithoutOpening) return 'unsupported';
  if (file.size > MAX_REMOTE_SEARCH_FILE_BYTES) return 'remote-too-large';
  return null;
}

function unavailableRemoteSkipReason(path: string): WorkspaceSearchSkippedReason | null {
  if (isWorkspaceSystemFile(path)) return null;
  if (isSensitivePlainTextFileName(path)) return 'sensitive';
  const format = detectDocumentFormat(path).id;
  if (format === 'docx' || format === 'xlsx' || format === 'pptx') return 'unopened-office';
  if (format === 'pdf') return 'pdf';
  if (format === 'markdown' || isPlainTextFormatId(format)) return 'remote-unavailable';
  return 'unsupported';
}

export interface RemoteSearchWarmupOptions {
  onProgress?: (progress: WorkspaceSearchProgress) => void;
  /** Return false after a repository switch: stop fetching, keep what is cached. */
  isCurrent?: () => boolean;
  /** Manual refresh: refetch even when the cached blob SHA matches. */
  force?: boolean;
  /** Explicit user search: never let a cancellable background run own it. */
  explicit?: boolean;
}

export interface RemoteSearchWarmupReport {
  ids: Set<string>;
  errors: string[];
  errorPaths: string[];
  completed: number;
  total: number;
  cancelled: boolean;
}

interface RemoteWarmupInFlight {
  promise: Promise<RemoteSearchWarmupReport>;
  isCurrent?: () => boolean;
  force: boolean;
}

const remoteWarmupsInFlight = new Map<string, RemoteWarmupInFlight>();

async function syncRemoteSearchIndex(
  repositoryId: string,
  materializedPaths: ReadonlySet<string>,
  remote: RemoteSearchSource,
  options: RemoteSearchWarmupOptions = {},
): Promise<RemoteSearchWarmupReport> {
  const { onProgress, isCurrent, force, explicit } = options;
  const candidates = remote.files.filter(file =>
    !isWorkspaceSystemFile(file.path)
    && (file.kind === 'note' || (isPlainTextFormatId(detectDocumentFormat(file.path).id) && !isSensitivePlainTextFileName(file.path)))
    && !materializedPaths.has(file.path) && file.size <= MAX_REMOTE_SEARCH_FILE_BYTES);
  const ids = new Set<string>();
  const errors: string[] = [];
  const errorPaths: string[] = [];
  let nextIndex = 0;
  let completed = 0;
  let cancelled = false;
  const worker = async (): Promise<void> => {
    for (;;) {
      if (isCurrent && !isCurrent()) { cancelled = true; return; }
      const index = nextIndex++;
      if (index >= candidates.length) return;
      const file = candidates[index];
      const id = `remote-search:${repositoryId}:${file.path}`;
      ids.add(id);
      try {
        const cached = await database.searchDocuments.get(id);
        const format = file.kind === 'note' ? 'markdown' : detectDocumentFormat(file.path).id;
        if (force || !cached || cached.sourceSha !== file.sha || cached.format !== format) {
          const text = await remote.readTextBlob(file.sha, { force, background: !explicit });
          // A blob fetched before cancellation may still enter the cache:
          // discarding it would make a superseding explicit/re-enabled run
          // fetch the same SHA again. Cancellation stops new fetches at the
          // top of the worker loop and prevents stale-entry deletion.
          const name = file.path.split('/').pop() ?? file.path;
          await database.searchDocuments.put({
            id,
            repositoryId,
            workspaceGrams: createWorkspaceSearchGrams(repositoryId, text),
            documentType: file.kind === 'note' ? 'note' : 'binary',
            title: name,
            path: file.path,
            format,
            text,
            grams: createSearchGrams(text),
            sourceUpdatedAt: 0,
            sourceSha: file.sha,
          });
        }
      } catch (error) {
        errors.push(file.path + ': ' + (error instanceof Error ? error.message : String(error)));
        errorPaths.push(file.path);
      }
      completed += 1;
      onProgress?.({ completed, total: candidates.length, currentTitle: file.path });
    }
  };
  await Promise.all(Array.from(
    { length: Math.min(REMOTE_SEARCH_CONCURRENCY, candidates.length) },
    () => worker(),
  ));
  return { ids, errors, errorPaths, completed, total: candidates.length, cancelled };
}

/**
 * Background warmup of the remote full-text cache after a GitHub workspace
 * opens, so the first search does not wait for indexing. Concurrent calls
 * for the same repository join one run instead of duplicating blob fetches;
 * a stale run (repository switched) stops fetching and never deletes entries.
 */
export function warmRemoteSearchIndex(
  repositoryId: string,
  materializedPaths: ReadonlySet<string>,
  remote: RemoteSearchSource,
  options: RemoteSearchWarmupOptions = {},
): Promise<RemoteSearchWarmupReport> {
  const existing = remoteWarmupsInFlight.get(repositoryId);
  const existingIsStale = Boolean(existing?.isCurrent && !existing.isCurrent());
  // Join a live run for the same repository. A stale background run (the
  // workspace changed or background indexing was switched off) must not
  // swallow a later explicit search or a re-enabled background run: queue a
  // fresh run behind it instead of returning the cancelled result.
  if (existing && !options.force && !existingIsStale && !(options.explicit && existing.isCurrent)) return existing.promise;
  const run = (async (): Promise<RemoteSearchWarmupReport> => {
    if (existing) await existing.promise.catch(() => undefined);
    const report = await syncRemoteSearchIndex(repositoryId, materializedPaths, remote, options);
    if (!report.cancelled) {
      const indexedIds = await database.searchDocuments.where('repositoryId').equals(repositoryId).primaryKeys();
      const staleRemoteIds = indexedIds.map(String).filter(id =>
        id.startsWith(`remote-search:${repositoryId}:`) && !report.ids.has(id));
      if (staleRemoteIds.length) await database.searchDocuments.bulkDelete(staleRemoteIds);
    }
    return report;
  })();
  const entry: RemoteWarmupInFlight = {
    promise: run,
    isCurrent: options.isCurrent,
    force: Boolean(options.force),
  };
  remoteWarmupsInFlight.set(repositoryId, entry);
  void run.catch(() => undefined).finally(() => {
    if (remoteWarmupsInFlight.get(repositoryId) === entry) remoteWarmupsInFlight.delete(repositoryId);
  });
  return run;
}

export async function searchWorkspaceDocuments(
  repositoryId: string,
  notes: DocumentRecord[],
  query: string,
  onProgress?: (progress: WorkspaceSearchProgress) => void,
  fileNodes: Array<{ id: string; repositoryId: string; path: string; name: string; kind: string; documentId?: string }> = [],
  remote?: RemoteSearchSource | null,
  options: { forceRemoteRefresh?: boolean } = {},
): Promise<WorkspaceSearchReport> {
  const term = query.trim();
  if (!term) return { results: [], scannedCount: 0, skipped: [], skippedPdfCount: 0, errors: [] };

  const synced = await syncSearchIndex(repositoryId, notes, onProgress);
  const materializedPaths = new Set([
    ...synced.materializedPaths,
    ...fileNodes.filter(node => node.repositoryId === repositoryId && node.documentId).map(node => node.path),
  ]);
  let remoteErrorPaths = new Set<string>();
  let remoteCancelled = false;
  if (remote) {
    const remoteSync = await warmRemoteSearchIndex(repositoryId, materializedPaths, remote, {
      onProgress,
      force: options.forceRemoteRefresh,
      explicit: true,
    });
    synced.errors.push(...remoteSync.errors);
    remoteSync.errors.forEach(message => addSkipped(synced.skipped, 'error', message));
    remoteErrorPaths = new Set(remoteSync.errorPaths);
    remoteCancelled = remoteSync.cancelled;
  }

  // Purge cached entries that must never be content-searched, including
  // when the remote manifest is unavailable and warmup could not clean up.
  const indexedBeforeSearch = await database.searchDocuments
    .where('repositoryId').equals(repositoryId).toArray();
  const purgeIds = indexedBeforeSearch.filter(document => {
    const path = document.path ?? document.title;
    if (isWorkspaceSystemFile(path) || isSensitivePlainTextFileName(path)) return true;
    if (!document.id.startsWith(`remote-search:${repositoryId}:`)) return false;
    const format = detectDocumentFormat(path).id;
    return !(format === 'markdown' || isPlainTextFormatId(format));
  }).map(document => document.id);
  if (purgeIds.length) await database.searchDocuments.bulkDelete(purgeIds);
  const indexedPaths = new Set(indexedBeforeSearch
    .filter(document => !purgeIds.includes(document.id))
    .map(document => document.path)
    .filter(Boolean) as string[]);

  if (remote) {
    for (const file of remote.files) {
      if (materializedPaths.has(file.path) || isWorkspaceSystemFile(file.path)) continue;
      const reason = remoteSkipReason(file);
      if (reason) {
        if (reason === 'pdf') synced.skippedPdfCount += 1;
        addSkipped(synced.skipped, reason, file.path);
      } else if (remoteCancelled && !indexedPaths.has(file.path) && !remoteErrorPaths.has(file.path)) {
        addSkipped(synced.skipped, 'remote-unavailable', file.path);
      }
    }
  } else if (repositoryId !== 'local-workspace') {
    for (const node of fileNodes) {
      if (node.kind !== 'file' || node.repositoryId !== repositoryId || node.documentId
        || materializedPaths.has(node.path) || isWorkspaceSystemFile(node.path)) continue;
      const reason = unavailableRemoteSkipReason(node.path);
      if (!reason) continue;
      if (reason === 'remote-unavailable' && indexedPaths.has(node.path)) continue;
      if (reason === 'pdf') synced.skippedPdfCount += 1;
      addSkipped(synced.skipped, reason, node.path);
    }
  }
  const grams = createSearchGrams(term);
  let exactCandidates: LocalSearchDocument[];

  if (grams.length) {
    const frequencies = await Promise.all(grams.map(async gram => ({
      gram,
      count: await database.searchDocuments.where('workspaceGrams').equals(JSON.stringify([repositoryId, gram])).count(),
    })));
    const rarest = frequencies.reduce((best, current) => current.count < best.count ? current : best);
    exactCandidates = await database.searchDocuments.where('workspaceGrams').equals(JSON.stringify([repositoryId, rarest.gram])).toArray();
  } else {
    exactCandidates = await database.searchDocuments.where('repositoryId').equals(repositoryId).toArray();
  }

  const results: WorkspaceSearchResult[] = [];
  for (const document of exactCandidates) {
    const match = findTextMatches(document.text, term);
    if (!match) continue;
    results.push({
      documentId: document.id,
      documentType: document.documentType,
      title: searchTitle(document.documentType, document.path, document.title),
      path: document.path,
      format: document.format as DocumentFormatId,
      matchCount: match.count,
      matchKind: 'exact',
      matchRanges: match.ranges,
      snippet: match.snippet,
    });
  }

  let scannedCount = exactCandidates.length;
  // Fuzzy/prefix matching is a fallback: exact substring results always win.
  if (results.length === 0) {
    const queryTokens = term.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const fuzzyGrams = [...new Set(queryTokens.flatMap(token => createSearchGrams(token)))];
    if (queryTokens.length && queryTokens.every(token => token.length >= 3) && fuzzyGrams.length) {
      const workspaceFuzzyGrams = fuzzyGrams.map(gram => JSON.stringify([repositoryId, gram]));
      const fuzzyCandidateRows = await database.searchDocuments.where('workspaceGrams').anyOf(workspaceFuzzyGrams).toArray();
      // Multi-entry anyOf may return the same document once per matching gram.
      const candidatesById = new Map<string, LocalSearchDocument>();
      for (const candidate of fuzzyCandidateRows) candidatesById.set(candidate.id, candidate);
      const fuzzyCandidates = [...candidatesById.values()];
      scannedCount = fuzzyCandidates.length;

      for (const document of fuzzyCandidates) {
        const match = findSimilarTextMatches(document.text, term);
        if (!match) continue;
        results.push({
          documentId: document.id,
          documentType: document.documentType,
          title: document.title || 'Без назви',
          path: document.path,
          format: document.format as DocumentFormatId,
          matchCount: match.count,
          matchKind: 'similar',
          matchRanges: match.ranges,
          snippet: match.snippet,
        });
      }
    }
  }

  // Title/path matches: searching "agent" must find agent.md even when the
  // content never contains the word. Content matches keep priority.
  const knownIds = new Set(results.map(result => result.documentId));
  const needle = term.toLocaleLowerCase();
  const indexed = await database.searchDocuments.where('repositoryId').equals(repositoryId).toArray();
  for (const document of indexed) {
    if (knownIds.has(document.id)) continue;
    const title = searchTitle(document.documentType, document.path, document.title);
    const path = document.path || '';
    if (!title.toLocaleLowerCase().includes(needle) && !path.toLocaleLowerCase().includes(needle)) continue;
    results.push({
      documentId: document.id,
      documentType: document.documentType,
      title: title || 'Без назви',
      path: document.path,
      format: document.format as DocumentFormatId,
      matchCount: 1,
      matchKind: 'exact',
      matchRanges: [],
      snippet: path || title,
    });
  }

  // Remote-only files that were never opened are not in the content index,
  // but their paths are known from the tree: match them by name/path so a
  // visible file is always findable. Opening the result materializes it.
  const indexedResultPaths = new Set(indexed.map(document => document.path).filter(Boolean));
  for (const node of fileNodes) {
    if (node.kind !== 'file' || node.repositoryId !== repositoryId || isWorkspaceSystemFile(node.path)) continue;
    if (indexedResultPaths.has(node.path)) continue;
    if (!node.name.toLocaleLowerCase().includes(needle) && !node.path.toLocaleLowerCase().includes(needle)) continue;
    const format = detectDocumentFormat(node.name, '').id;
    results.push({
      documentId: node.documentId ?? node.id,
      documentType: format === 'markdown' ? 'note' : 'binary',
      title: node.name,
      path: node.path,
      format,
      matchCount: 1,
      matchKind: 'exact',
      matchRanges: [],
      snippet: node.path,
    });
  }

  const report: WorkspaceSearchReport = {
    results,
    scannedCount,
    skipped: skippedGroups(synced.skipped),
    skippedPdfCount: synced.skippedPdfCount,
    errors: synced.errors,
  };

  onProgress?.({ completed: scannedCount, total: scannedCount, currentTitle: '' });
  report.results.sort((a, b) => a.title.localeCompare(b.title));
  return report;
}
