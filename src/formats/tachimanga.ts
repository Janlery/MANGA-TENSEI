/**
 * Tachimanga `.tmb` / `.tachibk` backups — zip { meta.json, contents.zip }
 * where contents.zip holds pref files and a `tachimanga.db` SQLite database.
 *
 * Reading is ported from python_lite's tachimanga.py; writing follows the
 * Dart `TachiBackup.toTachimangaBackup()` + db_manager schema. SQLite runs
 * in the browser via sql.js (lazy-loaded WASM).
 *
 * BIGINT caution: Tachiyomi source ids exceed Number.MAX_SAFE_INTEGER, so
 * they are SELECTed with CAST(... AS TEXT) and INSERTed with
 * CAST(? AS INTEGER) to avoid float rounding in JS.
 */

import JSZip from 'jszip';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';

import type { CommonBackup, CommonChapter, CommonHistory, CommonManga } from './model';
import { numericSourceId } from './tachi';

let sqlPromise: Promise<SqlJsStatic> | null = null;

function sql(): Promise<SqlJsStatic> {
  sqlPromise ??= initSqlJs({ locateFile: () => wasmUrl });
  return sqlPromise;
}

function rows(db: Database, query: string): Array<Record<string, unknown>> {
  try {
    const result = db.exec(query);
    if (result.length === 0) return [];
    const { columns, values } = result[0];
    return values.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i]])));
  } catch {
    return [];
  }
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : v == null ? fallback : String(v));
const int = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

export async function parseTachimanga(bytes: Uint8Array): Promise<CommonBackup> {
  let outerZip: JSZip;
  try {
    outerZip = await JSZip.loadAsync(bytes);
  } catch (err) {
    throw new Error(`Failed to read outer ZIP: ${err}`);
  }

  const contentsZipEntry = outerZip.file('contents.zip');
  if (!contentsZipEntry) {
    throw new Error('Tachimanga backup: contents.zip not found');
  }

  let contentsZipData: Uint8Array;
  try {
    contentsZipData = await contentsZipEntry.async('uint8array');
  } catch (err) {
    throw new Error(`Failed to extract contents.zip: ${err}`);
  }

  let innerZip: JSZip;
  try {
    innerZip = await JSZip.loadAsync(contentsZipData);
  } catch (err) {
    throw new Error(`Failed to read inner ZIP: ${err}`);
  }

  const dbEntry = innerZip.file('tachimanga.db');
  if (!dbEntry) {
    throw new Error('Tachimanga backup: tachimanga.db not found');
  }

  let dbBytes: Uint8Array;
  try {
    dbBytes = await dbEntry.async('uint8array');
  } catch (err) {
    throw new Error(`Failed to extract tachimanga.db: ${err}`);
  }

  const SQL = await sql();
  const db = new SQL.Database(dbBytes);
  try {
    return loadFromDb(db);
  } finally {
    db.close();
  }
}

