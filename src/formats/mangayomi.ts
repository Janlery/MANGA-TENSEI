/**
 * Mangayomi `.backup` — zip containing a `<name>.db` file that is actually
 * JSON. Read-only: parsed into CommonBackup following the Dart
 * `MangayomiBackup.sourceMangaDataEntries` linkage. Anime/novel entries
 * (itemType != 0) are skipped.
 */

import { strFromU8, unzipSync } from 'fflate';

import { toMs, type CommonBackup, type CommonChapter, type CommonManga } from './model';

interface MyManga {
  id?: number;
  source?: string;
  author?: string;
  artist?: string;
  genre?: string[];
  imageUrl?: string;
  customCoverImage?: string;
  lang?: string;
  link?: string;
  name?: string;
  status?: number;
  description?: string;
  favorite?: boolean;
  itemType?: number;
  isManga?: boolean;
  dateAdded?: number;
  lastUpdate?: number;
  categories?: string;
}

interface MyChapter {
  id?: number;
  mangaId?: number;
  name?: string;
  url?: string;
  dateUpload?: string;
  scanlator?: string;
  isBookmarked?: boolean;
  isRead?: boolean;
  lastPageRead?: string;
}

interface MyHistory {
  mangaId?: number;
  chapterId?: number;
  itemType?: number;
  date?: string;
}

interface MyCategory {
  id?: number;
  name?: string;
  forItemType?: number;
}

interface MyDb {
  version?: string;
  manga?: MyManga[];
  chapters?: MyChapter[];
  categories?: MyCategory[];
  history?: MyHistory[];
}

/** Mangayomi status ints follow the Tachi convention closely enough. */
export function parseMangayomi(bytes: Uint8Array): CommonBackup {
  const files = unzipSync(bytes);
  const dbName = Object.keys(files).find((name) => name.endsWith('.db'));
  if (!dbName) throw new Error('Mangayomi backup: no .db file found in archive');
  const db = JSON.parse(strFromU8(files[dbName])) as MyDb;

  const allManga = (db.manga ?? []).filter((m) => (m.itemType ?? 0) === 0 || m.isManga === true);
  const allChapters = db.chapters ?? [];
  const allHistory = db.history ?? [];

  // Categories: keep only manga categories, ordered by id
  const mangaCategories = (db.categories ?? [])
    .filter((c) => (c.forItemType ?? 0) === 0)
    .sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  const categories = mangaCategories.map((c, i) => c.name ?? `Category ${i}`);
  const categoryIndexById = new Map<number, number>(mangaCategories.map((c, i) => [c.id ?? -1, i]));

  const chaptersByManga = new Map<number, MyChapter[]>();
  for (const ch of allChapters) {
    if (ch.mangaId === undefined) continue;
    const list = chaptersByManga.get(ch.mangaId) ?? [];
    list.push(ch);
    chaptersByManga.set(ch.mangaId, list);
  }

  const chapterById = new Map<number, MyChapter>();
  for (const ch of allChapters) {
    if (ch.id !== undefined) chapterById.set(ch.id, ch);
  }

  const historyByManga = new Map<number, MyHistory[]>();
  for (const h of allHistory) {
    if (h.mangaId === undefined || (h.itemType ?? 0) !== 0) continue;
    const list = historyByManga.get(h.mangaId) ?? [];
    list.push(h);
    historyByManga.set(h.mangaId, list);
  }

  const sources: Record<string, string> = {};
  const manga: CommonManga[] = allManga.map((m) => {
    const sourceId = m.source ?? 'mangayomi';
    sources[sourceId] = sourceId;

    const chapters: CommonChapter[] = (chaptersByManga.get(m.id ?? -1) ?? []).map((ch, index) => ({
      url: ch.url || ch.name || String(ch.id ?? index),
      title: ch.name ?? '',
      scanlator: ch.scanlator || null,
      read: ch.isRead ?? false,
      bookmark: ch.isBookmarked ?? false,
      lastPageRead: parseIntSafe(ch.lastPageRead),
      dateFetch: 0,
      dateUpload: parseIntSafe(ch.dateUpload),
      chapterNumber: extractChapterNumber(ch.name ?? ''),
      sourceOrder: index,
      lastModifiedAt: 0,
    }));

    const history = (historyByManga.get(m.id ?? -1) ?? []).map((h) => {
      const chapter = h.chapterId !== undefined ? chapterById.get(h.chapterId) : undefined;
      return {
        url: chapter?.url || chapter?.name || String(h.chapterId ?? ''),
        lastRead: parseIntSafe(h.date),
        readDuration: 0,
      };
    });

    return {
      source: sourceId,
      sourceName: sourceId,
      url: m.link ?? '',
      title: m.name ?? '',
      artist: m.artist ?? '',
      author: m.author ?? '',
      description: m.description ?? '',
      genres: m.genre ?? [],
      status: m.status ?? 0,
      thumbnailUrl: m.customCoverImage || m.imageUrl || '',
      dateAdded: toMs(m.dateAdded),
      chapters,
      categories: parseCategoryIds(m.categories)
        .map((id) => categoryIndexById.get(id) ?? -1)
        .filter((i) => i >= 0),
      history,
      favorite: m.favorite ?? true,
      lastModifiedAt: toMs(m.lastUpdate),
    };
  });

  return { formatName: 'mangayomi', manga, categories, sources };
}

function parseIntSafe(value: string | undefined): number {
  if (!value) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** Mangayomi stores manga.categories as a JSON-ish string like "[1, 2]". */
function parseCategoryIds(value: string | undefined): number[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) return parsed.map((v) => Number(v)).filter((n) => Number.isFinite(n));
  } catch {
    // fall through
  }
  return [];
}

/** Best-effort chapter number from a chapter title. */
function extractChapterNumber(title: string): number | null {
  const match = /(?:ch(?:apter)?\.?\s*|第\s*|^)(\d+(?:\.\d+)?)/i.exec(title.trim());
  return match ? Number(match[1]) : null;
}
