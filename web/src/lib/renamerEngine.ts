/**
 * Exact port of imageRenamer.py pure functions.
 */

export const SUPPORTED_IMAGE_EXTENSIONS = [
  'png', 'jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp',
  'webp', 'bmp', 'dib', 'tiff', 'tif', 'gif',
  'heic', 'heif', 'avif', 'ico', 'cur', 'eps',
  'psd', 'tga', 'dds', 'pcx', 'icns', 'ppm',
  'pgm', 'pbm', 'pnm', 'qoi',
];

export const SUPPORTED_IMAGE_AND_ZIP_EXTENSIONS = [...SUPPORTED_IMAGE_EXTENSIONS, 'zip'];

export type VariantChoice = 'Solo' | 'Sharing' | 'No Suffix' | 'Custom' | 'Keep Original';

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function cleanTextSpacing(text: string): string {
  let out = text.replace(/[ \t]+/g, ' ');
  out = out.replace(/(\s*-\s*)+/g, ' - ');
  out = out.replace(/\s*-\s*$/, '');
  out = out.replace(/^\s*-\s*/, '');
  return out.replace(/^[ \-_]+|[ \-_]+$/g, '');
}

/**
 * Equivalent to Python os.path.splitext(filename).
 */
export function extractBaseFilename(filename: string): [string, string] {
  const lastSlash = Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\'));
  const baseName = lastSlash >= 0 ? filename.slice(lastSlash + 1) : filename;
  const lastDot = baseName.lastIndexOf('.');
  if (lastDot <= 0) {
    return [filename, ''];
  }
  const offset = lastSlash >= 0 ? lastSlash + 1 + lastDot : lastDot;
  return [filename.slice(0, offset), filename.slice(offset)];
}

export function parseDishFilename(filename: string): {
  baseName: string;
  detectedVariant: 'Solo' | 'Sharing' | null;
  ext: string;
} {
  const [root, ext] = extractBaseFilename(filename);
  const match = /^(.*?)([\s_-]*[(\[]?(sharing|solo)[)\]]?)$/i.exec(root);
  if (match) {
    const base = match[1].replace(/^[ \-_]+|[ \-_]+$/g, '');
    const rawTag = match[3].toLowerCase();
    const variantTag: 'Solo' | 'Sharing' = rawTag === 'sharing' ? 'Sharing' : 'Solo';
    return {
      baseName: base || root.trim(),
      detectedVariant: variantTag,
      ext,
    };
  }
  return {
    baseName: root.trim(),
    detectedVariant: null,
    ext,
  };
}

export function computeNewFilename(
  baseName: string,
  choice: VariantChoice,
  customSuffix: string,
  manualOverride: string,
  detectedVariant: 'Solo' | 'Sharing' | null,
  ext: string
): string {
  if (manualOverride.trim()) {
    const val = manualOverride.trim();
    return val.toLowerCase().endsWith(ext.toLowerCase()) ? val : `${val}${ext}`;
  }

  const cleanBase = cleanTextSpacing(baseName);

  if (choice === 'Solo') {
    return `${cleanBase} - Solo${ext}`;
  }
  if (choice === 'Sharing') {
    return `${cleanBase} - Sharing${ext}`;
  }
  if (choice === 'No Suffix') {
    return `${cleanBase}${ext}`;
  }
  if (choice === 'Custom' && customSuffix.trim()) {
    let suffix = customSuffix.trim();
    if (!suffix.startsWith(' -') && !suffix.startsWith('_') && !suffix.startsWith(' ')) {
      suffix = ` - ${suffix}`;
    }
    return `${cleanBase}${suffix}${ext}`;
  }
  if (choice === 'Keep Original') {
    if (detectedVariant) {
      return `${cleanBase} - ${detectedVariant}${ext}`;
    }
    return `${cleanBase}${ext}`;
  }
  return `${cleanBase}${ext}`;
}

/**
 * Python str.title() equivalent.
 */
export function toTitleCase(input: string): string {
  let out = '';
  let prevCased = false;
  for (const ch of input) {
    const lower = ch.toLowerCase();
    const upper = ch.toUpperCase();
    const isCased = lower !== upper;
    if (isCased) {
      out += prevCased ? lower : upper;
      prevCased = true;
    } else {
      out += ch;
      prevCased = false;
    }
  }
  return out;
}