function loadFromDb(db: Database): CommonBackup {
  const categoryRows = rows(db, 'SELECT id, "name" FROM Category ORDER BY id');
  const categories = categoryRows.map((r) => str(r.name));
  // Category ids are 1-based sequential; map id -> index for robustness
  const categoryIndexById = new Map<number, number>(categoryRows.map((r, i) => [int(r.id), i]));

  const sources: Record<string, string> = {};
  for (const r of rows(db, 'SELECT CAST(id AS TEXT) AS id, "name" FROM "Source"')) {
    sources[str(r.id)] = str(r.name);
  }

  const chaptersByManga = new Map<number, CommonChapter[]>();
  const chapterUrlById = new Map<number, string>();
  for (const r of rows(db, 'SELECT * FROM Chapter')) {
    const url = str(r.real_url) || str(r.url);
    const chapter: CommonChapter = {
      url,
      title: str(r.name),
      scanlator: r.scanlator == null ? null : str(r.scanlator),
      read: int(r.read) !== 0,
      bookmark: int(r.bookmark) !== 0,
      lastPageRead: int(r.last_page_read),
      dateFetch: int(r.fetched_at),
      dateUpload: int(r.date_upload),
      chapterNumber: r.chapter_number == null ? null : Number(r.chapter_number),
      sourceOrder: int(r.source_order),
      lastModifiedAt: int(r.last_read_at),
    };
    const mangaId = int(r.manga);
    const list = chaptersByManga.get(mangaId) ?? [];
    list.push(chapter);
    chaptersByManga.set(mangaId, list);
    chapterUrlById.set(int(r.id), url);
  }

  const categoriesByManga = new Map<number, number[]>();
  for (const r of rows(db, 'SELECT category, manga FROM CategoryManga')) {
    const mangaId = int(r.manga);
    const list = categoriesByManga.get(mangaId) ?? [];
    const index = categoryIndexById.get(int(r.category));
    if (index !== undefined) list.push(index);
    categoriesByManga.set(mangaId, list);
  }

  const historyByManga = new Map<number, CommonHistory[]>();
  for (const r of rows(db, 'SELECT manga_id, last_chapter_id, last_read_at FROM History')) {
    const mangaId = int(r.manga_id);
    const list = historyByManga.get(mangaId) ?? [];
    list.push({
      url: chapterUrlById.get(int(r.last_chapter_id)) ?? String(int(r.last_chapter_id)),
      lastRead: int(r.last_read_at),
      readDuration: 0,
    });
    historyByManga.set(mangaId, list);
  }

  const manga: CommonManga[] = rows(
    db,
    'SELECT id, url, real_url, title, artist, author, description, genre, status, thumbnail_url, in_library, in_library_at, last_fetched_at, CAST("source" AS TEXT) AS source FROM Manga',
  ).map((r) => {
    const source = str(r.source);
    const id = int(r.id);
    return {
      source,
      sourceName: sources[source] ?? `Source ${source}`,
      url: str(r.real_url) || str(r.url),
      title: str(r.title),
      artist: str(r.artist),
      author: str(r.author),
      description: str(r.description),
      genres: str(r.genre)
        .split(', ')
        .filter((g) => g !== ''),
      status: int(r.status),
      thumbnailUrl: str(r.thumbnail_url),
      dateAdded: int(r.in_library_at),
      chapters: chaptersByManga.get(id) ?? [],
      categories: categoriesByManga.get(id) ?? [],
      history: historyByManga.get(id) ?? [],
      favorite: int(r.in_library) !== 0,
      lastModifiedAt: int(r.last_fetched_at),
    };
  });

  return { formatName: 'tachimanga', manga, categories, sources };
}

// ---------------------------------------------------------------------------
// Build (CommonBackup -> .tmb), following Dart toTachimangaBackup()
// ---------------------------------------------------------------------------

