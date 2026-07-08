/**
 * Format-neutral intermediate model, ported from python_lite's models.py.
 *
 * All timestamps are milliseconds since the Unix epoch (0 = unknown).
 * `source` is kept as a string to avoid precision loss: Tachiyomi source IDs
 * are 63-bit integers that exceed Number.MAX_SAFE_INTEGER.
 */

export interface CommonChapter {
  url: string;
  title: string;
  scanlator: string | null;
  read: boolean;
  bookmark: boolean;
  lastPageRead: number;
  dateFetch: number;
  dateUpload: number;
  chapterNumber: number | null;
  sourceOrder: number;
  lastModifiedAt: number;
}

export interface CommonHistory {
  url: string;
  lastRead: number;
  readDuration: number;
}

export interface CommonManga {
  /** Numeric string (Tachi/Tachimanga) or plugin id string (Aidoku/Paperback). */
  source: string;
  sourceName: string;
  url: string;
  title: string;
  artist: string;
  author: string;
  description: string;
  genres: string[];
  /** Tachiyomi status code: 0 unknown, 1 ongoing, 2 completed, 5 cancelled, 6 hiatus */
  status: number;
  thumbnailUrl: string;
  dateAdded: number;
  chapters: CommonChapter[];
  /** Indexes into CommonBackup.categories */
  categories: number[];
  history: CommonHistory[];
  favorite: boolean;
  lastModifiedAt: number;
}

export interface CommonBackup {
  formatName: string;
  manga: CommonManga[];
  categories: string[];
  /** source id -> display name */
  sources: Record<string, string>;
}

export interface BackupStats {
  manga: number;
  chapters: number;
  history: number;
  categories: number;
  sources: number;
}

export function statsOf(backup: CommonBackup): BackupStats {
  return {
    manga: backup.manga.length,
    chapters: backup.manga.reduce((n, m) => n + m.chapters.length, 0),
    history: backup.manga.reduce((n, m) => n + m.history.length, 0),
    categories: backup.categories.length,
    sources: Object.keys(backup.sources).length,
  };
}

/**
 * Normalize a timestamp that may be in seconds or milliseconds to
 * milliseconds (same heuristic as python_lite's `_ms`).
 */
export function toMs(value: number | null | undefined): number {
  if (!value || value <= 0) return 0;
  return value < 10_000_000_000 ? Math.round(value * 1000) : Math.round(value);
}
