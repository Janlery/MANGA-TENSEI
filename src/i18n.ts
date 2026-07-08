/** Tiny i18n: static nodes carry data-i18n keys; dynamic strings use t(). */

export type Lang = 'zh' | 'en';

const STRINGS: Record<Lang, Record<string, string>> = {
  zh: {
    docTitle: '漫画转生 MANGA TENSEI',
    sysReady: '系统就绪 · 全程本地处理',
    sysReading: '读取文件中…',
    sysLoadFailed: '读取失败',
    sysParsing: '解析中…',
    sysParsed: '解析成功 · 可以转换',
    sysParseFailed: '解析失败',
    sysConverting: '转换中…',
    sysConverted: '转换完成!',
    sysConvertFailed: '转换失败',
    heroSub: '所有转换都在你的浏览器里完成——文件绝不离开设备。',
    heroFormats: 'Mihon · Tachiyomi 系 · Tachimanga · Aidoku · Paperback · Mangayomi',
    sfxHero: '唰!',
    panel1No: '第1格',
    panel1Title: '选择备份文件',
    bubbleText: '把备份文件丢进来!',
    bubbleHint: '点击选择或直接拖入',
    dropAria: '选择或拖入备份文件',
    clearBtn: '移除',
    panel2No: '第2格',
    panel2Title: '确认格式',
    srcLabel: '源格式(已自动识别)',
    dstLabel: '目标格式',
    sfxArrow: '变!!',
    panel3No: '第3格',
    panel3Title: '转换',
    burstZh: '转换并下载',
    footerEnd: '— 完 —',
    langBtn: 'EN',
    statusParsing: '解析中…',
    statusConverting: '转换中…',
    statusReadFailPrefix: '读取失败:',
    statusParseFailPrefix: '解析失败:',
    statusParseFailHint: '\n源格式选择可能不正确,请在上方手动切换。',
    statusConvertFailPrefix: '转换失败:',
    statusDone: '完成 → {name}({size})已开始下载。',
    statManga: '漫画',
    statChapters: '章节',
    statHistory: '阅读记录',
    statCategories: '分类',
    statSources: '图源',
  },
  en: {
    docTitle: 'MANGA TENSEI — Manga Backup Converter',
    sysReady: 'System ready · 100% local',
    sysReading: 'Reading file…',
    sysLoadFailed: 'Load failed',
    sysParsing: 'Parsing…',
    sysParsed: 'Parsed · ready to convert',
    sysParseFailed: 'Parse failed',
    sysConverting: 'Converting…',
    sysConverted: 'Converted!',
    sysConvertFailed: 'Convert failed',
    heroSub: 'Everything converts right in your browser — files never leave your device.',
    heroFormats: 'Mihon · Tachiyomi forks · Tachimanga · Aidoku · Paperback · Mangayomi',
    sfxHero: 'WHOOSH!',
    panel1No: 'PANEL 1',
    panel1Title: 'Choose a backup file',
    bubbleText: 'Drop your backup here!',
    bubbleHint: 'Click to browse, or drag & drop',
    dropAria: 'Choose or drop a backup file',
    clearBtn: 'Remove',
    panel2No: 'PANEL 2',
    panel2Title: 'Confirm formats',
    srcLabel: 'Source (auto-detected)',
    dstLabel: 'Target format',
    sfxArrow: 'ZAP!!',
    panel3No: 'PANEL 3',
    panel3Title: 'Convert',
    burstZh: 'Convert & Download',
    footerEnd: '— END —',
    langBtn: '中文',
    statusParsing: 'Parsing…',
    statusConverting: 'Converting…',
    statusReadFailPrefix: 'Failed to read file: ',
    statusParseFailPrefix: 'Parse failed: ',
    statusParseFailHint: '\nThe source format may be wrong — try switching it above.',
    statusConvertFailPrefix: 'Conversion failed: ',
    statusDone: 'Done → {name} ({size}) — download started.',
    statManga: 'MANGA',
    statChapters: 'CHAPTERS',
    statHistory: 'HISTORY',
    statCategories: 'CATEGORIES',
    statSources: 'SOURCES',
  },
};

let current: Lang = detectLang();

function detectLang(): Lang {
  const saved = localStorage.getItem('lang');
  if (saved === 'zh' || saved === 'en') return saved;
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export function getLang(): Lang {
  return current;
}

export function t(key: string): string {
  return STRINGS[current][key] ?? STRINGS.zh[key] ?? key;
}

export function format(key: string, params: Record<string, string>): string {
  let text = t(key);
  for (const [k, v] of Object.entries(params)) {
    text = text.replace(`{${k}}`, v);
  }
  return text;
}

/** Replace textContent of every [data-i18n] node and sync metadata. */
export function applyStatic(): void {
  document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'en';
  document.title = t('docTitle');
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = el.dataset.i18n;
    if (key) el.textContent = t(key);
  }
  document.getElementById('drop')?.setAttribute('aria-label', t('dropAria'));
}

export function toggleLang(): Lang {
  current = current === 'zh' ? 'en' : 'zh';
  localStorage.setItem('lang', current);
  applyStatic();
  return current;
}
