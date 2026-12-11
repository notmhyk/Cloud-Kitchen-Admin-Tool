import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { lookupBranch } from './mapping';

export const MONTH_NAMES: Record<number, string> = {
  1: 'January',
  2: 'February',
  3: 'March',
  4: 'April',
  5: 'May',
  6: 'June',
  7: 'July',
  8: 'August',
  9: 'September',
  10: 'October',
  11: 'November',
  12: 'December',
};

const MONTH_NAME_TO_NUM: Record<string, number> = Object.fromEntries(
  Object.entries(MONTH_NAMES).map(([k, v]) => [v.toLowerCase(), Number(k)])
);

const SHORT_MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export interface ParsedDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export interface DataTable {
  columns: string[];
  rows: Record<string, unknown>[];
}

export interface ProcessedGrabResult {
  rows: Record<string, unknown>[];
  columns: string[];
  dateCol: string;
  merchantCol: string;
  netSalesCol: string;
}

export interface ProcessedPandaResult {
  rows: Record<string, unknown>[];
  columns: string[];
  dateCol: string;
  outletCol: string;
  salesCol: string;
  ordersCol: string;
}

export interface SummaryTable {
  columns: string[];
  rows: Record<string, unknown>[];
}

export interface ReportLogos {
  logoB64: string;
  grabB64: string;
  pandaB64: string;
}

/**
 * Exact port of find_date_column(columns) in createReport.py.
 */
export function findDateColumn(columns: string[]): string | null {
  const p1 = new Set([
    'order date',
    'order_date',
    'transaction date',
    'transaction_date',
    'date',
    'created_at',
    'created at',
    'date_created',
  ]);
  for (const c of columns) {
    if (p1.has(c.toLowerCase().trim())) return c;
  }

  for (const c of columns) {
    const cl = c.toLowerCase().trim();
    if (['order date', 'transaction date', 'date created', 'order_time'].some((k) => cl.includes(k))) {
      return c;
    }
  }

  for (const c of columns) {
    const cl = c.toLowerCase().trim();
    if (
      cl.includes('date') &&
      !['payout', 'settlement', 'delivery', 'update', 'modified', 'paid'].some((k) => cl.includes(k))
    ) {
      return c;
    }
  }

  for (const c of columns) {
    if (c.toLowerCase().trim().includes('date')) return c;
  }

  return null;
}

function isValidYMD(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function normalizeTwoDigitYear(y: number): number {
  if (y >= 100) return y;
  return y >= 70 ? 1900 + y : 2000 + y;
}

/**
 * Parse a single date string using dayfirst preference, supporting ISO, DD/MM/YYYY, MM/DD/YYYY,
 * named months ("01 Sep 2026", "Sep 1, 2026"), and timestamps.
 */
function parseSingleDate(raw: unknown, dayFirst: boolean): ParsedDate | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object' && 'year' in (raw as Record<string, unknown>)) {
    const pd = raw as ParsedDate;
    return isValidYMD(pd.year, pd.month, pd.day) ? pd : null;
  }
  const s = String(raw).trim();
  if (!s || s.toLowerCase() === 'nan' || s.toLowerCase() === 'nat' || s.toLowerCase() === 'none') {
    return null;
  }

  // 1. ISO YYYY-MM-DD or YYYY/MM/DD (with optional time)
  const isoMatch = /^(\d{4})[/\-](\d{1,2})[/\-](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    return isValidYMD(y, m, d) ? { year: y, month: m, day: d } : null;
  }

  // 2. Numeric D/M/Y or M/D/Y (with optional time)
  const numMatch = /^(\d{1,2})[/\-](\d{1,2})[/\-](\d{2,4})(?:[T\s].*)?$/.exec(s);
  if (numMatch) {
    const a = Number(numMatch[1]);
    const b = Number(numMatch[2]);
    const y = normalizeTwoDigitYear(Number(numMatch[3]));
    if (dayFirst) {
      if (isValidYMD(y, b, a)) return { year: y, month: b, day: a };
      if (isValidYMD(y, a, b)) return { year: y, month: a, day: b };
    } else {
      if (isValidYMD(y, a, b)) return { year: y, month: a, day: b };
      if (isValidYMD(y, b, a)) return { year: y, month: b, day: a };
    }
    return null;
  }

  // 3. Named month: "12 Sep 2026" or "12-Sep-2026"
  const dmyText = /^(\d{1,2})[\s\-/]([A-Za-z]+)[\s\-/,]+(\d{2,4})(?:[T\s].*)?$/.exec(s);
  if (dmyText) {
    const d = Number(dmyText[1]);
    const m = SHORT_MONTH_MAP[dmyText[2].toLowerCase()];
    const y = normalizeTwoDigitYear(Number(dmyText[3]));
    if (m && isValidYMD(y, m, d)) return { year: y, month: m, day: d };
  }

  // 4. Named month: "Sep 12, 2026" or "September 12 2026"
  const mdyText = /^([A-Za-z]+)[\s\-/]+(\d{1,2}),?[\s\-/]+(\d{2,4})(?:[T\s].*)?$/.exec(s);
  if (mdyText) {
    const m = SHORT_MONTH_MAP[mdyText[1].toLowerCase()];
    const d = Number(mdyText[2]);
    const y = normalizeTwoDigitYear(Number(mdyText[3]));
    if (m && isValidYMD(y, m, d)) return { year: y, month: m, day: d };
  }

  // 5. Fallback native Date.parse
  const ms = Date.parse(s);
  if (!Number.isNaN(ms)) {
    const dt = new Date(ms);
    return { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() };
  }

  return null;
}

/**
 * Exact port of parse_date_series(series) in createReport.py.
 */
export function parseDateSeries(values: unknown[]): (ParsedDate | null)[] {
  if (!values || values.length === 0) return [];
  const cleaned = values.map((v) => (v === null || v === undefined ? '' : String(v).trim()));

  // 1. Inspect first 100 non-empty values for unambiguous numbers (> 12)
  let hasDayFirstClue = false;
  let hasMonthFirstClue = false;
  let inspected = 0;

  for (const val of cleaned) {
    if (!val) continue;
    inspected++;
    if (inspected > 100) break;
    const match = /^(\d{1,4})[/\-](\d{1,4})[/\-](\d{1,4})/.exec(val);
    if (match) {
      const g1 = Number(match[1]);
      const g2 = Number(match[2]);
      if (g1 > 1000) break;
      if (g1 > 12) {
        hasDayFirstClue = true;
        break;
      }
      if (g2 > 12) {
        hasMonthFirstClue = true;
        break;
      }
    }
  }

  if (hasDayFirstClue) {
    return cleaned.map((v) => parseSingleDate(v, true));
  }
  if (hasMonthFirstClue) {
    return cleaned.map((v) => parseSingleDate(v, false));
  }

  // 2. Compare candidate dayfirst vs monthfirst when all numbers <= 12
  const pDayFirst = cleaned.map((v) => parseSingleDate(v, true));
  const pMonthFirst = cleaned.map((v) => parseSingleDate(v, false));

  const validDf = pDayFirst.filter((x): x is ParsedDate => x !== null);
  const validMf = pMonthFirst.filter((x): x is ParsedDate => x !== null);

  if (validDf.length > 0 && validMf.length > 0) {
    const monthsDf = new Set(validDf.map((d) => d.month)).size;
    const monthsMf = new Set(validMf.map((d) => d.month)).size;
    const daysDf = new Set(validDf.map((d) => d.day)).size;
    const daysMf = new Set(validMf.map((d) => d.day)).size;

    if (monthsMf > monthsDf && daysDf > daysMf) return pDayFirst;
    if (monthsDf > monthsMf && daysMf > daysDf) return pMonthFirst;
    // Philippines Grab/Foodpanda default: DD/MM/YYYY
    return pDayFirst;
  }

  return validDf.length >= validMf.length ? pDayFirst : pMonthFirst;
}

export function extractMonthKey(dt: ParsedDate | null | undefined): string | null {
  if (!dt) return null;
  const name = MONTH_NAMES[dt.month];
  return name ? `${name} ${dt.year}` : null;
}

export function getWeek(dt: ParsedDate | null | undefined): string | null {
  if (!dt) return null;
  if (dt.day <= 7) return 'Week 1';
  if (dt.day <= 14) return 'Week 2';
  if (dt.day <= 21) return 'Week 3';
  return 'Week 4';
}

