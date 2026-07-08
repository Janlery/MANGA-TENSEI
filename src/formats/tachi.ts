/**
 * Tachiyomi-family backups: `.tachibk` / `.proto.gz` — gzip + protobuf.
 *
 * Schemas are the repo's own .proto files (mihon / sy / j2k / yokai / neko),
 * parsed at runtime with protobufjs. Fork-to-fork conversion round-trips
 * through toObject/fromObject so shared fields survive and fork-specific
 * fields are dropped, mirroring the Dart implementation's JSON round-trip.
 */

import { gunzipSync, gzipSync } from 'fflate';
import protobuf from 'protobufjs';

import type { CommonBackup, CommonChapter, CommonManga } from './model';

import protoJ2k from '../proto/schema_j2k.proto?raw';
import protoMihon from '../proto/schema_mihon.proto?raw';
import protoNeko from '../proto/schema_neko.proto?raw';
import protoSy from '../proto/schema_sy.proto?raw';
import protoYokai from '../proto/schema_yokai.proto?raw';

export type TachiFork = 'mihon' | 'sy' | 'j2k' | 'yokai' | 'neko';

export const TACHI_FORKS: TachiFork[] = ['mihon', 'sy', 'j2k', 'yokai', 'neko'];

const SCHEMAS: Record<TachiFork, string> = {
  mihon: protoMihon,
  sy: protoSy,
  j2k: protoJ2k,
  yokai: protoYokai,
  neko: protoNeko,
};

const rootCache = new Map<TachiFork, protobuf.Type>();

function backupType(fork: TachiFork): protobuf.Type {
  let type = rootCache.get(fork);
  if (!type) {
    const parsed = protobuf.parse(SCHEMAS[fork], { keepCase: true });
    type = parsed.root.lookupType('Backup');
    rootCache.set(fork, type);
  }
  return type;
}

const TO_OBJECT_OPTIONS: protobuf.IConversionOptions = {
  longs: String,
  enums: Number,
  defaults: false,
  arrays: true,
};

/** Decoded protobuf Backup as a plain JS object (longs as strings). */
export type TachiObject = Record<string, unknown>;

export function decodeTachi(bytes: Uint8Array, fork: TachiFork): TachiObject {
  const raw = gunzipSync(bytes);
  const type = backupType(fork);
  const message = type.decode(raw);
  return type.toObject(message, TO_OBJECT_OPTIONS) as TachiObject;
}

export function encodeTachi(object: TachiObject, fork: TachiFork): Uint8Array {
  const type = backupType(fork);
  const message = type.fromObject(object);
  return gzipSync(type.encode(message).finish());
}

// ---------------------------------------------------------------------------
// TachiObject -> CommonBackup
// ---------------------------------------------------------------------------

interface RawChapter {
  url?: string;
  name?: string;
  scanlator?: string;
  read?: boolean;
  bookmark?: boolean;
  lastPageRead?: string | number;
  dateFetch?: string | number;
  dateUpload?: string | number;
  chapterNumber?: number;
  sourceOrder?: string | number;
  lastModifiedAt?: string | number;
}

interface RawHistory {
  url?: string;
  lastRead?: string | number;
  readDuration?: string | number;
}

interface RawManga {
  source?: string | number;
  url?: string;
  title?: string;
  artist?: string;
  author?: string;
  description?: string;
  genre?: string[];
  status?: number;
  thumbnailUrl?: string;
  dateAdded?: string | number;
  chapters?: RawChapter[];
  categories?: Array<string | number>;
  history?: RawHistory[];
  favorite?: boolean;
  lastModifiedAt?: string | number;
}

