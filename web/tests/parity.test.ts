import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import {
  normalizeName,
  lookupBranch,
  vlookupGrabBranch,
  parseMappingCsvText,
} from '../src/lib/mapping';
import { parseCsvText } from '../src/lib/csvUtils';
import {
  findDateColumn,
  parseDateSeries,
  extractMonthKey,
  getWeek,
  processGrabTables,
  processPandaTables,
  buildRawGrabSummary,
  buildRawPandaSummary,
  buildGrabSummaryTable,
  buildPandaSummaryTable,
  generateCombinedCsvText,
  generateSingleSheetExcelBytes,
  generateInteractiveHtmlReport,
  getAvailableMonths,
  sortMonthKeysChronologically,
} from '../src/lib/reportEngine';
import {
  detectStoreColumn,
  findNetSalesColumn,
  parseCurrencySum,
} from '../src/lib/viewCsvEngine';
import {
  normalizeKey,
  sanitizeFilename,
  findBestMatchingColumn,
  autoDetectDownloaderColumns,
} from '../src/lib/menuEngine';
import {
  cleanTextSpacing,
  extractBaseFilename,
  parseDishFilename,
  computeNewFilename,
  toTitleCase,
} from '../src/lib/renamerEngine';
import { encodeBmp24, parseColor } from '../src/lib/imageEngine';
import worker from '../worker/index.js';

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SAMPLE_MAPPING_CSV = fs.readFileSync(
  path.join(ROOT_DIR, 'mapping', 'mapping proj.sample.csv'),
  'utf-8'
);

const GRAB_SAMPLE_CSV = `Order Date,Merchant Name,Net Sales,Payout Date
02/08/2026,Golden Bowl - Caloocan,1250.50,05/08/2026
09/08/2026,Golden Bowl – Caloocan,840.25,12/08/2026
18/08/2026,Street Wok – Balibago,950.00,20/08/2026
25/08/2026,Mystery Store Quezon City,500.75,28/08/2026
03/09/2026,Golden Bowl - Caloocan,1100.00,06/09/2026
15/09/2026,Unknown Place,300.00,18/09/2026
`;

const PANDA_SAMPLE_CSV = `Order Date,Outlet Name,Net Sales,Orders Count
2026-08-03,Golden Bowl - Caloocan,2100.40,12
2026-08-11,Street Wok - Balibago,1450.60,9
2026-08-22,Golden Bowl - Caloocan,890.00,5
2026-09-05,Street Wok - Balibago,1750.00,10
`;

function getPythonExecutable(): string {
  const venvPy = path.join(ROOT_DIR, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venvPy)) return venvPy;
  const venv2Py = path.join(ROOT_DIR, 'venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venv2Py)) return venv2Py;
  return 'python';
}

describe('Branch Mapping & Normalization', () => {
  const { grabMap, pandaMap } = parseMappingCsvText(SAMPLE_MAPPING_CSV, 'sample');

  it('normalizes BOM, non-breaking space, unicode dashes, and whitespace', () => {
    expect(normalizeName('\ufeffÂGolden\u00a0Bowl \u2013  Caloocan ')).toBe('golden bowl - caloocan');
  });

  it('resolves direct, substring, keyword fallback, and Unassigned/Unmapped', () => {
    expect(lookupBranch('Golden Bowl - Caloocan', grabMap)).toBe('Caloocan City');
    expect(lookupBranch('Random Shop in San Fernando', grabMap)).toBe('San Fernando City');
    expect(lookupBranch('Cafe Balibago', grabMap)).toBe('Angeles City');
    expect(lookupBranch('Bistro QC', grabMap)).toBe('Quezon City');
    expect(lookupBranch('Nowhere Brand', grabMap)).toBe('Unassigned');
    expect(vlookupGrabBranch('Nowhere Brand', grabMap, pandaMap)).toBe('Unmapped');
  });
});

describe('Date Detection & Parsing', () => {
  it('prioritizes order date over payout/settlement date', () => {
    expect(findDateColumn(['Payout Date', 'Order Date', 'Updated Date'])).toBe('Order Date');
    expect(findDateColumn(['Settlement Date', 'Custom Date'])).toBe('Custom Date');
  });

  it('disambiguates DD/MM/YYYY vs MM/DD/YYYY vs ISO', () => {
    const dmy = parseDateSeries(['02/08/2026', '15/08/2026', '25/08/2026']);
    expect(dmy.map((d) => `${d?.year}-${d?.month}-${d?.day}`)).toEqual([
      '2026-8-2',
      '2026-8-15',
      '2026-8-25',
    ]);

    const mdy = parseDateSeries(['08/02/2026', '08/15/2026', '08/25/2026']);
    expect(mdy.map((d) => `${d?.year}-${d?.month}-${d?.day}`)).toEqual([
      '2026-8-2',
      '2026-8-15',
      '2026-8-25',
    ]);

    const ambiguous = parseDateSeries(['01/08/2026', '02/08/2026', '05/08/2026', '09/08/2026']);
    expect(ambiguous.map((d) => extractMonthKey(d))).toEqual([
      'August 2026',
      'August 2026',
      'August 2026',
      'August 2026',
    ]);
    expect(ambiguous.map((d) => getWeek(d))).toEqual(['Week 1', 'Week 1', 'Week 1', 'Week 2']);
  });

  it('sorts month keys chronologically', () => {
    expect(sortMonthKeysChronologically(['September 2026', 'July 2026', 'August 2026', 'August 2026'])).toEqual([
      'July 2026',
      'August 2026',
      'September 2026',
    ]);
  });
});