export function formatParsedDate(dt: ParsedDate | null | undefined): string {
  if (!dt) return '';
  const mm = String(dt.month).padStart(2, '0');
  const dd = String(dt.day).padStart(2, '0');
  return `${dt.year}-${mm}-${dd}`;
}

export function sortMonthKeysChronologically(monthKeys: string[]): string[] {
  if (!monthKeys || monthKeys.length === 0) return [];
  const unique = Array.from(new Set(monthKeys));
  return unique.sort((a, b) => {
    const pa = parseMonthKeySortVal(a);
    const pb = parseMonthKeySortVal(b);
    return pa - pb;
  });
}

function parseMonthKeySortVal(mStr: string): number {
  const parts = mStr.trim().split(/\s+/);
  if (parts.length !== 2) return Number.MIN_SAFE_INTEGER;
  const m = MONTH_NAME_TO_NUM[parts[0].toLowerCase()];
  const y = Number(parts[1]);
  if (!m || Number.isNaN(y)) return Number.MIN_SAFE_INTEGER;
  return y * 100 + m;
}

export function getAvailableMonths(
  rows: Record<string, unknown>[] | null | undefined,
  dateCol: string
): string[] {
  if (!rows || rows.length === 0) return [];
  const periods = new Set<number>();
  for (const r of rows) {
    const parsed = r.__parsedDate as ParsedDate | null | undefined;
    const dt = parsed ?? parseSingleDate(r[dateCol], true);
    if (dt) {
      periods.add(dt.year * 100 + dt.month);
    }
  }
  const sorted = Array.from(periods).sort((a, b) => a - b);
  return sorted.map((p) => {
    const year = Math.floor(p / 100);
    const month = p % 100;
    return `${MONTH_NAMES[month]} ${year}`;
  });
}

function toNumeric(val: unknown): number {
  if (val === null || val === undefined || val === '') return Number.NaN;
  if (typeof val === 'number') return val;
  const s = String(val).trim();
  if (!s) return Number.NaN;
  const n = Number(s);
  return Number.isNaN(n) ? Number.NaN : n;
}

/**
 * Exact port of process_grab_data(uploaded_files, grab_branch_map) in createReport.py.
 */
export function processGrabTables(
  tables: DataTable[],
  grabBranchMap: Record<string, string>
): ProcessedGrabResult | null {
  if (!tables || tables.length === 0) return null;

  // Concat rows & union columns preserving order
  const colSet = new Set<string>();
  const allRows: Record<string, unknown>[] = [];
  for (const t of tables) {
    for (const c of t.columns) colSet.add(c);
    for (const r of t.rows) allRows.push({ ...r });
  }
  const columns = Array.from(colSet);
  if (allRows.length === 0 || columns.length === 0) return null;

  const dateCol = findDateColumn(columns);
  let merchantCol: string | null = null;
  let netSalesCol: string | null = null;

  for (const col of columns) {
    const cl = col.toLowerCase();
    if (['merchant', 'restaurant', 'store'].some((x) => cl.includes(x))) {
      merchantCol = col;
    }
  }

  for (const c of columns) {
    const cl = c.toLowerCase();
    if (cl.includes('net') && cl.includes('sales')) {
      netSalesCol = c;
      break;
    }
  }
  if (!netSalesCol) {
    for (const c of columns) {
      if (c.toLowerCase().includes('net')) {
        netSalesCol = c;
        break;
      }
    }
  }
  if (!netSalesCol) {
    for (const c of columns) {
      const cl = c.toLowerCase();
      if (cl.includes('gross') && cl.includes('sales')) {
        netSalesCol = c;
        break;
      }
    }
  }
  if (!netSalesCol) {
    for (const c of columns) {
      const cl = c.toLowerCase();
      if (['sales', 'amount', 'total sales', 'total'].some((x) => cl.includes(x))) {
        netSalesCol = c;
        break;
      }
    }
  }

  if (!dateCol || !merchantCol || !netSalesCol) return null;

  const parsedDates = parseDateSeries(allRows.map((r) => r[dateCol]));

  const processedRows = allRows.map((r, i) => {
    const dt = parsedDates[i];
    const numSales = toNumeric(r[netSalesCol!]);
    return {
      ...r,
      [dateCol]: formatParsedDate(dt),
      __parsedDate: dt,
      [netSalesCol!]: Number.isNaN(numSales) ? null : numSales,
      Week: getWeek(dt),
      Month_Year: extractMonthKey(dt),
      Branch: lookupBranch(r[merchantCol!], grabBranchMap),
    };
  });

  const outCols = Array.from(new Set([...columns, 'Week', 'Month_Year', 'Branch']));
  return {
    rows: processedRows,
    columns: outCols,
    dateCol,
    merchantCol,
    netSalesCol,
  };
}

/**
 * Exact port of process_panda_data(uploaded_file, panda_branch_map) in createReport.py.
 */
export function processPandaTables(
  tables: DataTable[],
  pandaBranchMap: Record<string, string>
): ProcessedPandaResult | null {
  if (!tables || tables.length === 0) return null;

  const colSet = new Set<string>();
  const allRows: Record<string, unknown>[] = [];
  for (const t of tables) {
    for (const c of t.columns) colSet.add(c);
    for (const r of t.rows) allRows.push({ ...r });
  }
  const columns = Array.from(colSet);
  if (allRows.length === 0 || columns.length === 0) return null;

  const dateCol = findDateColumn(columns);
  let outletCol: string | null = null;
  let salesCol: string | null = null;
  let ordersCol: string | null = null;

  for (const c of columns) {
    const cl = c.toLowerCase();
    if (['outlet', 'store', 'location'].some((x) => cl.includes(x))) {
      outletCol = c;
    }
  }

  for (const c of columns) {
    const cl = c.toLowerCase();
    if (cl.includes('net') && cl.includes('sales')) {
      salesCol = c;
      break;
    }
  }
  if (!salesCol) {
    for (const c of columns) {
      if (c.toLowerCase().includes('net')) {
        salesCol = c;
        break;
      }
    }
  }
  if (!salesCol) {
    for (const c of columns) {
      const cl = c.toLowerCase();
      if (cl.includes('gross') && cl.includes('sales')) {
        salesCol = c;
        break;
      }
    }
  }
  if (!salesCol) {
    for (const c of columns) {
      const cl = c.toLowerCase();
      if (['sales', 'amount', 'total sales'].some((x) => cl.includes(x))) {
        salesCol = c;
        break;
      }
    }
  }

  for (const c of columns) {
    const cl = c.toLowerCase();
    if (cl.includes('orders') && cl.includes('count')) {
      ordersCol = c;
      break;
    }
  }
  if (!ordersCol) {
    for (const c of columns) {
      if (c.toLowerCase().includes('orders')) {
        ordersCol = c;
        break;
      }
    }
  }
  if (!ordersCol) {
    for (const c of columns) {
      const cl = c.toLowerCase();
      if (['count', 'transactions'].some((x) => cl.includes(x))) {
        ordersCol = c;
        break;
      }
    }
  }

  if (!dateCol || !outletCol || !salesCol || !ordersCol) return null;

  const parsedDates = parseDateSeries(allRows.map((r) => r[dateCol]));

  const processedRows = allRows.map((r, i) => {
    const dt = parsedDates[i];
    const numSales = toNumeric(r[salesCol!]);
    const numOrders = toNumeric(r[ordersCol!]);
    return {
      ...r,
      [dateCol]: formatParsedDate(dt),
      __parsedDate: dt,
      [salesCol!]: Number.isNaN(numSales) ? null : numSales,
      [ordersCol!]: Number.isNaN(numOrders) ? null : numOrders,
      Week: getWeek(dt),
      Month_Year: extractMonthKey(dt),
      Branch: lookupBranch(r[outletCol!], pandaBranchMap),
    };
  });

  const outCols = Array.from(new Set([...columns, 'Week', 'Month_Year', 'Branch']));
  return {
    rows: processedRows,
    columns: outCols,
    dateCol,
    outletCol,
    salesCol,
    ordersCol,
  };
}

