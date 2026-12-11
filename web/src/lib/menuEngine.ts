/**
 * Exact port of addNewMenu.py & imageDownloader.py string/column matching helpers.
 */

export function normalizeKey(val: unknown): string {
  let s = String(val ?? '').trim().toLowerCase();
  for (const ch of ['*', '(', ')', 'optional', '_', ' ']) {
    s = s.split(ch).join('');
  }
  return s;
}

export function sanitizeFilename(name: unknown): string {
  const trimmed = String(name ?? '').trim().replace(/[. ]+$/, '');
  const clean = trimmed.replace(/[<>:"/\\|?*]/g, '_').trim().replace(/[. ]+$/, '');
  return clean || 'untitled';
}

export function findBestMatchingColumn(targetCol: string, uploadedCols: string[]): string | null {
  const targetNorm = normalizeKey(targetCol);

  // OptionGroup columns (OptionGroup1, OptionGroup2, etc.) must remain blank in data rows
  if (targetNorm.includes('optiongroup')) {
    return null;
  }

  // 1. Direct normalized match
  for (const col of uploadedCols) {
    if (normalizeKey(col) === targetNorm) {
      return col;
    }
  }

  // 2. Known alias dictionary
  const aliasMap: Record<string, string[]> = {
    categoryname: ['category', 'catname', 'categoryname', 'menucategory', 'category name'],
    itemname: ['item', 'itemname', 'name', 'dishname', 'productname', 'item name'],
    price: ['price', 'itemprice', 'amount', 'cost'],
    availablestatus: ['status', 'availablestatus', 'availability', 'availabilitystatus', 'available'],
    availabilityschedule: ['schedule', 'availabilityschedule', 'time', 'hours'],
    description: ['description', 'desc', 'itemdescription', 'details'],
    photo1: ['photo1', 'photo 1', 'image1', 'img1', 'url', 'image url', 'photo'],
    photo2: ['photo2', 'photo 2', 'image2', 'img2'],
    photo3: ['photo3', 'photo 3', 'image3', 'img3'],
    photo4: ['photo4', 'photo 4', 'image4', 'img4'],
  };

  const aliases = aliasMap[targetNorm] || [];
  for (const col of uploadedCols) {
    const colNorm = normalizeKey(col);
    if (aliases.includes(colNorm)) {
      return col;
    }
  }

  // 3. Partial substring match
  for (const col of uploadedCols) {
    const colNorm = normalizeKey(col);
    if (colNorm.includes(targetNorm) || targetNorm.includes(colNorm)) {
      return col;
    }
  }

  return null;
}

/**
 * Exact port of auto_detect_columns(columns) in imageDownloader.py.
 */
export function autoDetectDownloaderColumns(columns: string[]): {
  nameCol: string | null;
  photoCol: string | null;
} {
  let nameCol: string | null = null;
  let photoCol: string | null = null;

  const nameSet = new Set(['itemname', 'item', 'dishname', 'productname', 'name', 'title']);
  const photoSet = new Set(['photo1', 'photo', 'url', 'image', 'imageurl', 'photourl']);

  for (const col of columns) {
    const norm = String(col).trim().toLowerCase();
    const clean = norm.replace(/[*()_\s]/g, '');
    if (nameCol === null && nameSet.has(clean)) {
      nameCol = col;
    }
    if (photoCol === null && photoSet.has(clean)) {
      photoCol = col;
    }
  }

  return { nameCol, photoCol };
}
