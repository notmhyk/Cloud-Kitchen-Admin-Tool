/**
 * Exact port of viewCsvData.py helper functions.
 */

export function detectStoreColumn(columns: string[]): string | null {
  const candidates = new Set([
    'merchant name',
    'grab merchant',
    'store name',
    'merchant',
    'panda outlet name',
    'outlet name',
    'outlet',
    'store',
    'vendor',
    'restaurant',
  ]);

  for (const c of columns) {
    const cl = String(c).trim().toLowerCase();
    if (candidates.has(cl)) return c;
  }

  for (const c of columns) {
    const cl = String(c).trim().toLowerCase();
    if (['merchant', 'outlet', 'store', 'restaurant', 'vendor'].some((k) => cl.includes(k))) {
      return c;
    }
  }

  return columns.length > 0 ? columns[0] : null;
}

export function findNetSalesColumn(columns: string[]): string | null {
  const netCandidates = new Set([
    'net sales',
    'net amount',
    'merchant net payout',
    'net payout',
    'net',
    'total payout',
    'payout',
    'net total',
    'merchant payout',
  ]);

  for (const c of columns) {
    const cl = String(c).trim().toLowerCase();
    if (netCandidates.has(cl)) return c;
  }

  for (const c of columns) {
    const cl = String(c).trim().toLowerCase();
    if (cl.includes('net') || cl.includes('payout')) return c;
  }

  // Fallback to gross sales if net sales is not present
  for (const c of columns) {
    const cl = String(c).trim().toLowerCase();
    if (cl.includes('gross') || cl.includes('sales') || cl.includes('amount') || cl.includes('total')) {
      return c;
    }
  }

  return null;
}

export function parseCurrencySum(values: unknown[]): number {
  if (!values || values.length === 0) return 0;
  let total = 0;
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const cleaned = String(v).replace(/[^\d.-]/g, '');
    if (!cleaned) continue;
    const n = Number(cleaned);
    if (!Number.isNaN(n) && Number.isFinite(n)) {
      total += n;
    }
  }
  return total;
}
