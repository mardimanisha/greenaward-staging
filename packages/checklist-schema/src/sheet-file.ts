/** Reads the first sheet of an Excel file (.xlsx), or a CSV file, into lines of cells. No formulas are run: Excel's last saved values are used. */
import { strFromU8, unzipSync } from 'fflate';
import type { FileCell } from './co2';

export type Line = readonly [line: number, cells: readonly FileCell[]];
const MAX_UNPACKED = 300 * 1024 * 1024;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => (s.includes('&') ? s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, hex?: string, dec?: string, name?: string) => {
  const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : 0;
  return name ? ENTITIES[name] ?? m : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
}) : s);
/** The text of a cell or shared string: all its <t> parts, without phonetic hints. */
const texts = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map((m) => decode(m[1] ?? '')).join('');
const attr = (s: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(s)?.[1];
const column = (ref: string) => { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0) - 64; if (c < 1 || c > 26) break; n = n * 26 + c; } return n - 1; };

function* xlsx(bytes: Uint8Array): Generator<Line> {
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(f.name)) return false;
      if (f.originalSize > MAX_UNPACKED) throw new Error('This file is too large.');
      return true;
    },
  });
  const part = (name: string) => { const f = files[name]; delete files[name]; return f ? strFromU8(f) : ''; };
  const first = attr(/<sheet\b([^>]*)>/.exec(part('xl/workbook.xml'))?.[1] ?? '', 'r:id');
  const rel = [...part('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*)>/g)].map((m) => m[1]!).find((r) => attr(r, 'Id') === first);
  const target = (rel && attr(rel, 'Target')) ?? 'worksheets/sheet1.xml';
  const strings = [...part('xl/sharedStrings.xml').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => texts(m[1] ?? ''));
  const xml = part(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  if (!xml) throw new Error('This Excel file has no sheet we can read.');
  let n = 0;
  for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    n = Number(attr(row[1]!, 'r')) || n + 1;
    const cells: FileCell[] = [];
    for (const c of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1]!, 'r'), type = attr(c[1]!, 't'), body = c[2] ?? '';
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      const value = type === 'inlineStr' ? texts(body) : v === undefined || type === 'e' ? null : type === 's' ? strings[Number(v)] ?? null : type === 'str' || type === 'd' ? decode(v) : type === 'b' ? v : Number(v);
      cells[ref ? column(ref) : cells.length] = value;
    }
    yield [n, Array.from(cells)];
  }
}

function* csv(s: string): Generator<Line> {
  const head = s.slice(0, s.search(/[\r\n]|$/));
  const sep = [';', '\t', ','].map((c) => [c, head.split(c).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  let cells: string[] = [], cell = '', quoted = false, n = 1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) { if (ch !== '"') cell += ch; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (ch === '"' && !cell) quoted = true;
    else if (ch === sep) { cells.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      cells.push(cell); yield [n++, cells]; cells = []; cell = '';
    } else cell += ch;
  }
  if (cell || cells.length) { cells.push(cell); yield [n, cells]; }
}

export function sheetLines(bytes: Uint8Array): Generator<Line> {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return xlsx(bytes);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('This is an old Excel file (.xls). Save it as .xlsx and try again.');
  return csv(new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(bytes));
}