function modeMonthName(rows: Record<string, unknown>[], fallback = 'Month'): string {
  const counts = new Map<number, number>();
  for (const r of rows) {
    const dt = r.__parsedDate as ParsedDate | null | undefined;
    if (dt && dt.month >= 1 && dt.month <= 12) {
      counts.set(dt.month, (counts.get(dt.month) || 0) + 1);
    }
  }
  if (counts.size === 0) return fallback;
  // pandas .mode()[0] picks smallest month number on tie
  let bestMonth = 1;
  let bestCount = -1;
  for (const [m, cnt] of Array.from(counts.entries()).sort((a, b) => a[0] - b[0])) {
    if (cnt > bestCount) {
      bestCount = cnt;
      bestMonth = m;
    }
  }
  return MONTH_NAMES[bestMonth] || fallback;
}

/**
 * Exact port of build_raw_grab_summary(...) in createReport.py.
 */
export function buildRawGrabSummary(
  rows: Record<string, unknown>[] | null | undefined,
  merchantCol: string,
  netSalesCol: string,
  selectedMonth?: string | null
): SummaryTable {
  const emptyCols = ['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'];
  if (!rows || rows.length === 0) return { columns: emptyCols, rows: [] };

  let work = rows;
  if (
    selectedMonth &&
    selectedMonth !== 'ALL' &&
    selectedMonth !== 'All Months (Separate Tables per Month)'
  ) {
    work = rows.filter((r) => r.Month_Year === selectedMonth);
  }
  if (work.length === 0) return { columns: emptyCols, rows: [] };

  let monthName = modeMonthName(work);
  if (
    selectedMonth &&
    selectedMonth !== 'ALL' &&
    selectedMonth !== 'All Months (Separate Tables per Month)'
  ) {
    monthName = selectedMonth.split(/\s+/)[0];
  }

  const weekOrder = ['Week 1', 'Week 2', 'Week 3', 'Week 4'];
  const weeksPresentSet = new Set<string>();

  type Acc = {
    merchant: string;
    branch: string;
    weekSales: Record<string, number>;
    weekTrans: Record<string, number>;
  };
  const groups = new Map<string, Acc>();

  for (const r of work) {
    const mVal = r[merchantCol];
    const bVal = r.Branch;
    const wVal = r.Week as string | null;
    if (mVal === null || mVal === undefined || mVal === '' || !bVal || !wVal) continue;
    const merchant = String(mVal);
    const branch = String(bVal);
    const salesRaw = r[netSalesCol];
    const salesNum = typeof salesRaw === 'number' && !Number.isNaN(salesRaw) ? salesRaw : 0;

    weeksPresentSet.add(wVal);
    const key = `${merchant}\0${branch}`;
    let acc = groups.get(key);
    if (!acc) {
      acc = { merchant, branch, weekSales: {}, weekTrans: {} };
      groups.set(key, acc);
    }
    acc.weekSales[wVal] = (acc.weekSales[wVal] || 0) + salesNum;
    acc.weekTrans[wVal] = (acc.weekTrans[wVal] || 0) + 1;
  }

  const existingWeeks = weekOrder.filter((w) => weeksPresentSet.has(w));
  const weekCols = existingWeeks.map((w) => `${monthName} ${w}`);
  const columns = ['Branch', 'Merchant', ...weekCols, 'Total Net Sales', 'Total Transactions'];

  const outRows: Record<string, unknown>[] = Array.from(groups.values()).map((acc) => {
    const rec: Record<string, unknown> = {
      Branch: acc.branch,
      Merchant: acc.merchant,
    };
    let totSales = 0;
    let totTrans = 0;
    for (const w of existingWeeks) {
      const s = acc.weekSales[w] || 0;
      const t = acc.weekTrans[w] || 0;
      rec[`${monthName} ${w}`] = s;
      totSales += s;
      totTrans += t;
    }
    rec['Total Net Sales'] = totSales;
    rec['Total Transactions'] = Math.trunc(totTrans);
    return rec;
  });

  outRows.sort((a, b) => Number(b['Total Net Sales']) - Number(a['Total Net Sales']));
  return { columns, rows: outRows };
}

/**
 * Exact port of build_raw_panda_summary(...) in createReport.py.
 */
export function buildRawPandaSummary(
  rows: Record<string, unknown>[] | null | undefined,
  outletCol: string,
  salesCol: string,
  ordersCol: string,
  selectedMonth?: string | null
): SummaryTable {
  const emptyCols = ['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'];
  if (!rows || rows.length === 0) return { columns: emptyCols, rows: [] };

  let work = rows;
  if (
    selectedMonth &&
    selectedMonth !== 'ALL' &&
    selectedMonth !== 'All Months (Separate Tables per Month)'
  ) {
    work = rows.filter((r) => r.Month_Year === selectedMonth);
  }
  if (work.length === 0) return { columns: emptyCols, rows: [] };

  let monthName = modeMonthName(work);
  if (
    selectedMonth &&
    selectedMonth !== 'ALL' &&
    selectedMonth !== 'All Months (Separate Tables per Month)'
  ) {
    monthName = selectedMonth.split(/\s+/)[0];
  }

  const weekOrder = ['Week 1', 'Week 2', 'Week 3', 'Week 4'];
  const weeksPresentSet = new Set<string>();

  type Acc = {
    outlet: string;
    branch: string;
    weekSales: Record<string, number>;
    weekOrders: Record<string, number>;
  };
  const groups = new Map<string, Acc>();

  for (const r of work) {
    const oVal = r[outletCol];
    const bVal = r.Branch;
    const wVal = r.Week as string | null;
    if (oVal === null || oVal === undefined || oVal === '' || !bVal || !wVal) continue;
    const outlet = String(oVal);
    const branch = String(bVal);
    const salesRaw = r[salesCol];
    const ordersRaw = r[ordersCol];
    const salesNum = typeof salesRaw === 'number' && !Number.isNaN(salesRaw) ? salesRaw : 0;
    const ordersNum = typeof ordersRaw === 'number' && !Number.isNaN(ordersRaw) ? ordersRaw : 0;

    weeksPresentSet.add(wVal);
    const key = `${outlet}\0${branch}`;
    let acc = groups.get(key);
    if (!acc) {
      acc = { outlet, branch, weekSales: {}, weekOrders: {} };
      groups.set(key, acc);
    }
    acc.weekSales[wVal] = (acc.weekSales[wVal] || 0) + salesNum;
    acc.weekOrders[wVal] = (acc.weekOrders[wVal] || 0) + ordersNum;
  }

  const existingWeeks = weekOrder.filter((w) => weeksPresentSet.has(w));
  const weekCols = existingWeeks.map((w) => `${monthName} ${w}`);
  const columns = ['Branch', 'Outlet Name', ...weekCols, 'Total Net Sales', 'Total Transactions'];

  const outRows: Record<string, unknown>[] = Array.from(groups.values()).map((acc) => {
    const rec: Record<string, unknown> = {
      Branch: acc.branch,
      'Outlet Name': acc.outlet,
    };
    let totSales = 0;
    let totOrders = 0;
    for (const w of existingWeeks) {
      const s = acc.weekSales[w] || 0;
      const o = acc.weekOrders[w] || 0;
      rec[`${monthName} ${w}`] = s;
      totSales += s;
      totOrders += o;
    }
    rec['Total Net Sales'] = totSales;
    rec['Total Transactions'] = Math.trunc(totOrders);
    return rec;
  });

  outRows.sort((a, b) => Number(b['Total Net Sales']) - Number(a['Total Net Sales']));
  return { columns, rows: outRows };
}

export function buildGrabSummaryTable(
  rows: Record<string, unknown>[] | null | undefined,
  merchantCol: string,
  netSalesCol: string,
  selectedBranch: string,
  selectedMonth?: string | null
): SummaryTable {
  const emptyCols = ['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'];
  if (!rows || rows.length === 0) return { columns: emptyCols, rows: [] };

  const filtered = selectedBranch !== 'ALL' ? rows.filter((r) => r.Branch === selectedBranch) : rows;
  if (filtered.length === 0) return { columns: emptyCols, rows: [] };

  const raw = buildRawGrabSummary(filtered, merchantCol, netSalesCol, selectedMonth);
  if (raw.rows.length === 0) return { columns: emptyCols, rows: [] };

  const totalRow: Record<string, unknown> = { Branch: 'Overall Total', Merchant: 'All Stores' };
  for (const c of raw.columns) {
    if (c !== 'Branch' && c !== 'Merchant') {
      totalRow[c] = raw.rows.reduce((sum, r) => sum + (Number(r[c]) || 0), 0);
    }
  }
  return { columns: raw.columns, rows: [...raw.rows, totalRow] };
}