describe('View CSV, Menu, Renamer & Image Engines', () => {
  it('detects store/net sales columns and sums currency strings', () => {
    expect(detectStoreColumn(['ID', 'Merchant Name', 'Total'])).toBe('Merchant Name');
    expect(findNetSalesColumn(['ID', 'Gross Sales', 'Merchant Net Payout'])).toBe('Merchant Net Payout');
    expect(parseCurrencySum(['₱1,250.50', '500.25', '-50.75', 'N/A'])).toBeCloseTo(1700.0, 4);
  });

  it('maps menu columns while leaving OptionGroup blank', () => {
    const uploaded = ['Category', 'Dish Name', 'Item Price', 'Photo 1', 'OptionGroup1'];
    expect(findBestMatchingColumn('*CategoryName', uploaded)).toBe('Category');
    expect(findBestMatchingColumn('*ItemName', uploaded)).toBe('Dish Name');
    expect(findBestMatchingColumn('*Price', uploaded)).toBe('Item Price');
    expect(findBestMatchingColumn('Photo1', uploaded)).toBe('Photo 1');
    expect(findBestMatchingColumn('OptionGroup1', uploaded)).toBeNull();
    expect(normalizeKey('*ItemName (Optional)')).toBe('itemname');
    expect(sanitizeFilename('Pork/Sisig: "Special"?  ')).toBe('Pork_Sisig_ _Special__');
    expect(autoDetectDownloaderColumns(['*ItemName', 'Photo 1'])).toEqual({
      nameCol: '*ItemName',
      photoCol: 'Photo 1',
    });
  });

  it('parses and computes dish filenames identically to imageRenamer.py', () => {
    expect(extractBaseFilename('Crispy Pata.v2.jpg')).toEqual(['Crispy Pata.v2', '.jpg']);
    expect(parseDishFilename('Beef Nilaga - Sharing.png')).toEqual({
      baseName: 'Beef Nilaga',
      detectedVariant: 'Sharing',
      ext: '.png',
    });
    expect(parseDishFilename('Pork Sinigang (Solo).jpg')).toEqual({
      baseName: 'Pork Sinigang',
      detectedVariant: 'Solo',
      ext: '.jpg',
    });
    expect(parseDishFilename('Bulalo.jfif')).toEqual({
      baseName: 'Bulalo',
      detectedVariant: null,
      ext: '.jfif',
    });
    expect(computeNewFilename('Beef Nilaga', 'Solo', '', '', 'Sharing', '.png')).toBe(
      'Beef Nilaga - Solo.png'
    );
    expect(computeNewFilename('Beef Nilaga', 'Custom', 'Platter', '', null, '.png')).toBe(
      'Beef Nilaga - Platter.png'
    );
    expect(computeNewFilename('Beef Nilaga', 'Solo', '', 'CustomExact', null, '.png')).toBe(
      'CustomExact.png'
    );
    expect(cleanTextSpacing('  Beef  - -  Nilaga - ')).toBe('Beef - Nilaga');
    expect(toTitleCase('beef nilaga - solo')).toBe('Beef Nilaga - Solo');
  });

  it('encodes valid 24-bit BMP header and parses padding colors', () => {
    expect(parseColor('Transparent')).toEqual([255, 255, 255, 0]);
    expect(parseColor('Dark Gray')).toEqual([50, 50, 50, 255]);
    const rgba = new Uint8ClampedArray(2 * 2 * 4).fill(255);
    const bmp = encodeBmp24(rgba, 2, 2);
    expect(bmp[0]).toBe(0x42); // B
    expect(bmp[1]).toBe(0x4d); // M
    expect(bmp.byteLength).toBe(54 + 8 * 2); // 2px * 3 = 6 padded to 8 bytes per row * 2 rows
  });
});