function num(value: string | number | undefined | null, fallback = 0): number {
  if (value === undefined || value === null) return fallback;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function tachiToCommon(object: TachiObject, formatName: string): CommonBackup {
  const rawCategories = (object.backupCategories ?? []) as Array<{ name?: string }>;
  const categories = rawCategories.map((c, i) => c.name ?? `Category ${i}`);

  const sources: Record<string, string> = {};
  for (const s of (object.backupSources ?? []) as Array<{ sourceId?: string | number; name?: string }>) {
    const id = String(s.sourceId ?? '');
    if (id) sources[id] = s.name ?? `Source ${id}`;
  }

  const manga: CommonManga[] = ((object.backupManga ?? []) as RawManga[]).map((m) => {
    const source = String(m.source ?? '0');
    const chapters: CommonChapter[] = (m.chapters ?? []).map((ch) => ({
      url: ch.url ?? '',
      title: ch.name ?? '',
      scanlator: ch.scanlator || null,
      read: ch.read ?? false,
      bookmark: ch.bookmark ?? false,
      lastPageRead: num(ch.lastPageRead),
      dateFetch: num(ch.dateFetch),
      dateUpload: num(ch.dateUpload),
      chapterNumber: ch.chapterNumber !== undefined && ch.chapterNumber >= 0 ? ch.chapterNumber : null,
      sourceOrder: num(ch.sourceOrder),
      lastModifiedAt: num(ch.lastModifiedAt),
    }));

    return {
      source,
      sourceName: sources[source] ?? `Source ${source}`,
      url: m.url ?? '',
      title: m.title ?? '',
      artist: m.artist ?? '',
      author: m.author ?? '',
      description: m.description ?? '',
      genres: m.genre ?? [],
      status: m.status ?? 0,
      thumbnailUrl: m.thumbnailUrl ?? '',
      dateAdded: num(m.dateAdded),
      chapters,
      categories: (m.categories ?? []).map((c) => num(c)),
      history: (m.history ?? []).map((h) => ({
        url: h.url ?? '',
        lastRead: num(h.lastRead),
        readDuration: num(h.readDuration),
      })),
      favorite: m.favorite ?? true,
      lastModifiedAt: num(m.lastModifiedAt),
    };
  });

  return { formatName, manga, categories, sources };
}

// ---------------------------------------------------------------------------
// CommonBackup -> TachiObject (ported from python_lite's tachi_writer.py)
// ---------------------------------------------------------------------------

export async function commonToTachi(backup: CommonBackup, fork: TachiFork): Promise<Uint8Array> {
  const sourceIds = new Map<string, string>();
  for (const m of backup.manga) {
    if (!sourceIds.has(m.source)) {
      sourceIds.set(m.source, await numericSourceId(m.source));
    }
  }

  const backupManga = backup.manga.map((m) => ({
    source: sourceIds.get(m.source) ?? '0',
    url: m.url,
    title: m.title,
    artist: m.artist,
    author: m.author,
    description: m.description,
    genre: m.genres,
    status: m.status,
    thumbnailUrl: m.thumbnailUrl,
    dateAdded: String(m.dateAdded),
    viewer: 0,
    chapters: m.chapters.map((ch) => ({
      url: ch.url,
      name: ch.title,
      scanlator: ch.scanlator ?? '',
      read: ch.read,
      bookmark: ch.bookmark,
      lastPageRead: String(ch.lastPageRead),
      dateFetch: String(ch.dateFetch),
      dateUpload: String(ch.dateUpload),
      chapterNumber: ch.chapterNumber ?? -1,
      sourceOrder: String(ch.sourceOrder),
      lastModifiedAt: String(ch.lastModifiedAt),
      version: '1',
    })),
    categories: m.categories.filter((c) => c >= 0 && c < backup.categories.length).map(String),
    favorite: m.favorite,
    chapterFlags: 0,
    viewer_flags: 0,
    history: m.history.map((h) => ({
      url: h.url,
      lastRead: String(h.lastRead),
      readDuration: String(h.readDuration),
    })),
    updateStrategy: 0,
    lastModifiedAt: String(m.lastModifiedAt),
    favoriteModifiedAt: '0',
    version: '1',
    initialized: true,
  }));

  const backupCategories = backup.categories.map((name, index) => ({
    name,
    order: String(index),
    id: String(index),
    flags: '1',
  }));

  const seen = new Set<string>();
  const backupSources: Array<{ name: string; sourceId: string }> = [];
  for (const [key, name] of Object.entries(backup.sources)) {
    const id = sourceIds.get(key) ?? (await numericSourceId(key));
    if (seen.has(id)) continue;
    seen.add(id);
    backupSources.push({ name, sourceId: id });
  }

  return encodeTachi({ backupManga, backupCategories, backupSources }, fork);
}

/**
 * Map a source id to a Tachiyomi int64 id (as decimal string). Numeric ids
 * pass through; string ids (Aidoku/Paperback) are hashed with SHA-1 and
 * truncated to 63 bits — same scheme as python_lite.
 */
export async function numericSourceId(sourceKey: string): Promise<string> {
  if (/^-?\d+$/.test(sourceKey)) return sourceKey;
  const digest = await sha1(new TextEncoder().encode(sourceKey));
  let value = 0n;
  for (let i = 0; i < 8; i++) {
    value = (value << 8n) | BigInt(digest[i]);
  }
  return (value & ((1n << 63n) - 1n)).toString();
}

async function sha1(data: Uint8Array): Promise<Uint8Array> {
  const buffer = await crypto.subtle.digest('SHA-1', data as BufferSource);
  return new Uint8Array(buffer);
}
