import './style.css';

import {
  convert,
  conversionNote,
  detectFormat,
  FORMAT_EXT,
  FORMAT_LABELS,
  parseBackup,
  targetsFor,
  type FormatId,
} from './convert';
import type { BackupStats, CommonBackup } from './formats/model';
import { applyStatic, format as tf, getLang, t, toggleLang } from './i18n';

const $ = <T extends HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`missing element: ${selector}`);
  return el;
};

const drop = $('#drop');
const fileInput = $<HTMLInputElement>('#fileInput');
const fileInfo = $('#fileInfo');
const fileNameEl = $('#fileName');
const fileSizeEl = $('#fileSize');
const clearFileBtn = $('#clearFile');
const stepFormat = $('#stepFormat');
const stepConvert = $('#stepConvert');
const srcSelect = $<HTMLSelectElement>('#srcFormat');
const dstSelect = $<HTMLSelectElement>('#dstFormat');
const statsEl = $('#stats');
const targetNote = $('#targetNote');
const convertBtn = $<HTMLButtonElement>('#convertBtn');
const progressEl = $('#progress');
const statusLine = $('#statusLine');
const systemDot = $('#systemDot');
const systemLabel = $('#systemLabel');

interface LoadedFile {
  name: string;
  bytes: Uint8Array;
  format: FormatId;
  parsed: CommonBackup | null;
}

let loaded: LoadedFile | null = null;
let progressTimer: number | null = null;
let lastStats: BackupStats | null = null;
let lastDetail: string | null = null;

applyStatic();

const langToggle = $('#langToggle');
langToggle.addEventListener('click', () => {
  toggleLang();
  if (lastStats) renderStats(lastStats, lastDetail);
  updateNote();
});

// ---------------------------------------------------------------------------
// File loading
// ---------------------------------------------------------------------------

drop.addEventListener('click', () => fileInput.click());
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void loadFile(file);
});
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('hover');
});
drop.addEventListener('dragleave', () => drop.classList.remove('hover'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('hover');
  const file = e.dataTransfer?.files[0];
  if (file) void loadFile(file);
});
clearFileBtn.addEventListener('click', () => {
  loaded = null;
  lastStats = null;
  lastDetail = null;
  fileInput.value = '';
  fileInfo.hidden = true;
  stepFormat.hidden = true;
  stepConvert.hidden = true;
  setStatus(null);
  setSystem(t('sysReady'), 'idle');
});

async function loadFile(file: File): Promise<void> {
  try {
    setSystem(t('sysReading'), 'busy');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const format = detectFormat(file.name, bytes);
    loaded = { name: file.name, bytes, format, parsed: null };

    fileNameEl.textContent = file.name;
    fileSizeEl.textContent = formatSize(bytes.length);
    fileInfo.hidden = false;

    fillSelect(srcSelect, Object.keys(FORMAT_LABELS) as FormatId[], format);
    stepFormat.hidden = false;
    setStatus(null);
    await reparse();
  } catch (error) {
    setSystem(t('sysLoadFailed'), 'error');
    setStatus(`${t('statusReadFailPrefix')}${describe(error)}`, 'err');
  }
}

srcSelect.addEventListener('change', () => void reparse());
dstSelect.addEventListener('change', updateNote);

async function reparse(): Promise<void> {
  if (!loaded) return;
  const format = srcSelect.value as FormatId;
  loaded.format = format;
  loaded.parsed = null;

  statsEl.hidden = true;
  stepConvert.hidden = true;
  setSystem(t('sysParsing'), 'busy');
  setStatus(t('statusParsing'), null);

  try {
    const result = await parseBackup(format, loaded.bytes);
    loaded.parsed = result.common;
    lastStats = result.stats;
    lastDetail = result.detail;

    renderStats(result.stats, result.detail);
    fillSelect(dstSelect, targetsFor(format), defaultTarget(format));
    updateNote();

    stepConvert.hidden = false;
    setStatus(null);
    setSystem(t('sysParsed'), 'ok');
  } catch (error) {
    setSystem(t('sysParseFailed'), 'error');
    setStatus(`${t('statusParseFailPrefix')}${describe(error)}${t('statusParseFailHint')}`, 'err');
  }
}

function defaultTarget(source: FormatId): FormatId {
  if (source === 'aidoku') return 'mihon';
  return 'aidoku';
}