describe('Excel, CSV, and Interactive HTML Report Generation', () => {
  const { grabMap, pandaMap } = parseMappingCsvText(SAMPLE_MAPPING_CSV, 'sample');
  const grabProc = processGrabTables([parseCsvText(GRAB_SAMPLE_CSV)], grabMap)!;
  const pandaProc = processPandaTables([parseCsvText(PANDA_SAMPLE_CSV)], pandaMap)!;

  it('generates styled single-sheet Excel workbook with Grab & Panda side-by-side', async () => {
    const gTbl = buildGrabSummaryTable(grabProc.rows, grabProc.merchantCol, grabProc.netSalesCol, 'ALL', 'August 2026');
    const pTbl = buildPandaSummaryTable(
      pandaProc.rows,
      pandaProc.outletCol,
      pandaProc.salesCol,
      pandaProc.ordersCol,
      'ALL',
      'August 2026'
    );
    const xlsxBytes = await generateSingleSheetExcelBytes(gTbl, pTbl, 'August 2026 Summary');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBytes.buffer as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.name).toBe('August 2026 Summary');
    expect(ws.getCell(1, 1).value).toBe('Branch');
    expect(ws.getCell(1, 2).value).toBe('Merchant');
    const pStartCol = gTbl.columns.length + 3;
    expect(ws.getCell(1, pStartCol).value).toBe('Branch');
    expect(ws.getCell(1, pStartCol + 1).value).toBe('Outlet Name');
  });

  it('generates combined CSV with Branch filter header and interactive HTML with all months', () => {
    const gTbl = buildGrabSummaryTable(grabProc.rows, grabProc.merchantCol, grabProc.netSalesCol, 'ALL', 'August 2026');
    const pTbl = buildPandaSummaryTable(
      pandaProc.rows,
      pandaProc.outletCol,
      pandaProc.salesCol,
      pandaProc.ordersCol,
      'ALL',
      'August 2026'
    );
    const csv = generateCombinedCsvText(gTbl, pTbl, 'ALL');
    expect(csv.startsWith('Filter by Branch: ALL\n\n')).toBe(true);
    expect(csv).toContain('Overall Total');

    const html = generateInteractiveHtmlReport({
      grabRows: grabProc.rows,
      pandaRows: pandaProc.rows,
      gDate: grabProc.dateCol,
      pDate: pandaProc.dateCol,
      gMerch: grabProc.merchantCol,
      pOutlet: pandaProc.outletCol,
      gSales: grabProc.netSalesCol,
      pSales: pandaProc.salesCol,
      pOrders: pandaProc.ordersCol,
      reportMode: 'COMBINED',
      initialBranch: 'ALL',
      initialMonth: 'ALL',
    });
    expect(html).toContain('CloudKitchen Admin Tool - Executive Sales Summary Report');
    expect(html).toContain('August 2026');
    expect(html).toContain('September 2026');
    expect(html).toContain('generateSparklineSVG');
    expect(html).not.toMatch(/airkitchen/i);
  });
});

describe('Direct Python-vs-TypeScript Exact Parity Test', () => {
  it('matches Python createReport.py summaries, months, and totals identically', () => {
    const pyScript = `
import io, json, sys
sys.path.insert(0, ${JSON.stringify(ROOT_DIR)})
import pandas as pd
import createReport as cr
import imageRenamer as ir
import addNewMenu as anm

map_df = pd.read_csv(io.StringIO(${JSON.stringify(SAMPLE_MAPPING_CSV)}))
grab_map = {cr.normalize_name(m): str(b).strip() for m, b in zip(map_df['GRAB MERCHANT'], map_df['GRAB BRANCH']) if pd.notna(m) and pd.notna(b)}
panda_map = {cr.normalize_name(o): str(b).strip() for o, b in zip(map_df['PANDA OUTLET NAME'], map_df['PANDA BRANCH']) if pd.notna(o) and pd.notna(b)}

g_df, g_date, g_merch, g_sales = cr.process_grab_data([io.StringIO(${JSON.stringify(GRAB_SAMPLE_CSV)})], grab_map)
p_df, p_date, p_outlet, p_sales, p_orders = cr.process_panda_data([io.StringIO(${JSON.stringify(PANDA_SAMPLE_CSV)})], panda_map)

g_months = cr.get_available_months(g_df, g_date)
p_months = cr.get_available_months(p_df, p_date)
g_aug = cr.build_grab_summary_table(g_df, g_date, g_merch, g_sales, 'ALL', 'August 2026').to_dict(orient='records')
p_aug = cr.build_panda_summary_table(p_df, p_date, p_outlet, p_sales, p_orders, 'ALL', 'August 2026').to_dict(orient='records')

print(json.dumps({
  'g_months': g_months,
  'p_months': p_months,
  'g_aug': g_aug,
  'p_aug': p_aug,
  'dish_parse': list(ir.parse_dish_filename('Pork Sinigang (Sharing).png')),
  'menu_match': anm.find_best_matching_column('OptionGroup1', ['OptionGroup1', 'ItemName']),
}))
`;
    const pyOut = execFileSync(getPythonExecutable(), ['-c', pyScript], { encoding: 'utf-8' });
    const pyResult = JSON.parse(pyOut);

    const { grabMap, pandaMap } = parseMappingCsvText(SAMPLE_MAPPING_CSV, 'sample');
    const grabProc = processGrabTables([parseCsvText(GRAB_SAMPLE_CSV)], grabMap)!;
    const pandaProc = processPandaTables([parseCsvText(PANDA_SAMPLE_CSV)], pandaMap)!;

    expect(getAvailableMonths(grabProc.rows, grabProc.dateCol)).toEqual(pyResult.g_months);
    expect(getAvailableMonths(pandaProc.rows, pandaProc.dateCol)).toEqual(pyResult.p_months);

    const tsGAug = buildGrabSummaryTable(grabProc.rows, grabProc.merchantCol, grabProc.netSalesCol, 'ALL', 'August 2026').rows;
    const tsPAug = buildPandaSummaryTable(
      pandaProc.rows,
      pandaProc.outletCol,
      pandaProc.salesCol,
      pandaProc.ordersCol,
      'ALL',
      'August 2026'
    ).rows;

    expect(tsGAug).toEqual(pyResult.g_aug);
    expect(tsPAug).toEqual(pyResult.p_aug);

    const dishParsed = parseDishFilename('Pork Sinigang (Sharing).png');
    expect([dishParsed.baseName, dishParsed.detectedVariant, dishParsed.ext]).toEqual(pyResult.dish_parse);
    expect(findBestMatchingColumn('OptionGroup1', ['OptionGroup1', 'ItemName'])).toBe(pyResult.menu_match);
  });
});