const SCHEMA: string[] = [
  'CREATE TABLE Category (id INTEGER PRIMARY KEY AUTOINCREMENT, "name" VARCHAR(64) NOT NULL, "order" INT DEFAULT 0 NOT NULL, is_default BOOLEAN DEFAULT 0 NOT NULL)',
  'CREATE TABLE CategoryManga (id INTEGER PRIMARY KEY AUTOINCREMENT, category INT NOT NULL, manga INT NOT NULL, CONSTRAINT fk_CategoryManga_category__id FOREIGN KEY (category) REFERENCES Category(id) ON DELETE RESTRICT ON UPDATE RESTRICT, CONSTRAINT fk_CategoryManga_manga__id FOREIGN KEY (manga) REFERENCES Manga(id) ON DELETE RESTRICT ON UPDATE RESTRICT)',
  'CREATE TABLE CategoryMeta (id INTEGER PRIMARY KEY AUTOINCREMENT, "key" VARCHAR(256) NOT NULL, "value" VARCHAR(4096) NOT NULL, category_ref INT NOT NULL, CONSTRAINT fk_CategoryMeta_category_ref__id FOREIGN KEY (category_ref) REFERENCES Category(id) ON DELETE CASCADE ON UPDATE RESTRICT)',
  'CREATE TABLE Chapter (id INTEGER PRIMARY KEY AUTOINCREMENT, url VARCHAR(2048) NOT NULL, "name" VARCHAR(512) NOT NULL, date_upload BIGINT DEFAULT 0 NOT NULL, chapter_number SINGLE DEFAULT -1.0 NOT NULL, scanlator VARCHAR(128) NULL, "read" BOOLEAN DEFAULT 0 NOT NULL, bookmark BOOLEAN DEFAULT 0 NOT NULL, last_page_read INT DEFAULT 0 NOT NULL, last_read_at BIGINT DEFAULT 0 NOT NULL, fetched_at BIGINT DEFAULT 0 NOT NULL, source_order INT NOT NULL, real_url VARCHAR(2048) NULL, is_downloaded BOOLEAN DEFAULT 0 NOT NULL, page_count INT DEFAULT -1 NOT NULL, manga INT NOT NULL, CONSTRAINT fk_Chapter_manga__id FOREIGN KEY (manga) REFERENCES Manga(id) ON DELETE RESTRICT ON UPDATE RESTRICT)',
  'CREATE TABLE ChapterMeta (id INTEGER PRIMARY KEY AUTOINCREMENT, "key" VARCHAR(256) NOT NULL, "value" VARCHAR(4096) NOT NULL, chapter_ref INT NOT NULL, CONSTRAINT fk_ChapterMeta_chapter_ref__id FOREIGN KEY (chapter_ref) REFERENCES Chapter(id) ON DELETE CASCADE ON UPDATE RESTRICT)',
  "CREATE TABLE Extension (id INTEGER PRIMARY KEY AUTOINCREMENT, apk_name VARCHAR(1024) NOT NULL, icon_url VARCHAR(2048) DEFAULT 'https://raw.githubusercontent.com/tachiyomiorg/tachiyomi/64ba127e7d43b1d7e6d58a6f5c9b2bd5fe0543f7/app/src/main/res/mipmap-xxxhdpi/ic_local_source.webp' NOT NULL, \"name\" VARCHAR(128) NOT NULL, pkg_name VARCHAR(128) NOT NULL, version_name VARCHAR(16) NOT NULL, version_code INT NOT NULL, lang VARCHAR(32) NOT NULL, is_nsfw BOOLEAN NOT NULL, is_installed BOOLEAN DEFAULT 0 NOT NULL, has_update BOOLEAN DEFAULT 0 NOT NULL, is_obsolete BOOLEAN DEFAULT 0 NOT NULL, class_name VARCHAR(1024) DEFAULT '' NOT NULL, pkg_factory VARCHAR(128) NULL, has_changelog BOOLEAN DEFAULT 0 NOT NULL, has_readme BOOLEAN DEFAULT 0 NOT NULL, repo_id INT DEFAULT 0 NOT NULL)",
  `CREATE TABLE History(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    create_at BIGINT DEFAULT 0 NOT NULL,
    update_at BIGINT DEFAULT 0 NOT NULL,
    is_delete BOOLEAN DEFAULT 0 NOT NULL,
    manga_id INTEGER NOT NULL,
    last_chapter_id INTEGER NOT NULL,
    last_read_at BIGINT DEFAULT 0 NOT NULL,
    UNIQUE (manga_id) ON CONFLICT REPLACE
)`,
  "CREATE TABLE Manga (id INTEGER PRIMARY KEY AUTOINCREMENT, url VARCHAR(2048) NOT NULL, title VARCHAR(512) NOT NULL, initialized BOOLEAN DEFAULT 0 NOT NULL, artist VARCHAR(512) NULL, author VARCHAR(512) NULL, description VARCHAR(2147483647) NULL, genre VARCHAR(2147483647) NULL, status INT DEFAULT 0 NOT NULL, thumbnail_url VARCHAR(2048) NULL, thumbnail_url_last_fetched BIGINT DEFAULT 0 NOT NULL, in_library BOOLEAN DEFAULT 0 NOT NULL, default_category BOOLEAN DEFAULT 1 NOT NULL, in_library_at BIGINT DEFAULT 0 NOT NULL, \"source\" BIGINT NOT NULL, real_url VARCHAR(2048) NULL, last_fetched_at BIGINT DEFAULT 0 NOT NULL, chapters_last_fetched_at BIGINT DEFAULT 0 NOT NULL, update_strategy VARCHAR(256) DEFAULT 'ALWAYS_UPDATE' NOT NULL, last_download_at BIGINT DEFAULT 0 NOT NULL)",
  'CREATE TABLE MangaMeta (id INTEGER PRIMARY KEY AUTOINCREMENT, "key" VARCHAR(256) NOT NULL, "value" VARCHAR(4096) NOT NULL, manga_ref INT NOT NULL, CONSTRAINT fk_MangaMeta_manga_ref__id FOREIGN KEY (manga_ref) REFERENCES Manga(id) ON DELETE CASCADE ON UPDATE RESTRICT)',
  'CREATE TABLE Migrations (version INT NOT NULL PRIMARY KEY, "name" VARCHAR(400) NOT NULL, executed_at TEXT NOT NULL)',
  'CREATE TABLE Page (id INTEGER PRIMARY KEY AUTOINCREMENT, "index" INT NOT NULL, url VARCHAR(2048) NOT NULL, imageUrl VARCHAR(2048) NULL, chapter INT NOT NULL, CONSTRAINT fk_Page_chapter__id FOREIGN KEY (chapter) REFERENCES Chapter(id) ON DELETE RESTRICT ON UPDATE RESTRICT)',
  'CREATE TABLE Repo (id INTEGER PRIMARY KEY AUTOINCREMENT, "type" INT DEFAULT 0 NOT NULL, "name" VARCHAR(1024) NOT NULL, meta_url VARCHAR(2048) NOT NULL, base_url VARCHAR(2048) NOT NULL, homepage VARCHAR(2048) NULL, deleted BOOLEAN DEFAULT 0 NOT NULL, create_at BIGINT DEFAULT 0 NOT NULL, update_at BIGINT DEFAULT 0 NOT NULL)',
  `CREATE TABLE Setting(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    create_at BIGINT DEFAULT 0 NOT NULL,
    update_at BIGINT DEFAULT 0 NOT NULL,
    is_delete BOOLEAN DEFAULT 0 NOT NULL,
    key VARCHAR(256) NOT NULL,
    value VARCHAR(2048) NOT NULL,
    UNIQUE (key) ON CONFLICT REPLACE
)`,
  'CREATE TABLE "Source" (id BIGINT NOT NULL, "name" VARCHAR(128) NOT NULL, lang VARCHAR(32) NOT NULL, extension INT NOT NULL, is_nsfw BOOLEAN DEFAULT 0 NOT NULL, is_direct BOOLEAN DEFAULT NULL, random_ua BOOLEAN DEFAULT NULL, CONSTRAINT fk_Source_extension__id FOREIGN KEY (extension) REFERENCES Extension(id) ON DELETE RESTRICT ON UPDATE RESTRICT)',
  `CREATE TABLE TrackRecord(
    id INTEGER NOT NULL PRIMARY KEY,
    manga_id INTEGER NOT NULL,
    sync_id INTEGER NOT NULL,
    remote_id INTEGER NOT NULL,
    library_id INTEGER,
    title TEXT NOT NULL,
    last_chapter_read REAL NOT NULL,
    total_chapters INTEGER NOT NULL,
    status INTEGER NOT NULL,
    score REAL NOT NULL,
    remote_url TEXT NOT NULL,
    start_date INTEGER NOT NULL,
    finish_date INTEGER NOT NULL,
    UNIQUE (manga_id, sync_id) ON CONFLICT REPLACE
)`,
  'CREATE UNIQUE INDEX Migrations_name ON Migrations ("name")',
  'CREATE INDEX idx_last_read_at ON History (last_read_at)',
];