export function buildPandaSummaryTable(
  rows: Record<string, unknown>[] | null | undefined,
  outletCol: string,
  salesCol: string,
  ordersCol: string,
  selectedBranch: string,
  selectedMonth?: string | null
): SummaryTable {
  const emptyCols = ['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'];
  if (!rows || rows.length === 0) return { columns: emptyCols, rows: [] };

  const filtered = selectedBranch !== 'ALL' ? rows.filter((r) => r.Branch === selectedBranch) : rows;
  if (filtered.length === 0) return { columns: emptyCols, rows: [] };

  const raw = buildRawPandaSummary(filtered, outletCol, salesCol, ordersCol, selectedMonth);
  if (raw.rows.length === 0) return { columns: emptyCols, rows: [] };

  const totalRow: Record<string, unknown> = { Branch: 'Overall Total', 'Outlet Name': 'All Stores' };
  for (const c of raw.columns) {
    if (c !== 'Branch' && c !== 'Outlet Name') {
      totalRow[c] = raw.rows.reduce((sum, r) => sum + (Number(r[c]) || 0), 0);
    }
  }
  return { columns: raw.columns, rows: [...raw.rows, totalRow] };
}

export function formatRoundedInt(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  const n = Number(val);
  if (Number.isNaN(n)) return '';
  return Math.round(n).toLocaleString('en-US');
}

export function formatSummaryTableForDisplay(
  tbl: SummaryTable,
  textCols: string[]
): SummaryTable {
  const textSet = new Set(textCols);
  const rows = tbl.rows.map((r) => {
    const out: Record<string, unknown> = {};
    for (const c of tbl.columns) {
      out[c] = textSet.has(c) ? String(r[c] ?? '') : formatRoundedInt(r[c]);
    }
    return out;
  });
  return { columns: tbl.columns, rows };
}

/**
 * Exact port of generate_combined_csv_bytes(...) in createReport.py.
 */
export function generateCombinedCsvText(
  grabTable: SummaryTable | null,
  pandaTable: SummaryTable | null,
  selectedBranch: string
): string {
  const gCols =
    grabTable && grabTable.rows.length > 0
      ? grabTable.columns
      : ['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'];
  const pCols =
    pandaTable && pandaTable.rows.length > 0
      ? pandaTable.columns
      : ['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'];

  const gRows =
    grabTable && grabTable.rows.length > 0
      ? formatSummaryTableForDisplay(grabTable, ['Branch', 'Merchant']).rows
      : [];
  const pRows =
    pandaTable && pandaTable.rows.length > 0
      ? formatSummaryTableForDisplay(pandaTable, ['Branch', 'Outlet Name']).rows
      : [];

  const maxLen = Math.max(gRows.length, pRows.length, 1);
  const headers = [...gCols, ' ', '  ', ...pCols];
  const matrix: string[][] = [headers];

  for (let i = 0; i < maxLen; i++) {
    const gr = gRows[i];
    const pr = pRows[i];
    const row: string[] = [];
    for (const c of gCols) row.push(gr ? String(gr[c] ?? '') : '');
    row.push('', '');
    for (const c of pCols) row.push(pr ? String(pr[c] ?? '') : '');
    matrix.push(row);
  }

  const csvBody = Papa.unparse(matrix);
  return `Filter by Branch: ${selectedBranch}\n\n${csvBody}`;
}

/**
 * Exact port of generate_single_sheet_excel_bytes(...) in createReport.py using ExcelJS.
 */