describe('Cloudflare Worker Auth, Mapping & SSRF Protection', () => {
  const mockAssets = {
    async fetch(req: Request) {
      const u = new URL(req.url);
      if (u.pathname.includes('mapping')) {
        return new Response(SAMPLE_MAPPING_CSV, { status: 200 });
      }
      return new Response('<html>app</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    },
  };

  it('fails closed when APP_PASSWORD is not configured', async () => {
    const env = { APP_PASSWORD: '', ASSETS: mockAssets };
    const statusRes = await worker.fetch(new Request('https://app.example/api/auth/status'), env);
    expect(await statusRes.json()).toEqual({ authenticated: false, configured: false });

    const loginRes = await worker.fetch(
      new Request('https://app.example/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password: 'any' }),
      }),
      env
    );
    expect(loginRes.status).toBe(503);
  });

  it('rejects unauthenticated API calls, accepts valid password, sets HttpOnly cookie, and blocks SSRF', async () => {
    const env = { APP_PASSWORD: 'MyStrongPassword!2026', MAPPING_CSV: SAMPLE_MAPPING_CSV, ASSETS: mockAssets };

    // Unauthenticated /api/mapping -> 401
    const unauthMap = await worker.fetch(new Request('https://app.example/api/mapping'), env);
    expect(unauthMap.status).toBe(401);

    // Wrong password -> 401
    const badLogin = await worker.fetch(
      new Request('https://app.example/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password: 'wrong' }),
      }),
      env
    );
    expect(badLogin.status).toBe(401);

    // Correct password -> 200 + Set-Cookie
    const goodLogin = await worker.fetch(
      new Request('https://app.example/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password: 'MyStrongPassword!2026' }),
      }),
      env
    );
    expect(goodLogin.status).toBe(200);
    const setCookie = goodLogin.headers.get('Set-Cookie') || '';
    expect(setCookie).toContain('ck_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    const cookieHeader = setCookie.split(';')[0];

    // Authenticated status
    const authStatus = await worker.fetch(
      new Request('https://app.example/api/auth/status', { headers: { Cookie: cookieHeader } }),
      env
    );
    expect(await authStatus.json()).toEqual({ authenticated: true, configured: true });

    // Authenticated mapping returns private CSV
    const authMap = await worker.fetch(
      new Request('https://app.example/api/mapping', { headers: { Cookie: cookieHeader } }),
      env
    );
    expect(authMap.status).toBe(200);
    expect(authMap.headers.get('X-Mapping-Source')).toBe('private');
    expect(await authMap.text()).toContain('GRAB MERCHANT');

    // SSRF blocked on localhost / private IP
    const ssrfRes = await worker.fetch(
      new Request('https://app.example/api/fetch-image', {
        method: 'POST',
        headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://127.0.0.1:8080/secret' }),
      }),
      env
    );
    expect(ssrfRes.status).toBe(403);

    // Logout clears cookie
    const logoutRes = await worker.fetch(
      new Request('https://app.example/api/auth/logout', { method: 'POST' }),
      env
    );
    expect(logoutRes.headers.get('Set-Cookie')).toContain('Max-Age=0');
  });
});