export async function commonToTachimanga(backup: CommonBackup): Promise<Uint8Array> {
  const SQL = await sql();
  const db = new SQL.Database();
  try {
    for (const query of SCHEMA) db.run(query);

    // Categories — sequential 1-based ids
    backup.categories.forEach((name, index) => {
      db.run('INSERT INTO Category (id, "name", "order", is_default) VALUES (?, ?, ?, 0)', [index + 1, name, index]);
    });

    // Sources — BIGINT ids inserted via CAST from text
    const numericIds = new Map<string, string>();
    for (const [key, name] of Object.entries(backup.sources)) {
      const id = await numericSourceId(key);
      if (numericIds.has(id)) continue;
      numericIds.set(id, id);
      db.run('INSERT INTO "Source" (id, "name", lang, extension, is_nsfw) VALUES (CAST(? AS INTEGER), ?, \'\', 0, 0)', [
        id,
        name,
      ]);
    }

    let chapterId = 1;
    let categoryMangaId = 1;
    let historyId = 1;

    for (let mangaIndex = 0; mangaIndex < backup.manga.length; mangaIndex++) {
      const m = backup.manga[mangaIndex];
      const mangaId = mangaIndex + 1;
      const sourceId = await numericSourceId(m.source);

      db.run(
        `INSERT INTO Manga (
          id, url, title, initialized, artist, author, description, genre, status,
          thumbnail_url, thumbnail_url_last_fetched, in_library, default_category,
          in_library_at, "source", real_url, last_fetched_at, chapters_last_fetched_at,
          update_strategy, last_download_at
        ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, CAST(? AS INTEGER), NULL, 0, 0, '0', 0)`,
        [
          mangaId,
          m.url,
          m.title,
          m.artist || null,
          m.author || null,
          m.description || null,
          m.genres.length > 0 ? m.genres.join(', ') : null,
          m.status,
          m.thumbnailUrl || null,
          m.favorite ? 1 : 0,
          m.dateAdded,
          sourceId,
        ],
      );

      const chapterIdByUrl = new Map<string, number>();
      for (const ch of m.chapters) {
        const id = chapterId++;
        chapterIdByUrl.set(ch.url, id);
        db.run(
          `INSERT INTO Chapter (
            id, url, "name", date_upload, chapter_number, scanlator, "read", bookmark,
            last_page_read, last_read_at, fetched_at, source_order, real_url,
            is_downloaded, page_count, manga
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, ?)`,
          [
            id,
            ch.url,
            ch.title,
            ch.dateUpload,
            ch.chapterNumber ?? -1,
            ch.scanlator,
            ch.read ? 1 : 0,
            ch.bookmark ? 1 : 0,
            ch.lastPageRead,
            ch.lastModifiedAt,
            ch.dateFetch,
            ch.sourceOrder,
            mangaId,
          ],
        );
      }

      for (const categoryIndex of m.categories) {
        if (categoryIndex < 0 || categoryIndex >= backup.categories.length) continue;
        db.run('INSERT INTO CategoryManga (id, category, manga) VALUES (?, ?, ?)', [
          categoryMangaId++,
          categoryIndex + 1,
          mangaId,
        ]);
      }

      // History table has UNIQUE(manga_id): collapse to the latest entry
      if (m.history.length > 0) {
        const latest = m.history.reduce((a, b) => (a.lastRead >= b.lastRead ? a : b));
        db.run('INSERT INTO History (id, manga_id, last_chapter_id, last_read_at) VALUES (?, ?, ?, ?)', [
          historyId++,
          mangaId,
          chapterIdByUrl.get(latest.url) ?? 0,
          latest.lastRead,
        ]);
      }
    }

    const dbBytes = db.export();

    const meta = {
      name: `Converted from ${backup.formatName} (web)`,
      remoteBackup: false,
      downloaded: false,
      backupId: 0,
      updateAt: 0,
      type: 0,
      size: dbBytes.length,
      checksum: '',
      createAt: Math.floor(Date.now() / 1000),
      cloudBackup: false,
      version: 1,
      downloadProgress: 0,
      state: 0,
      extInfo: null,
    };

    const contents = zipSync(
      {
        'pref.json': strToU8('{}'),
        'pref-all.json': strToU8('{\n}'),
        'tachimanga.db': [dbBytes, { level: 0 }],
      },
      { level: 6 },
    );

    return zipSync({
      'meta.json': strToU8(JSON.stringify(meta)),
      'contents.zip': [contents, { level: 0 }],
    });
  } finally {
    db.close();
  }
}

/** Quick structural sniff used by format detection. */
export function looksLikeTachimanga(bytes: Uint8Array): boolean {
  try {
    const outer = unzipSync(bytes);
    return 'contents.zip' in outer && 'meta.json' in outer;
  } catch {
    return false;
  }
}

export function tachimangaMetaName(bytes: Uint8Array): string | null {
  try {
    const outer = unzipSync(bytes);
    const meta = JSON.parse(strFromU8(outer['meta.json'])) as { name?: string };
    return meta.name ?? null;
  } catch {
    return null;
  }
}