function updateNote(): void {
  if (!loaded) return;
  const note = conversionNote(srcSelect.value as FormatId, dstSelect.value as FormatId);
  targetNote.textContent = note ? note[getLang()] : '';
  targetNote.hidden = note === null;
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

convertBtn.addEventListener('click', () => void runConvert());

async function runConvert(): Promise<void> {
  if (!loaded?.parsed) return;
  const source = srcSelect.value as FormatId;
  const target = dstSelect.value as FormatId;

  convertBtn.disabled = true;
  startProgress();
  setSystem(t('sysConverting'), 'busy');
  setStatus(t('statusConverting'), null);

  try {
    const output = await convert(source, target, loaded.bytes, loaded.parsed);
    const base = loaded.name.replace(/\.[^.]+$/, '');
    const outName = `${base}_${target}.${FORMAT_EXT[target]}`;
    download(output, outName);
    setStatus(tf('statusDone', { name: outName, size: formatSize(output.length) }), 'ok');
    setSystem(t('sysConverted'), 'ok');
  } catch (error) {
    setStatus(`${t('statusConvertFailPrefix')}${describe(error)}`, 'err');
    setSystem(t('sysConvertFailed'), 'error');
  } finally {
    stopProgress();
    convertBtn.disabled = false;
  }
}

function download(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes.slice().buffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------

function fillSelect(select: HTMLSelectElement, formats: FormatId[], selected: FormatId): void {
  select.textContent = '';
  for (const format of formats) {
    const option = document.createElement('option');
    option.value = format;
    option.textContent = FORMAT_LABELS[format];
    option.selected = format === selected;
    select.append(option);
  }
}

function renderStats(stats: BackupStats, detail: string | null): void {
  statsEl.textContent = '';
  const entries: Array<[number, string]> = [
    [stats.manga, t('statManga')],
    [stats.chapters, t('statChapters')],
    [stats.history, t('statHistory')],
    [stats.categories, t('statCategories')],
    [stats.sources, t('statSources')],
  ];
  entries.forEach(([value, label], index) => {
    const stat = document.createElement('div');
    stat.className = 'stat seq-item';
    stat.style.animationDelay = `${index * 50}ms`;
    const num = document.createElement('div');
    num.className = 'num';
    num.textContent = String(value);
    const lbl = document.createElement('div');
    lbl.className = 'lbl';
    lbl.textContent = label;
    stat.append(num, lbl);
    statsEl.append(stat);
  });
  if (detail) {
    const line = document.createElement('div');
    line.className = 'stat seq-item';
    line.style.animationDelay = `${entries.length * 50}ms`;
    const lbl = document.createElement('div');
    lbl.className = 'lbl';
    lbl.textContent = detail;
    line.append(lbl);
    statsEl.append(line);
  }
  statsEl.hidden = false;
}

function setStatus(message: string | null, kind: 'ok' | 'err' | null = null): void {
  if (message === null) {
    statusLine.hidden = true;
    statusLine.textContent = '';
    statusLine.className = 'status mono';
    return;
  }
  statusLine.hidden = false;
  statusLine.textContent = message;
  statusLine.className = `status mono${kind ? ` ${kind}` : ''}`;
}

function setSystem(label: string, state: 'idle' | 'busy' | 'ok' | 'error'): void {
  systemLabel.textContent = label;
  systemDot.className = 'led-dot';
  if (state === 'busy') systemDot.classList.add('is-blinking');
  if (state === 'error') systemDot.classList.add('err');
}

function startProgress(): void {
  progressEl.hidden = false;
  const dots = [...progressEl.querySelectorAll('i')];
  let lit = 0;
  dots.forEach((d) => (d.className = ''));
  progressTimer = window.setInterval(() => {
    if (lit < dots.length) {
      dots.forEach((d, i) => {
        d.className = i < lit ? 'on' : i === lit ? 'now' : '';
      });
      lit += 1;
    } else {
      lit = 0;
    }
  }, 150);
}

function stopProgress(): void {
  if (progressTimer !== null) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
  const dots = [...progressEl.querySelectorAll('i')];
  dots.forEach((d) => (d.className = 'on'));
  setTimeout(() => {
    progressEl.hidden = true;
    dots.forEach((d) => (d.className = ''));
  }, 600);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
