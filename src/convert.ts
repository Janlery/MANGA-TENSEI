/**
 * Conversion orchestration: format ids, detection, parse-to-stats and the
 * conversion matrix.
 */

import { unzipSync } from 'fflate';

import { aidokuStats, aidokuToCommon, commonToAidoku, parseAidoku } from './formats/aidoku';
import { parseMangayomi } from './formats/mangayomi';
import { statsOf, type BackupStats, type CommonBackup } from './formats/model';
import { parsePaperback } from './formats/paperback';
import {
  commonToTachi,
  decodeTachi,
  encodeTachi,
  tachiToCommon,
  TACHI_FORKS,
  type TachiFork,
} from './formats/tachi';
import { commonToTachimanga, looksLikeTachimanga, parseTachimanga } from './formats/tachimanga';

export type FormatId = TachiFork | 'tachimanga' | 'aidoku' | 'paperback' | 'mangayomi';

export const FORMAT_LABELS: Record<FormatId, string> = {
  mihon: 'Mihon / Tachiyomi (.tachibk)',
  sy: 'TachiyomiSY (.tachibk)',
  j2k: 'TachiyomiJ2K (.tachibk)',
  yokai: 'Yokai (.tachibk)',
  neko: 'Neko (.tachibk)',
  tachimanga: 'Tachimanga (.tmb)',
  aidoku: 'Aidoku (.aib)',
  paperback: 'Paperback (.pas4)',
  mangayomi: 'Mangayomi (.backup)',
};

export const FORMAT_EXT: Record<FormatId, string> = {
  mihon: 'tachibk',
  sy: 'tachibk',
  j2k: 'tachibk',
  yokai: 'tachibk',
  neko: 'tachibk',
  tachimanga: 'tmb',
  aidoku: 'aib',
  paperback: 'pas4',
  mangayomi: 'backup',
};

export function isTachiFork(format: FormatId): format is TachiFork {
  return (TACHI_FORKS as string[]).includes(format);
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

export function detectFormat(fileName: string, bytes: Uint8Array): FormatId {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.aib')) return 'aidoku';
  if (lower.endsWith('.pas4')) return 'paperback';

  const isZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const isBplist =
    bytes.length >= 6 &&
    bytes[0] === 0x62 && // b
    bytes[1] === 0x70 && // p
    bytes[2] === 0x6c && // l
    bytes[3] === 0x69 && // i
    bytes[4] === 0x73 && // s
    bytes[5] === 0x74; // t

  if (isBplist) return 'aidoku';
  if (isGzip) return 'mihon';
  if (isZip) {
    if (looksLikeTachimanga(bytes)) return 'tachimanga';
    try {
      const files = unzipSync(bytes);
      const names = Object.keys(files);
      if (names.some((n) => n.startsWith('__MANGA_INFO') || n.startsWith('__LIBRARY_MANGA'))) return 'paperback';
      if (names.some((n) => n.endsWith('.db'))) return 'mangayomi';
    } catch {
      // fall through
    }
    if (lower.endsWith('.backup')) return 'mangayomi';
    return 'tachimanga';
  }
  return 'mihon';
}

// ---------------------------------------------------------------------------
// Parsing / stats
// ---------------------------------------------------------------------------

export interface ParseResult {
  common: CommonBackup;
  stats: BackupStats;
  /** Extra display line, e.g. backup name/version when available. */
  detail: string | null;
}

export async function parseBackup(format: FormatId, bytes: Uint8Array): Promise<ParseResult> {
  if (isTachiFork(format)) {
    const object = decodeTachi(bytes, format);
    const common = tachiToCommon(object, format);
    return { common, stats: statsOf(common), detail: null };
  }
  switch (format) {
    case 'tachimanga': {
      const common = await parseTachimanga(bytes);
      return { common, stats: statsOf(common), detail: null };
    }
    case 'aidoku': {
      const data = parseAidoku(bytes);
      const s = aidokuStats(data);
      const common = aidokuToCommon(data);
      const detail = [s.name, s.version ? `v${s.version}` : null].filter(Boolean).join(' · ') || null;
      return { common, stats: statsOf(common), detail };
    }
    case 'paperback': {
      const common = parsePaperback(bytes);
      return { common, stats: statsOf(common), detail: null };
    }
    case 'mangayomi': {
      const common = parseMangayomi(bytes);
      return { common, stats: statsOf(common), detail: null };
    }
  }
}

// ---------------------------------------------------------------------------
// Conversion matrix
// ---------------------------------------------------------------------------

/** Targets we can write. Paperback/Mangayomi are read-only in v1. */
export function targetsFor(source: FormatId): FormatId[] {
  const writable: FormatId[] = [...TACHI_FORKS, 'tachimanga', 'aidoku'];
  if (isTachiFork(source)) {
    // Same fork re-export is pointless; keep order: forks, tachimanga, aidoku
    return writable;
  }
  return writable;
}

export interface BilingualNote {
  zh: string;
  en: string;
}

export function conversionNote(source: FormatId, target: FormatId): BilingualNote | null {
  if (isTachiFork(source) && isTachiFork(target)) {
    return source === target
      ? {
          zh: '同格式重编码:数据原样往返,可用于校验文件。',
          en: 'Same-format re-encode: a lossless round-trip, handy for validating the file.',
        }
      : {
          zh: '分支间转换保留共有字段(含追踪/阅读记录),分支特有字段会被丢弃。',
          en: 'Cross-fork conversion keeps all shared fields (tracking and history included); fork-specific fields are dropped.',
        };
  }
  if (target === 'aidoku') {
    return {
      zh: '离线直转:沿用原图源名与漫画 URL,库/分类/章节/进度全部保留;Aidoku 能否联网更新取决于是否安装对应源的插件。',
      en: 'Offline direct conversion: original source names and manga URLs are kept — library, categories, chapters and progress all survive. Online updates in Aidoku depend on having a matching source plugin installed.',
    };
  }
  if (source === 'aidoku' && (isTachiFork(target) || target === 'tachimanga')) {
    return {
      zh: '离线直转:字符串源 ID 将被哈希为 63 位数字 ID,漫画以原 URL 写入;需在目标 App 中手动匹配图源。',
      en: 'Offline direct conversion: string source ids are hashed into 63-bit numeric ids and manga keep their original URLs — re-match sources manually in the target app.',
    };
  }
  if (target === 'tachimanga') {
    return {
      zh: '生成的 .tmb 含最小化偏好设置(pref)与完整数据库(库/分类/章节/阅读记录)。',
      en: 'The generated .tmb contains minimal preferences plus a full database (library, categories, chapters, history).',
    };
  }
  return null;
}

export async function convert(
  source: FormatId,
  target: FormatId,
  bytes: Uint8Array,
  parsed: CommonBackup,
): Promise<Uint8Array> {
  // Fork <-> fork: protobuf object pass-through preserves everything shared
  if (isTachiFork(source) && isTachiFork(target)) {
    const object = decodeTachi(bytes, source);
    return encodeTachi(object, target);
  }
  if (isTachiFork(target)) {
    return commonToTachi(parsed, target);
  }
  switch (target) {
    case 'tachimanga':
      return commonToTachimanga(parsed);
    case 'aidoku':
      return commonToAidoku(parsed);
    default:
      throw new Error(`Unsupported target format: ${target}`);
  }
}
