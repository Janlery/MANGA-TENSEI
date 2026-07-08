/**
 * Paperback `.pas4` backups — zip of five JSON files, each a map keyed by id.
 * Read-only: parsed into CommonBackup following the Dart
 * `PaperbackBackup.sourceMangaDataEntries` linkage.
 */

import { strFromU8, unzipSync } from 'fflate';

import { toMs, type CommonBackup, type CommonChapter, type CommonManga } from './model';

interface PbTag {
  label?: string;
}

interface PbMangaInfo {
  id: string;
  titles?: string[];
  author?: string;
  artist?: string;
  desc?: string;
  image?: string;
  status?: string;
  tags?: PbTag[];
}

interface PbSourceManga {
  id: string;
  sourceId?: string;
  mangaId?: string;
  mangaInfo?: { id?: string };
}

interface PbChapter {
  id: string;
  chapterId?: string;
  sourceManga?: { id?: string };
  name?: string;
  chapNum?: number;
  volume?: number;
  group?: string;
  langCode?: string;
  time?: number;
  sortingIndex?: number;
}

interface PbProgressMarker {
  chapter?: { id?: string };
  completed?: boolean;
  lastPage?: number;
  time?: number;
}

interface PbLibraryManga {
  id: string;
  libraryTabs?: Array<{ name?: string }>;
  dateBookmarked?: number;
  lastRead?: number;
}

function readJsonMap<T>(files: Record<string, Uint8Array>, name: string): T[] {
  const file = files[name];
  if (!file) return [];
  const parsed = JSON.parse(strFromU8(file)) as Record<string, T>;
  return Object.values(parsed);
}

const STATUS_MAP: Record<string, number> = {
  ongoing: 1,
  completed: 2,
  finished: 2,
  cancelled: 5,
  dropped: 5,
  hiatus: 6,
  'on hiatus': 6,
};

export function parsePaperback(bytes: Uint8Array): CommonBackup {
  const files = unzipSync(bytes);
  const mangaInfo = readJsonMap<PbMangaInfo>(files, '__MANGA_INFO_V4');
  if (mangaInfo.length === 0 && !files['__LIBRARY_MANGA_V4']) {
    throw new Error('Paperback backup: __MANGA_INFO_V4 not found');
  }
  const sourceManga = readJsonMap<PbSourceManga>(files, '__SOURCE_MANGA_V4');
  const chapters = readJsonMap<PbChapter>(files, '__CHAPTER_V4');
  const markers = readJsonMap<PbProgressMarker>(files, '__CHAPTER_PROGRESS_MARKER_V4-1');
  const libraryManga = readJsonMap<PbLibraryManga>(files, '__LIBRARY_MANGA_V4');

  const sourcesByInfoId = new Map<string, PbSourceManga[]>();
  for (const sm of sourceManga) {
    const infoId = sm.mangaInfo?.id;
    if (!infoId) continue;
    const list = sourcesByInfoId.get(infoId) ?? [];
    list.push(sm);
    sourcesByInfoId.set(infoId, list);
  }

  const chaptersBySourceMangaId = new Map<string, PbChapter[]>();
  for (const ch of chapters) {
    const smId = ch.sourceManga?.id;
    if (!smId) continue;
    const list = chaptersBySourceMangaId.get(smId) ?? [];
    list.push(ch);
    chaptersBySourceMangaId.set(smId, list);
  }

  const markerByChapterId = new Map<string, PbProgressMarker>();
  for (const marker of markers) {
    if (marker.chapter?.id) markerByChapterId.set(marker.chapter.id, marker);
  }

  const libraryById = new Map(libraryManga.map((l) => [l.id, l]));

  const categorySet = new Set<string>();
  for (const l of libraryManga) {
    for (const tab of l.libraryTabs ?? []) {
      if (tab.name) categorySet.add(tab.name);
    }
  }
  const categories = [...categorySet];

  const sources: Record<string, string> = {};
  const manga: CommonManga[] = [];

  for (const info of mangaInfo) {
    const linked = sourcesByInfoId.get(info.id) ?? [];
    const primary = linked[0];
    const sourceId = primary?.sourceId ?? 'paperback';
    sources[sourceId] = sourceId;

    const library = libraryById.get(info.id);
    const lastRead = toMs(library?.lastRead);

    const commonChapters: CommonChapter[] = [];
    for (const sm of linked) {
      for (const ch of chaptersBySourceMangaId.get(sm.id) ?? []) {
        const marker = markerByChapterId.get(ch.id);
        commonChapters.push({
          url: ch.chapterId ?? ch.id,
          title: ch.name ?? '',
          scanlator: ch.group || null,
          read: marker?.completed ?? false,
          bookmark: false,
          lastPageRead: marker?.lastPage ?? 0,
          dateFetch: 0,
          dateUpload: toMs(ch.time),
          chapterNumber: typeof ch.chapNum === 'number' ? ch.chapNum : null,
          sourceOrder: ch.sortingIndex ?? 0,
          lastModifiedAt: toMs(marker?.time),
        });
      }
    }

    manga.push({
      source: sourceId,
      sourceName: sourceId,
      url: primary?.mangaId ?? info.id,
      title: info.titles?.[0] ?? info.id,
      artist: info.artist ?? '',
      author: info.author ?? '',
      description: info.desc ?? '',
      genres: (info.tags ?? []).map((t) => t.label ?? '').filter((l) => l !== ''),
      status: STATUS_MAP[(info.status ?? '').toLowerCase()] ?? 0,
      thumbnailUrl: info.image ?? '',
      dateAdded: toMs(library?.dateBookmarked),
      chapters: commonChapters,
      categories: (library?.libraryTabs ?? [])
        .map((tab) => categories.indexOf(tab.name ?? ''))
        .filter((i) => i >= 0),
      history: commonChapters
        .filter((ch) => ch.read)
        .map((ch) => ({ url: ch.url, lastRead: ch.lastModifiedAt || lastRead, readDuration: 0 })),
      favorite: true,
      lastModifiedAt: lastRead,
    });
  }

  return { formatName: 'paperback', manga, categories, sources };
}
