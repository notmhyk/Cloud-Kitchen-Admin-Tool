import Papa from 'papaparse';
import * as XLSX from 'xlsx';

export interface ParsedTable {
  columns: string[];
  rows: Record<string, unknown>[];
}

/**
 * Decodes ArrayBuffer with UTF-8 (stripping BOM), falling back to Latin-1 (windows-1252 / iso-8859-1).
 */
export function decodeCsvBytes(buffer: ArrayBuffer): string {
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return utf8.replace(/^\ufeff/, '');
  } catch {
    const latin1 = new TextDecoder('iso-8859-1').decode(buffer);
    return latin1.replace(/^\ufeff/, '');
  }
}

export function parseCsvText(text: string): ParsedTable {
  const cleaned = text.replace(/^\ufeff/, '');
  const result = Papa.parse<Record<string, unknown>>(cleaned, {
    header: true,
    skipEmptyLines: true,
    dynamicTyping: false,
  });

  const columns = result.meta.fields ? [...result.meta.fields] : [];
  const rows = (result.data || []).map((r) => {
    const out: Record<string, unknown> = {};
    for (const c of columns) {
      const val = r[c];
      out[c] = val === undefined ? '' : val;
    }
    return out;
  });

  return { columns, rows };
}

export function parseCsvRawRows(text: string): string[][] {
  const cleaned = text.replace(/^\ufeff/, '');
  const result = Papa.parse<string[]>(cleaned, {
    header: false,
    skipEmptyLines: false,
  });
  // Drop trailing completely-empty line from final newline
  const rows = result.data || [];
  while (rows.length > 0 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') {
    rows.pop();
  }
  return rows;
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedTable> {
  const nameLower = file.name.toLowerCase();
  const buffer = await file.arrayBuffer();

  if (nameLower.endsWith('.csv')) {
    const text = decodeCsvBytes(buffer);
    return parseCsvText(text);
  }

  // Excel (.xlsx / .xls)
  const wb = XLSX.read(buffer, { type: 'array', raw: false });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return { columns: [], rows: [] };
  const ws = wb.Sheets[firstSheetName];
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (aoa.length === 0) return { columns: [], rows: [] };

  const rawHeaders = aoa[0].map((h, idx) => {
    const s = String(h ?? '').trim();
    return s || `Unnamed: ${idx}`;
  });
  const rows: Record<string, unknown>[] = [];
  for (let i = 1; i < aoa.length; i++) {
    const arr = aoa[i];
    if (!arr || arr.every((v) => v === '' || v === null || v === undefined)) continue;
    const obj: Record<string, unknown> = {};
    rawHeaders.forEach((col, cIdx) => {
      obj[col] = arr[cIdx] ?? '';
    });
    rows.push(obj);
  }
  return { columns: rawHeaders, rows };
}

export function toCsvString(columns: string[], rows: Record<string, unknown>[]): string {
  const data = rows.map((r) => columns.map((c) => r[c] ?? ''));
  return Papa.unparse({ fields: columns, data });
}

export function toCsvFromRawRows(rows: string[][], withBom = false): string {
  const body = Papa.unparse(rows);
  return withBom ? '\ufeff' + body : body;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(content: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  downloadBlob(new Blob([content], { type: mime }), filename);
}

export function downloadUint8Array(bytes: Uint8Array, filename: string, mime: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  downloadBlob(new Blob([copy.buffer], { type: mime }), filename);
}

export async function fetchAssetAsBase64(assetPath: string): Promise<string> {
  try {
    const res = await fetch(assetPath);
    if (!res.ok) return '';
    const blob = await res.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}
