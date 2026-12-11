import Papa from 'papaparse';

export interface BranchMappings {
  grabMap: Record<string, string>;
  pandaMap: Record<string, string>;
  source: 'private' | 'sample' | 'custom';
}

/**
 * Exact port of Python normalize_name(val) in createReport.py / viewCsvData.py.
 */
export function normalizeName(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' && Number.isNaN(val)) return '';
  let s = String(val);
  // Remove BOM, 'Â', non-breaking spaces (\xa0, \u00a0)
  s = s.replace(/\ufeff/g, '').replace(/Â/g, '').replace(/\u00a0/g, ' ');
  // Normalize unicode (NFKD)
  s = s.normalize('NFKD');
  // Replace en-dashes, em-dashes, and special dash characters with standard hyphen '-'
  s = s.replace(/[\u2013\u2014\u2015\u2212]/g, '-');
  // Lowercase and strip
  s = s.toLowerCase().trim();
  // Collapse consecutive whitespace
  s = s.replace(/\s+/g, ' ');
  return s;
}

/**
 * Exact port of lookup_branch(store_name, branch_map) in createReport.py.
 */
export function lookupBranch(storeName: unknown, branchMap: Record<string, string>): string {
  if (storeName === null || storeName === undefined) return 'Unassigned';
  if (typeof storeName === 'number' && Number.isNaN(storeName)) return 'Unassigned';
  const norm = normalizeName(storeName);
  if (!norm) return 'Unassigned';

  // 1. Direct match
  if (Object.prototype.hasOwnProperty.call(branchMap, norm)) {
    return branchMap[norm];
  }

  // 2. Substring match
  for (const [keyNorm, branch] of Object.entries(branchMap)) {
    if (keyNorm && (norm.includes(keyNorm) || keyNorm.includes(norm))) {
      return branch;
    }
  }

  // 3. Keyword location fallback
  if (norm.includes('caloocan')) return 'Caloocan City';
  if (['balibago', 'angeles', 'mabalacat', 'jumbo jenra'].some((k) => norm.includes(k))) {
    return 'Angeles City';
  }
  if (['san fernando', 'fernando'].some((k) => norm.includes(k))) {
    return 'San Fernando City';
  }
  if (['quezon city', 'quezon', 'qc'].some((k) => norm.includes(k))) {
    return 'Quezon City';
  }

  return 'Unassigned';
}

/**
 * Exact port of vlookup_grab_branch(store_name, grab_map, panda_map) in viewCsvData.py.
 */
export function vlookupGrabBranch(
  storeName: unknown,
  grabMap: Record<string, string>,
  pandaMap: Record<string, string>
): string {
  if (storeName === null || storeName === undefined) return 'Unmapped';
  if (typeof storeName === 'number' && Number.isNaN(storeName)) return 'Unmapped';
  const rawStr = String(storeName).trim();
  const norm = normalizeName(rawStr);
  if (!norm) return 'Unmapped';

  // 1. Direct VLOOKUP match in Grab Merchant mapping
  if (Object.prototype.hasOwnProperty.call(grabMap, norm)) {
    return grabMap[norm];
  }

  // 2. VLOOKUP match in Panda Outlet mapping
  if (Object.prototype.hasOwnProperty.call(pandaMap, norm)) {
    return pandaMap[norm];
  }

  // 3. Substring VLOOKUP match
  for (const [mNorm, branch] of Object.entries(grabMap)) {
    if (mNorm && (norm.includes(mNorm) || mNorm.includes(norm))) {
      return branch;
    }
  }
  for (const [oNorm, branch] of Object.entries(pandaMap)) {
    if (oNorm && (norm.includes(oNorm) || oNorm.includes(norm))) {
      return branch;
    }
  }

  // 4. Keyword location fallback
  if (norm.includes('caloocan')) return 'Caloocan City';
  if (['balibago', 'angeles', 'mabalacat', 'jumbo jenra'].some((k) => norm.includes(k))) {
    return 'Angeles City';
  }
  if (['san fernando', 'fernando'].some((k) => norm.includes(k))) {
    return 'San Fernando City';
  }
  if (['quezon city', 'quezon', 'qc'].some((k) => norm.includes(k))) {
    return 'Quezon City';
  }

  return 'Unmapped';
}

export function parseMappingCsvText(
  csvText: string,
  source: 'private' | 'sample' | 'custom' = 'sample'
): BranchMappings {
  const grabMap: Record<string, string> = {};
  const pandaMap: Record<string, string> = {};

  const parsed = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  for (const row of parsed.data) {
    const gm = row['GRAB MERCHANT'];
    const gb = row['GRAB BRANCH'];
    if (gm && gb && String(gm).trim() && String(gb).trim()) {
      grabMap[normalizeName(gm)] = String(gb).trim();
    }

    const po = row['PANDA OUTLET NAME'];
    const pb = row['PANDA BRANCH'];
    if (po && pb && String(po).trim() && String(pb).trim()) {
      pandaMap[normalizeName(po)] = String(pb).trim();
    }
  }

  return { grabMap, pandaMap, source };
}

export async function fetchBranchMappings(): Promise<BranchMappings> {
  try {
    const res = await fetch('/api/mapping', { credentials: 'include' });
    if (res.ok) {
      const source = res.headers.get('X-Mapping-Source') === 'private' ? 'private' : 'sample';
      const text = await res.text();
      return parseMappingCsvText(text, source);
    }
  } catch {
    // Fallback below
  }

  try {
    const res = await fetch('/mapping/mapping%20proj.sample.csv');
    if (res.ok) {
      const text = await res.text();
      return parseMappingCsvText(text, 'sample');
    }
  } catch {
    // Empty fallback
  }

  return { grabMap: {}, pandaMap: {}, source: 'sample' };
}