export async function generateSingleSheetExcelBytes(
  grabTbl: SummaryTable | null,
  pandaTbl: SummaryTable | null,
  sheetTitle = 'Grab & FoodPanda Summary'
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const cleanTitle =
    String(sheetTitle).replace(/[\\/*?:\[\]]/g, '').slice(0, 31).trim() || 'Summary';
  const ws = wb.addWorksheet(cleanTitle, {
    views: [{ showGridLines: true }],
  });

  const gCols =
    grabTbl && grabTbl.columns.length > 0
      ? grabTbl.columns
      : ['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'];
  const pCols =
    pandaTbl && pandaTbl.columns.length > 0
      ? pandaTbl.columns
      : ['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'];

  const headerFont: Partial<ExcelJS.Font> = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  const totFont: Partial<ExcelJS.Font> = { bold: true, size: 11 };
  const centerAlign: Partial<ExcelJS.Alignment> = { horizontal: 'center', vertical: 'middle' };

  const grabHeaderFill: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF008577' },
  };
  const gTotFill: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE0F2F1' },
  };
  const pandaHeaderFill: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFD70F64' },
  };
  const pTotFill: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFFCE4EC' },
  };

  // 1. Grab table (Cols 1..N)
  gCols.forEach((colName, idx) => {
    const cell = ws.getCell(1, idx + 1);
    cell.value = colName;
    cell.font = headerFont;
    cell.fill = grabHeaderFill;
    cell.alignment = centerAlign;
  });

  if (grabTbl && grabTbl.rows.length > 0) {
    grabTbl.rows.forEach((rowData, rIdx) => {
      const cRow = 2 + rIdx;
      const isTotal = rowData.Branch === 'Overall Total';
      gCols.forEach((colName, cIdx) => {
        const cell = ws.getCell(cRow, cIdx + 1);
        const val = rowData[colName];
        cell.value = typeof val === 'number' ? val : String(val ?? '');
        cell.alignment = centerAlign;
        if (isTotal) {
          cell.font = totFont;
          cell.fill = gTotFill;
        }
        if (cIdx >= 2) {
          cell.numFmt = '#,##0';
        }
      });
    });
  }

  // 2. FoodPanda table (Col = gCols.length + 3, leaving 2 empty columns)
  const pStartCol = gCols.length + 3;
  pCols.forEach((colName, idx) => {
    const cell = ws.getCell(1, pStartCol + idx);
    cell.value = colName;
    cell.font = headerFont;
    cell.fill = pandaHeaderFill;
    cell.alignment = centerAlign;
  });

  if (pandaTbl && pandaTbl.rows.length > 0) {
    pandaTbl.rows.forEach((rowData, rIdx) => {
      const cRow = 2 + rIdx;
      const isTotal = rowData.Branch === 'Overall Total';
      pCols.forEach((colName, cIdx) => {
        const cell = ws.getCell(cRow, pStartCol + cIdx);
        const val = rowData[colName];
        cell.value = typeof val === 'number' ? val : String(val ?? '');
        cell.alignment = centerAlign;
        if (isTotal) {
          cell.font = totFont;
          cell.fill = pTotFill;
        }
        if (cIdx >= 2) {
          cell.numFmt = '#,##0';
        }
      });
    });
  }

  // Auto-adjust column widths
  const totalCols = pStartCol + pCols.length - 1;
  for (let c = 1; c <= totalCols; c++) {
    let maxLen = 0;
    ws.getColumn(c).eachCell({ includeEmpty: true }, (cell) => {
      const len = String(cell.value ?? '').length;
      if (len > maxLen) maxLen = len;
    });
    ws.getColumn(c).width = Math.max(maxLen + 4, 14);
  }

  const buffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

/**
 * Exact port of generate_interactive_html_report_bytes(...) in createReport.py.
 */
export function generateInteractiveHtmlReport(params: {
  grabRows?: Record<string, unknown>[] | null;
  pandaRows?: Record<string, unknown>[] | null;
  gDate?: string;
  pDate?: string;
  gMerch?: string;
  pOutlet?: string;
  gSales?: string;
  pSales?: string;
  pOrders?: string;
  reportMode?: 'COMBINED' | 'GRAB' | 'PANDA';
  initialBranch?: string;
  initialMonth?: string;
  logos?: ReportLogos;
}): string {
  const {
    grabRows = null,
    pandaRows = null,
    gDate = 'Date',
    pDate = 'Date',
    gMerch = 'Merchant',
    pOutlet = 'Outlet Name',
    gSales = 'Net Sales',
    pSales = 'Net Sales',
    pOrders = 'Orders',
    reportMode = 'COMBINED',
    initialBranch = 'ALL',
    initialMonth = 'ALL',
    logos = { logoB64: '', grabB64: '', pandaB64: '' },
  } = params;

  const gMonths =
    (reportMode === 'COMBINED' || reportMode === 'GRAB') && grabRows
      ? getAvailableMonths(grabRows, gDate)
      : [];
  const pMonths =
    (reportMode === 'COMBINED' || reportMode === 'PANDA') && pandaRows
      ? getAvailableMonths(pandaRows, pDate)
      : [];
  let allMonths = sortMonthKeysChronologically([...gMonths, ...pMonths]);
  if (allMonths.length === 0) allMonths = ['Summary'];

  const monthsData: Record<
    string,
    {
      g_cols: string[];
      g_records: Record<string, unknown>[];
      p_cols: string[];
      p_records: Record<string, unknown>[];
    }
  > = {};
  const allBranchesSet = new Set<string>();

  for (const m of allMonths) {
    const mFilter = m === 'Summary' ? null : m;
    const gSub =
      (reportMode === 'COMBINED' || reportMode === 'GRAB') && grabRows
        ? buildRawGrabSummary(grabRows, gMerch, gSales, mFilter)
        : { columns: [], rows: [] };
    const pSub =
      (reportMode === 'COMBINED' || reportMode === 'PANDA') && pandaRows
        ? buildRawPandaSummary(pandaRows, pOutlet, pSales, pOrders, mFilter)
        : { columns: [], rows: [] };

    for (const r of gSub.rows) {
      if (r.Branch) allBranchesSet.add(String(r.Branch));
    }
    for (const r of pSub.rows) {
      if (r.Branch) allBranchesSet.add(String(r.Branch));
    }

    monthsData[m] = {
      g_cols: gSub.rows.length > 0 ? gSub.columns : [],
      g_records: gSub.rows,
      p_cols: pSub.rows.length > 0 ? pSub.columns : [],
      p_records: pSub.rows,
    };
  }

  const allBranches = Array.from(allBranchesSet).sort();
  const unassignedIdx = allBranches.indexOf('Unassigned');
  if (unassignedIdx >= 0) {
    allBranches.splice(unassignedIdx, 1);
    allBranches.push('Unassigned');
  }

  const { logoB64, grabB64, pandaB64 } = logos;
  const headerLogoHtml = logoB64
    ? `<img src="${logoB64}" class="logo-img" alt="CloudKitchen Admin Tool" />`
    : '<span class="logo-text">CloudKitchen Admin Tool</span>';
  const grabMiniLogoHtml = grabB64 ? `<img src="${grabB64}" class="mini-icon" alt="Grab" />` : '';
  const pandaMiniLogoHtml = pandaB64
    ? `<img src="${pandaB64}" class="mini-icon" alt="FoodPanda" />`
    : '';

  const monthSubtitleSuffix =
    initialMonth !== 'ALL' && initialMonth !== 'All Months (Separate Tables per Month)'
      ? ` • ${initialMonth}`
      : '';

  let pageTitle: string;
  let headerTitle: string;
  let headerSubtitle: string;
  let badgeHtml: string;

  if (reportMode === 'GRAB') {
    pageTitle = `CloudKitchen Admin Tool - Grab Executive Sales Summary Report${monthSubtitleSuffix}`;
    headerTitle = 'CloudKitchen Admin Tool - Grab Executive Summary Report';
    headerSubtitle = `Interactive Grab Branch & Merchant Sales Summary${monthSubtitleSuffix}`;
    badgeHtml = `<span style="background: rgba(0, 133, 119, 0.2); color: #2dd4bf; border: 1px solid #008577; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; gap: 6px;">${grabMiniLogoHtml} Grab Only</span>`;
  } else if (reportMode === 'PANDA') {
    pageTitle = `CloudKitchen Admin Tool - FoodPanda Executive Sales Summary Report${monthSubtitleSuffix}`;
    headerTitle = 'CloudKitchen Admin Tool - FoodPanda Executive Summary Report';
    headerSubtitle = `Interactive FoodPanda Branch & Outlet Sales Summary${monthSubtitleSuffix}`;
    badgeHtml = `<span style="background: rgba(215, 15, 100, 0.2); color: #f472b6; border: 1px solid #d70f64; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; gap: 6px;">${pandaMiniLogoHtml} FoodPanda Only</span>`;
  } else {
    pageTitle = `CloudKitchen Admin Tool - Executive Sales Summary Report${monthSubtitleSuffix}`;
    headerTitle = 'CloudKitchen Admin Tool - Executive Summary Report';
    headerSubtitle = `Interactive Consolidated Grab & FoodPanda Branch Sales Summary${monthSubtitleSuffix}`;
    badgeHtml =
      '<span style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.4); padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; gap: 6px;">Consolidated Report</span>';
  }

  const branchOptionsHtml = allBranches
    .map((b) => `<option value="${b}"${b === initialBranch ? ' selected' : ''}>${b}</option>`)
    .join('');
  const allSelected =
    initialBranch === 'ALL' || !allBranches.includes(initialBranch) ? ' selected' : '';

  const monthOptionsHtml = allMonths
    .map((m) => `<option value="${m}"${m === initialMonth ? ' selected' : ''}>${m} Only</option>`)
    .join('');
  const allMonthsSelected =
    initialMonth === 'ALL' ||
    initialMonth === 'All Months (Separate Tables per Month)' ||
    !allMonths.includes(initialMonth)
      ? ' selected'
      : '';

  const monthFilterHtml =
    allMonths.length > 1
      ? `
            <div class="filter-group" style="background: rgba(56, 189, 248, 0.08); padding: 4px 10px; border-radius: 8px; border: 1px solid rgba(56, 189, 248, 0.3);">
                <label for="monthSelect" style="color: #38bdf8; font-weight: 700;">Month View:</label>
                <select id="monthSelect" class="filter-select" onchange="renderReport()">
                    <option value="ALL"${allMonthsSelected}>View All Months in 1 Display (Multi-Table)</option>
                    ${monthOptionsHtml}
                </select>
            </div>
      `
      : '';

  const viewFilterHtml =
    reportMode === 'COMBINED'
      ? `
            <div class="filter-group">
                <label for="viewSelect">View:</label>
                <select id="viewSelect" class="filter-select" onchange="renderReport()">
                    <option value="BOTH">Both Tables (Default)</option>
                    <option value="GRAB">Grab Only</option>
                    <option value="PANDA">FoodPanda Only</option>
                </select>
            </div>
      `
      : '';

  const monthsDataJson = JSON.stringify(monthsData);
  const allMonthsJson = JSON.stringify(allMonths);

  const grandCols = reportMode === 'GRAB' || reportMode === 'PANDA' ? '1fr 1fr' : 'repeat(4, 1fr)';
  const lblSales =
    reportMode === 'GRAB'
      ? 'Grab Grand Total Sales'
      : reportMode === 'PANDA'
      ? 'FoodPanda Grand Total Sales'
      : 'Grand Total Net Sales';
  const lblTrans =
    reportMode === 'GRAB'
      ? 'Grab Grand Total Trans'
      : reportMode === 'PANDA'
      ? 'FoodPanda Grand Total Orders'
      : 'Grand Total Orders / Transactions';
  const combinedGrandBoxes =
    reportMode === 'COMBINED'
      ? `
            <div class="metric-box grab-metric-box" id="boxOverallGrab">
                <label>${grabMiniLogoHtml} Grab Grand Sales</label>
                <div class="val grab-val" id="overallGrabSales">₱0</div>
            </div>
            <div class="metric-box panda-metric-box" id="boxOverallPanda">
                <label>${pandaMiniLogoHtml} Panda Grand Sales</label>
                <div class="val panda-val" id="overallPandaSales">₱0</div>
            </div>
      `
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${pageTitle}</title>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
    <style>
        :root {
            --bg-color: #0f172a;
            --card-bg: #1e293b;
            --text-main: #f8fafc;
            --text-muted: #94a3b8;
            --grab-theme: #008577;
            --panda-theme: #d70f64;
            --border-color: #334155;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
            background-color: var(--bg-color);
            color: var(--text-main);
            padding: 28px;
            line-height: 1.5;
        }
        .header {
            background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
            border: 1px solid var(--border-color);
            border-radius: 14px;
            padding: 20px 26px;
            margin-bottom: 24px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-wrap: wrap;
            gap: 16px;
            box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.4);
        }
        .header-left { display: flex; align-items: center; gap: 16px; }
        .logo-img { height: 48px; width: auto; border-radius: 8px; object-fit: contain; }
        .logo-text { font-size: 32px; }
        .header-title h1 { font-size: 22px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px; }
        .header-title p { font-size: 13px; color: var(--text-muted); margin-top: 2px; }
        .controls-box { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
        .filter-group { display: flex; align-items: center; gap: 8px; }
        .filter-group label { font-size: 13px; font-weight: 600; color: var(--text-muted); }
        .filter-select {
            background-color: #0f172a; color: #ffffff; border: 1px solid var(--border-color);
            padding: 9px 16px; border-radius: 8px; font-size: 13px; font-weight: 600;
            outline: none; cursor: pointer; transition: all 0.2s ease;
        }
        .filter-select:hover, .filter-select:focus { border-color: #38bdf8; box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.2); }
        .grand-banner {
            background: linear-gradient(135deg, rgba(30, 41, 59, 0.9) 0%, rgba(15, 23, 42, 0.9) 100%);
            border: 1.5px solid rgba(56, 189, 248, 0.4); border-radius: 14px;
            padding: 20px 24px; margin-bottom: 28px; box-shadow: 0 10px 30px -5px rgba(0, 0, 0, 0.5);
        }
        .grand-banner-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; flex-wrap: wrap; gap: 10px; }
        .grand-banner-title { font-size: 16px; font-weight: 800; color: #38bdf8; display: flex; align-items: center; gap: 8px; text-transform: uppercase; letter-spacing: 0.5px; }
        .grand-banner-badge { background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); padding: 3px 10px; border-radius: 12px; font-size: 12px; font-weight: 700; }
        .month-section { margin-bottom: 36px; background: rgba(15, 23, 42, 0.5); border: 1px solid rgba(51, 65, 85, 0.8); border-radius: 16px; padding: 22px; box-shadow: 0 12px 30px -8px rgba(0, 0, 0, 0.5); }
        .month-section-header { display: flex; justify-content: space-between; align-items: center; padding-bottom: 16px; margin-bottom: 18px; border-bottom: 1px solid var(--border-color); flex-wrap: wrap; gap: 10px; }
        .month-title { display: flex; align-items: center; gap: 10px; }
        .month-title h2 { font-size: 18px; font-weight: 800; color: #ffffff; letter-spacing: -0.3px; }
        .month-badge { background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%); color: #ffffff; padding: 4px 14px; border-radius: 20px; font-size: 12px; font-weight: 700; letter-spacing: 0.5px; box-shadow: 0 2px 8px rgba(2, 132, 199, 0.4); }
        .summary-metrics-container { margin-bottom: 20px; }
        .primary-metrics { display: grid; gap: 16px; margin-bottom: 16px; }
        .metric-box { background-color: var(--card-bg); border: 1px solid var(--border-color); border-radius: 12px; padding: 16px 20px; box-shadow: 0 4px 15px rgba(0, 0, 0, 0.2); transition: transform 0.2s ease, border-color 0.2s ease; }
        .metric-box:hover { transform: translateY(-2px); border-color: #475569; }
        .metric-box label { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: var(--text-muted); display: flex; align-items: center; gap: 6px; }
        .metric-box .val { font-size: 24px; font-weight: 800; color: #38bdf8; margin-top: 6px; }
        .grab-metric-box { border-left: 4px solid #008577; }
        .grab-val { color: #2dd4bf !important; }
        .panda-metric-box { border-left: 4px solid #d70f64; }
        .panda-val { color: #f472b6 !important; }
        .weekly-metrics-section-title { font-size: 13px; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px; margin: 12px 0 10px 0; display: flex; align-items: center; gap: 6px; }
        .weekly-metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-bottom: 8px; }
        .weekly-metric-card { background: linear-gradient(135deg, #1e293b 0%, #172033 100%); border: 1px solid var(--border-color); border-radius: 10px; padding: 12px 16px; box-shadow: 0 3px 10px rgba(0, 0, 0, 0.15); }
        .wm-title { font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.4px; }
        .wm-value { font-size: 18px; font-weight: 800; color: #f8fafc; margin: 4px 0 6px 0; }
        .wm-sub { display: flex; align-items: center; gap: 8px; font-size: 11px; font-weight: 600; flex-wrap: wrap; }
        .wm-grab-tag { color: #2dd4bf; background: rgba(0, 133, 119, 0.15); padding: 2px 6px; border-radius: 4px; display: inline-flex; align-items: center; gap: 4px; }
        .wm-panda-tag { color: #f472b6; background: rgba(215, 15, 100, 0.15); padding: 2px 6px; border-radius: 4px; display: inline-flex; align-items: center; gap: 4px; }
        .tables-grid { display: grid; gap: 20px; align-items: start; margin-top: 12px; }
        .card { background-color: var(--card-bg); border: 1px solid var(--border-color); border-radius: 12px; overflow: hidden; box-shadow: 0 4px 20px -2px rgba(0, 0, 0, 0.3); }
        .card-header { padding: 14px 20px; display: flex; align-items: center; justify-content: space-between; }
        .card-header h2 { font-size: 14px; font-weight: 800; letter-spacing: 0.5px; display: flex; align-items: center; gap: 8px; text-transform: uppercase; }
        .grab-card .card-header { background: linear-gradient(90deg, #008577 0%, #005c52 100%); color: #ffffff; }
        .panda-card .card-header { background: linear-gradient(90deg, #d70f64 0%, #990a46 100%); color: #ffffff; }
        .card-icon { height: 22px; width: auto; border-radius: 4px; vertical-align: middle; }
        .mini-icon { height: 16px; width: auto; border-radius: 3px; vertical-align: middle; }
        .tag-icon { height: 12px; width: auto; border-radius: 2px; vertical-align: middle; }
        .table-responsive { overflow-x: auto; max-height: 600px; }
        .table-responsive::-webkit-scrollbar { width: 8px; height: 8px; }
        .table-responsive::-webkit-scrollbar-thumb { background: #475569; border-radius: 4px; }
        .table-responsive::-webkit-scrollbar-track { background: #1e293b; }
        table { width: 100%; border-collapse: collapse; font-size: 12.5px; text-align: center; white-space: nowrap; }
        thead th { position: sticky; top: 0; z-index: 2; padding: 10px 12px; font-weight: 700; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.3px; }
        .grab-card thead th { background-color: #005c52; color: #ffffff; border-bottom: 2px solid #008577; }
        .panda-card thead th { background-color: #990a46; color: #ffffff; border-bottom: 2px solid #d70f64; }
        tbody td { padding: 9px 12px; border-bottom: 1px solid var(--border-color); color: #e2e8f0; }
        tbody tr:nth-child(even) { background-color: rgba(255, 255, 255, 0.02); }
        tbody tr:hover { background-color: rgba(255, 255, 255, 0.06); }
        .total-row td { font-weight: 800; border-top: 2px solid #475569; }
        .grab-card .total-row td { background-color: #003832 !important; color: #ffffff !important; }
        .panda-card .total-row td { background-color: #65092f !important; color: #ffffff !important; }
    </style>
</head>
<body>
    <div class="header">
        <div class="header-left">
            ${headerLogoHtml}
            <div class="header-title">
                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                    <h1>${headerTitle}</h1>
                    ${badgeHtml}
                </div>
                <p>${headerSubtitle}</p>
            </div>
        </div>
        <div class="controls-box">
            <div class="filter-group">
                <label for="branchSelect">Branch:</label>
                <select id="branchSelect" class="filter-select" onchange="renderReport()">
                    <option value="ALL"${allSelected}>ALL Branches</option>
                    ${branchOptionsHtml}
                </select>
            </div>
            ${monthFilterHtml}
            ${viewFilterHtml}
        </div>
    </div>

    <div class="grand-banner" id="grandConsolidatedBanner" style="display: none;">
        <div class="grand-banner-header">
            <div class="grand-banner-title">
                Multi-Month Consolidated Grand Performance
            </div>
            <span class="grand-banner-badge" id="overallMonthsCount">All Months</span>
        </div>
        <div class="primary-metrics" id="grandPrimaryMetrics" style="grid-template-columns: ${grandCols}; margin-bottom: 0;">
            <div class="metric-box">
                <label id="lblOverallGrandSales">${lblSales}</label>
                <div class="val" id="overallGrandSales">₱0</div>
            </div>
            <div class="metric-box">
                <label id="lblOverallGrandTrans">${lblTrans}</label>
                <div class="val" id="overallGrandTrans">0</div>
            </div>
            ${combinedGrandBoxes}
        </div>
    </div>

    <div id="monthsContainer"></div>

    <script>
        const reportMode = "${reportMode}";
        const monthsData = ${monthsDataJson};
        const allMonths = ${allMonthsJson};
        
        const grabB64 = "${grabB64}";
        const pandaB64 = "${pandaB64}";

        const grabTagIcon = grabB64 ? '<img src="' + grabB64 + '" class="tag-icon" alt="Grab" />' : '';
        const pandaTagIcon = pandaB64 ? '<img src="' + pandaB64 + '" class="tag-icon" alt="Panda" />' : '';
        const grabMiniLogoHtml = grabB64 ? '<img src="' + grabB64 + '" class="mini-icon" alt="Grab" />' : '';
        const pandaMiniLogoHtml = pandaB64 ? '<img src="' + pandaB64 + '" class="mini-icon" alt="FoodPanda" />' : '';
        const grabLogoHtml = grabB64 ? '<img src="' + grabB64 + '" class="card-icon" alt="Grab" />' : '';
        const pandaLogoHtml = pandaB64 ? '<img src="' + pandaB64 + '" class="card-icon" alt="FoodPanda" />' : '';

        function formatNum(val) {
            if (val === null || val === undefined || isNaN(val)) return "0";
            return Math.round(val).toLocaleString();
        }

        function generateSparklineSVG(values) {
            if (!values || values.length === 0) return '-';
            const allZero = values.every(v => v === 0);
            if (allZero) {
                return '<span style="color:#94a3b8; font-size:11px;">₱0</span>';
            }
            const maxVal = Math.max(...values, 1);
            const minVal = Math.min(...values, 0);
            const range = (maxVal - minVal) === 0 ? 1 : (maxVal - minVal);
            const svgWidth = 85;
            const svgHeight = 26;
            const padding = 5;
            const stepX = values.length > 1 ? (svgWidth - 2 * padding) / (values.length - 1) : 0;
            const points = values.map((val, idx) => {
                const x = padding + idx * stepX;
                const y = svgHeight - padding - ((val - minVal) / range) * (svgHeight - 2 * padding);
                return x.toFixed(1) + ',' + y.toFixed(1);
            });
            const isUp = values[values.length - 1] >= values[0];
            const strokeColor = isUp ? '#22c55e' : '#ef4444';
            const pointsString = points.join(' ');
            const circlesHtml = values.map((val, idx) => {
                const parts = points[idx].split(',');
                return '<circle cx="' + parts[0] + '" cy="' + parts[1] + '" r="2.2" fill="#38bdf8" />';
            }).join('');
            return '<div style="display:inline-flex; align-items:center; justify-content:center;">' +
                '<svg width="' + svgWidth + '" height="' + svgHeight + '" style="vertical-align:middle; overflow:visible;">' +
                '<polyline points="' + pointsString + '" fill="none" stroke="' + strokeColor + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />' +
                circlesHtml + '</svg></div>';
        }

        function renderReport() {
            const branchSelect = document.getElementById('branchSelect');
            const selectedBranch = branchSelect ? branchSelect.value : "ALL";
            const monthSelect = document.getElementById('monthSelect');
            const selectedMonth = monthSelect ? monthSelect.value : "ALL";
            const viewSelect = document.getElementById('viewSelect');
            const selectedView = viewSelect ? viewSelect.value : (reportMode === 'GRAB' ? 'GRAB' : (reportMode === 'PANDA' ? 'PANDA' : 'BOTH'));
            const targetMonths = (selectedMonth === 'ALL') ? allMonths : [selectedMonth];

            let grandTotalSales = 0, grandTotalTrans = 0, grandGrabSales = 0, grandPandaSales = 0;
            const monthsContainer = document.getElementById('monthsContainer');
            if (!monthsContainer) return;

            let sectionsHtml = '';
            targetMonths.forEach((mKey, mIdx) => {
                const mData = monthsData[mKey] || { g_cols: [], g_records: [], p_cols: [], p_records: [] };
                let fGrab = (reportMode === 'PANDA' || selectedView === 'PANDA') ? [] : (mData.g_records || []);
                if (selectedBranch !== "ALL" && fGrab.length > 0) fGrab = fGrab.filter(r => r['Branch'] === selectedBranch);
                let fPanda = (reportMode === 'GRAB' || selectedView === 'GRAB') ? [] : (mData.p_records || []);
                if (selectedBranch !== "ALL" && fPanda.length > 0) fPanda = fPanda.filter(r => r['Branch'] === selectedBranch);

                const mGrabSales = fGrab.reduce((s, r) => s + (Number(r['Total Net Sales']) || 0), 0);
                const mPandaSales = fPanda.reduce((s, r) => s + (Number(r['Total Net Sales']) || 0), 0);
                const mTotalSales = mGrabSales + mPandaSales;
                const mGrabTrans = fGrab.reduce((s, r) => s + (Number(r['Total Transactions']) || 0), 0);
                const mPandaTrans = fPanda.reduce((s, r) => s + (Number(r['Total Transactions']) || 0), 0);
                const mTotalTrans = mGrabTrans + mPandaTrans;

                grandTotalSales += mTotalSales; grandTotalTrans += mTotalTrans;
                grandGrabSales += mGrabSales; grandPandaSales += mPandaSales;

                const gWeekCols = (mData.g_cols || []).filter(c => c !== 'Branch' && c !== 'Merchant' && c !== 'Total Net Sales' && c !== 'Total Transactions');
                const pWeekCols = (mData.p_cols || []).filter(c => c !== 'Branch' && c !== 'Outlet Name' && c !== 'Total Net Sales' && c !== 'Total Transactions');
                const allWeekCols = Array.from(new Set([...gWeekCols, ...pWeekCols]));

                let weeklyCardsHtml = '';
                allWeekCols.forEach(wCol => {
                    const wG = fGrab.reduce((s, r) => s + (Number(r[wCol]) || 0), 0);
                    const wP = fPanda.reduce((s, r) => s + (Number(r[wCol]) || 0), 0);
                    const wTot = wG + wP;
                    let subTag = '';
                    if (reportMode === 'COMBINED' && selectedView === 'BOTH') {
                        subTag = '<div class="wm-sub"><span class="wm-grab-tag">' + grabTagIcon + ' ₱' + formatNum(wG) + '</span><span class="wm-panda-tag">' + pandaTagIcon + ' ₱' + formatNum(wP) + '</span></div>';
                    } else if (reportMode === 'GRAB' || selectedView === 'GRAB') {
                        subTag = '<div class="wm-sub"><span class="wm-grab-tag">' + grabTagIcon + ' Grab Net Sales</span></div>';
                    } else if (reportMode === 'PANDA' || selectedView === 'PANDA') {
                        subTag = '<div class="wm-sub"><span class="wm-panda-tag">' + pandaTagIcon + ' FoodPanda Net Sales</span></div>';
                    }
                    weeklyCardsHtml += '<div class="weekly-metric-card"><div class="wm-title">' + wCol + ' Net Sales</div><div class="wm-value">₱' + formatNum(wTot) + '</div>' + subTag + '</div>';
                });

                let grabCardHtml = '';
                if (reportMode !== 'PANDA' && selectedView !== 'PANDA' && mData.g_cols && mData.g_cols.length > 0) {
                    const gHeaders = mData.g_cols.map(c => '<th>' + c + '</th>').join('') + '<th>Trend Line</th>';
                    const gTotals = {}; mData.g_cols.forEach(c => gTotals[c] = 0);
                    let gRowsHtml = '';
                    fGrab.forEach(row => {
                        let tds = mData.g_cols.map((col, idx) => {
                            const val = row[col];
                            if (idx >= 2) { gTotals[col] += (Number(val) || 0); return '<td>' + formatNum(val) + '</td>'; }
                            return '<td>' + (val || '') + '</td>';
                        }).join('');
                        tds += '<td>' + generateSparklineSVG(gWeekCols.map(c => Number(row[c]) || 0)) + '</td>';
                        gRowsHtml += '<tr>' + tds + '</tr>';
                    });
                    if (fGrab.length > 0) {
                        let totTds = mData.g_cols.map((col, idx) => idx === 0 ? '<td>Overall Total</td>' : idx === 1 ? '<td>All Stores</td>' : '<td>' + formatNum(gTotals[col]) + '</td>').join('');
                        totTds += '<td>' + generateSparklineSVG(gWeekCols.map(c => gTotals[c] || 0)) + '</td>';
                        gRowsHtml += '<tr class="total-row">' + totTds + '</tr>';
                    } else {
                        gRowsHtml = '<tr><td colspan="' + (mData.g_cols.length + 1) + '" style="text-align:center; color:#94a3b8; padding:20px;">No Grab records found for ' + selectedBranch + '</td></tr>';
                    }
                    grabCardHtml = '<div class="card grab-card"><div class="card-header"><h2>' + grabLogoHtml + ' GRAB SUMMARY ' + (mKey !== 'Summary' ? '• ' + mKey : '') + '</h2></div><div class="table-responsive"><table><thead><tr>' + gHeaders + '</tr></thead><tbody>' + gRowsHtml + '</tbody></table></div></div>';
                }

                let pandaCardHtml = '';
                if (reportMode !== 'GRAB' && selectedView !== 'GRAB' && mData.p_cols && mData.p_cols.length > 0) {
                    const pHeaders = mData.p_cols.map(c => '<th>' + c + '</th>').join('') + '<th>Trend Line</th>';
                    const pTotals = {}; mData.p_cols.forEach(c => pTotals[c] = 0);
                    let pRowsHtml = '';
                    fPanda.forEach(row => {
                        let tds = mData.p_cols.map((col, idx) => {
                            const val = row[col];
                            if (idx >= 2) { pTotals[col] += (Number(val) || 0); return '<td>' + formatNum(val) + '</td>'; }
                            return '<td>' + (val || '') + '</td>';
                        }).join('');
                        tds += '<td>' + generateSparklineSVG(pWeekCols.map(c => Number(row[c]) || 0)) + '</td>';
                        pRowsHtml += '<tr>' + tds + '</tr>';
                    });
                    if (fPanda.length > 0) {
                        let totTds = mData.p_cols.map((col, idx) => idx === 0 ? '<td>Overall Total</td>' : idx === 1 ? '<td>All Stores</td>' : '<td>' + formatNum(pTotals[col]) + '</td>').join('');
                        totTds += '<td>' + generateSparklineSVG(pWeekCols.map(c => pTotals[c] || 0)) + '</td>';
                        pRowsHtml += '<tr class="total-row">' + totTds + '</tr>';
                    } else {
                        pRowsHtml = '<tr><td colspan="' + (mData.p_cols.length + 1) + '" style="text-align:center; color:#94a3b8; padding:20px;">No FoodPanda records found for ' + selectedBranch + '</td></tr>';
                    }
                    pandaCardHtml = '<div class="card panda-card"><div class="card-header"><h2>' + pandaLogoHtml + ' FOODPANDA SUMMARY ' + (mKey !== 'Summary' ? '• ' + mKey : '') + '</h2></div><div class="table-responsive"><table><thead><tr>' + pHeaders + '</tr></thead><tbody>' + pRowsHtml + '</tbody></table></div></div>';
                }

                const isSingleTable = (reportMode === 'GRAB' || reportMode === 'PANDA' || selectedView === 'GRAB' || selectedView === 'PANDA');
                const tableGridCols = isSingleTable ? '1fr' : '1fr 1fr';
                const primaryMetricCols = isSingleTable ? '1fr 1fr' : 'repeat(4, 1fr)';
                const grandSalesLabel = (reportMode === 'GRAB' || selectedView === 'GRAB') ? (grabTagIcon + ' Grab Total Net Sales') : ((reportMode === 'PANDA' || selectedView === 'PANDA') ? (pandaTagIcon + ' FoodPanda Total Net Sales') : (mKey + ' Total Net Sales'));
                const grandTransLabel = (reportMode === 'GRAB' || selectedView === 'GRAB') ? (grabTagIcon + ' Grab Total Transactions') : ((reportMode === 'PANDA' || selectedView === 'PANDA') ? (pandaTagIcon + ' FoodPanda Total Orders') : 'Total Orders / Transactions');
                const combinedSubBoxes = (reportMode === 'COMBINED' && selectedView === 'BOTH')
                    ? '<div class="metric-box grab-metric-box"><label>' + grabMiniLogoHtml + ' Total Grab Sales</label><div class="val grab-val">₱' + formatNum(mGrabSales) + '</div></div><div class="metric-box panda-metric-box"><label>' + pandaMiniLogoHtml + ' Total Panda Sales</label><div class="val panda-val">₱' + formatNum(mPandaSales) + '</div></div>'
                    : '';
                const monthTitle = (targetMonths.length > 1) ? ('Table ' + (mIdx + 1) + ': ' + mKey + ' Sales Summary') : (mKey + ' Executive Sales Summary');

                sectionsHtml += '<div class="month-section" id="section-' + mIdx + '"><div class="month-section-header"><div class="month-title"><h2>' + monthTitle + '</h2></div><span class="month-badge">' + mKey + '</span></div><div class="summary-metrics-container"><div class="primary-metrics" style="grid-template-columns: ' + primaryMetricCols + ';"><div class="metric-box"><label>' + grandSalesLabel + '</label><div class="val">₱' + formatNum(mTotalSales) + '</div></div><div class="metric-box"><label>' + grandTransLabel + '</label><div class="val">' + formatNum(mTotalTrans) + '</div></div>' + combinedSubBoxes + '</div>' + (allWeekCols.length > 0 ? '<div class="weekly-metrics-section-title">' + mKey + ' Weekly Net Sales Breakdown</div><div class="weekly-metrics-grid">' + weeklyCardsHtml + '</div>' : '') + '</div><div class="tables-grid" style="grid-template-columns: ' + tableGridCols + ';">' + grabCardHtml + pandaCardHtml + '</div></div>';
            });

            monthsContainer.innerHTML = sectionsHtml;
            if ((reportMode === 'GRAB' || reportMode === 'PANDA') && targetMonths.length === 2) {
                monthsContainer.style.display = 'grid';
                monthsContainer.style.gridTemplateColumns = '1fr 1fr';
                monthsContainer.style.gap = '20px';
                monthsContainer.style.alignItems = 'start';
            } else {
                monthsContainer.style.display = 'flex';
                monthsContainer.style.flexDirection = 'column';
                monthsContainer.style.gap = '28px';
            }

            const grandBanner = document.getElementById('grandConsolidatedBanner');
            if (grandBanner) {
                if (targetMonths.length > 1) {
                    grandBanner.style.display = 'block';
                    const gSalesEl = document.getElementById('overallGrandSales');
                    const gTransEl = document.getElementById('overallGrandTrans');
                    const gGrabEl = document.getElementById('overallGrabSales');
                    const gPandaEl = document.getElementById('overallPandaSales');
                    const gMonthsEl = document.getElementById('overallMonthsCount');
                    if (gSalesEl) gSalesEl.textContent = '₱' + formatNum(grandTotalSales);
                    if (gTransEl) gTransEl.textContent = formatNum(grandTotalTrans);
                    if (gGrabEl) gGrabEl.textContent = '₱' + formatNum(grandGrabSales);
                    if (gPandaEl) gPandaEl.textContent = '₱' + formatNum(grandPandaSales);
                    if (gMonthsEl) gMonthsEl.textContent = targetMonths.length + ' Months (' + targetMonths.join(' & ') + ')';
                } else {
                    grandBanner.style.display = 'none';
                }
            }
        }
        renderReport();
    </script>
</body>
</html>`;
}
