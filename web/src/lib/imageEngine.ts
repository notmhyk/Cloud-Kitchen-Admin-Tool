/**
 * Full browser-side image decode, convert, compress, and pixel-resize engine.
 * Exact parity with imageConverter.py, imagePixelConverter.py, imageDownloader.py, and addNewMenu.py.
 *
 * Input decoders:
 *   - Native browser decode (PNG, JPEG, JFIF, WEBP, AVIF, GIF, BMP, ICO) with automatic EXIF orientation
 *   - heic-to (HEIC / HEIF iPhone photos)
 *   - utif2 (TIFF / TIF)
 *   - ag-psd (PSD)
 *
 * Output encoders:
 *   - PNG, JPEG, WEBP (HTMLCanvasElement.toBlob)
 *   - BMP (24-bit uncompressed Windows BMP encoder)
 *   - TIFF (utif2.encodeImage)
 */
import * as UTIF from 'utif2';

export type TargetImageFormat = 'PNG' | 'JPEG' | 'WEBP' | 'BMP' | 'TIFF';
export type PadColorName = 'White' | 'Black' | 'Transparent' | 'Light Gray' | 'Dark Gray';

export const FORMAT_EXT_MAP: Record<TargetImageFormat, string> = {
  PNG: '.png',
  JPEG: '.jpg',
  WEBP: '.webp',
  BMP: '.bmp',
  TIFF: '.tiff',
};

export const FORMAT_MIME_MAP: Record<TargetImageFormat, string> = {
  PNG: 'image/png',
  JPEG: 'image/jpeg',
  WEBP: 'image/webp',
  BMP: 'image/bmp',
  TIFF: 'image/tiff',
};

export function parseColor(colorName: string): [number, number, number, number] {
  const colorMap: Record<string, [number, number, number, number]> = {
    White: [255, 255, 255, 255],
    Black: [0, 0, 0, 255],
    Transparent: [255, 255, 255, 0],
    'Light Gray': [240, 240, 240, 255],
    'Dark Gray': [50, 50, 50, 255],
  };
  return colorMap[colorName] || [255, 255, 255, 255];
}

function isHeicFile(filename: string, bytes: Uint8Array): boolean {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return true;
  // Check ISO BMFF ftyp box for heic/heix/mif1/msf1
  if (bytes.length >= 12) {
    const ftyp = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (ftyp === 'ftyp' && ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) {
      return true;
    }
  }
  return false;
}

function isTiffFile(filename: string, bytes: Uint8Array): boolean {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return true;
  if (bytes.length >= 4) {
    const le = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
    const be = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a;
    if (le || be) return true;
  }
  return false;
}

function isPsdFile(filename: string, bytes: Uint8Array): boolean {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.psd')) return true;
  if (bytes.length >= 4) {
    return bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53; // 8BPS
  }
  return false;
}

function canvasFromRgba(rgba: Uint8ClampedArray, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

async function decodeBlobToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  // createImageBitmap applies EXIF orientation automatically by default in modern browsers
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return canvas;
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return await new Promise<HTMLCanvasElement>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        resolve(canvas);
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Unsupported or corrupted image format'));
    };
    img.src = url;
  });
}

/**
 * Decode arbitrary image bytes into an HTMLCanvasElement.
 */
export async function decodeImageToCanvas(
  rawBytes: Uint8Array,
  filename = 'image'
): Promise<HTMLCanvasElement> {
  const copy = new Uint8Array(rawBytes.byteLength);
  copy.set(rawBytes);

  if (isHeicFile(filename, copy)) {
    const { heicTo } = await import('heic-to');
    const convertedBlob = await heicTo({
      blob: new Blob([copy.buffer], { type: 'image/heic' }),
      type: 'image/png',
    });
    return decodeBlobToCanvas(convertedBlob);
  }

  if (isTiffFile(filename, copy)) {
    const ifds = UTIF.decode(copy.buffer);
    if (!ifds || ifds.length === 0) throw new Error('Invalid TIFF image');
    UTIF.decodeImage(copy.buffer, ifds[0]);
    const rgba = UTIF.toRGBA8(ifds[0]);
    return canvasFromRgba(new Uint8ClampedArray(rgba), ifds[0].width, ifds[0].height);
  }

  if (isPsdFile(filename, copy)) {
    const { readPsd } = await import('ag-psd');
    const psd = readPsd(copy.buffer, { skipLayerImageData: true });
    if (psd.canvas) {
      return psd.canvas as HTMLCanvasElement;
    }
    throw new Error('PSD does not contain composite image data');
  }

  return decodeBlobToCanvas(new Blob([copy.buffer]));
}

/**
 * Pure-JS 24-bit Windows BMP encoder.
 */
export function encodeBmp24(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelArraySize = rowStride * height;
  const fileSize = 54 + pixelArraySize;
  const buf = new ArrayBuffer(fileSize);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  // BITMAPFILEHEADER (14 bytes)
  out[0] = 0x42; // 'B'
  out[1] = 0x4d; // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER (40 bytes)
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true); // positive = bottom-up
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 24, true); // bpp
  view.setUint32(30, 0, true); // BI_RGB
  view.setUint32(34, pixelArraySize, true);
  view.setInt32(38, 2835, true); // 72 DPI
  view.setInt32(42, 2835, true);

  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    const dstRowStart = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const sIdx = (srcY * width + x) * 4;
      const dIdx = dstRowStart + x * 3;
      const a = rgba[sIdx + 3] / 255;
      const r = Math.round(rgba[sIdx] * a + 255 * (1 - a));
      const g = Math.round(rgba[sIdx + 1] * a + 255 * (1 - a));
      const b = Math.round(rgba[sIdx + 2] * a + 255 * (1 - a));
      out[dIdx] = b;
      out[dIdx + 1] = g;
      out[dIdx + 2] = r;
    }
  }

  return out;
}

function flattenOpaqueCanvas(src: HTMLCanvasElement, bgRgb = '#ffffff'): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgRgb;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0);
  return c;
}

function resizeCanvas(src: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, width, height);
  return c;
}

async function encodeCanvas(
  canvas: HTMLCanvasElement,
  format: TargetImageFormat,
  quality?: number
): Promise<Uint8Array> {
  if (format === 'BMP') {
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return encodeBmp24(imgData.data, canvas.width, canvas.height);
  }
  if (format === 'TIFF') {
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const ab = UTIF.encodeImage(new Uint8Array(imgData.data.buffer), canvas.width, canvas.height);
    return new Uint8Array(ab);
  }
  const mime = FORMAT_MIME_MAP[format];
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error(`Failed to encode ${format}`))),
      mime,
      quality
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Exact port of convert_to_png_bytes(raw_bytes) in imageDownloader.py / addNewMenu.py.
 */
export async function convertBytesToPng(rawBytes: Uint8Array, filename = 'image'): Promise<Uint8Array> {
  const canvas = await decodeImageToCanvas(rawBytes, filename);
  return encodeCanvas(canvas, 'PNG');
}

/**
 * Exact port of convert_and_compress_image(...) in imageConverter.py.
 */
export async function convertAndCompressImage(
  rawBytes: Uint8Array,
  filename: string,
  targetFormat: TargetImageFormat,
  maxBytes: number
): Promise<{
  bytes: Uint8Array;
  ext: string;
  sizeBytes: number;
  width: number;
  height: number;
}> {
  const ext = FORMAT_EXT_MAP[targetFormat] || '.jpg';
  const decoded = await decodeImageToCanvas(rawBytes, filename);
  let curr = targetFormat === 'JPEG' || targetFormat === 'BMP' ? flattenOpaqueCanvas(decoded) : decoded;

  if (targetFormat === 'JPEG' || targetFormat === 'WEBP') {
    let quality = 95;
    let out = await encodeCanvas(curr, targetFormat, quality / 100);

    // First pass: reduce quality 95 -> 15 step 5
    while (out.byteLength > maxBytes && quality > 15) {
      quality -= 5;
      out = await encodeCanvas(curr, targetFormat, quality / 100);
    }

    // Second pass: scale down by 0.9 until <= maxBytes (floor 100px)
    while (out.byteLength > maxBytes && curr.width > 100 && curr.height > 100) {
      const newW = Math.max(Math.floor(curr.width * 0.9), 100);
      const newH = Math.max(Math.floor(curr.height * 0.9), 100);
      curr = resizeCanvas(curr, newW, newH);
      out = await encodeCanvas(curr, targetFormat, quality / 100);
    }

    return { bytes: out, ext, sizeBytes: out.byteLength, width: curr.width, height: curr.height };
  }

  // PNG, BMP, TIFF
  let out = await encodeCanvas(curr, targetFormat);
  while (out.byteLength > maxBytes && curr.width > 100 && curr.height > 100) {
    const newW = Math.max(Math.floor(curr.width * 0.9), 100);
    const newH = Math.max(Math.floor(curr.height * 0.9), 100);
    curr = resizeCanvas(curr, newW, newH);
    out = await encodeCanvas(curr, targetFormat);
  }

  return { bytes: out, ext, sizeBytes: out.byteLength, width: curr.width, height: curr.height };
}

/**
 * Exact port of resize_image_to_pixels(...) in imagePixelConverter.py.
 */
export async function resizeImageToPixels(params: {
  rawBytes: Uint8Array;
  filename: string;
  targetW: number;
  targetH: number;
  fitMode: string;
  padColorName: PadColorName;
  targetFormat: TargetImageFormat;
  maxBytes: number;
}): Promise<{
  bytes: Uint8Array;
  ext: string;
  sizeBytes: number;
  origWidth: number;
  origHeight: number;
  width: number;
  height: number;
}> {
  const { rawBytes, filename, targetW, targetH, fitMode, padColorName, targetFormat, maxBytes } = params;
  const ext = FORMAT_EXT_MAP[targetFormat] || '.png';
  const img = await decodeImageToCanvas(rawBytes, filename);
  const origW = img.width;
  const origH = img.height;

  let finalCanvas: HTMLCanvasElement;

  if (fitMode.startsWith('Pad to Canvas')) {
    // Thumbnail preserving aspect ratio (never upscales beyond orig if smaller, matching PIL thumbnail)
    const scale = Math.min(1, targetW / origW, targetH / origH);
    const newW = Math.max(1, Math.round(origW * scale));
    const newH = Math.max(1, Math.round(origH * scale));
    const bg = parseColor(padColorName);

    finalCanvas = document.createElement('canvas');
    finalCanvas.width = targetW;
    finalCanvas.height = targetH;
    const ctx = finalCanvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (targetFormat === 'JPEG' || targetFormat === 'BMP' || bg[3] === 255) {
      ctx.fillStyle = `rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`;
      ctx.fillRect(0, 0, targetW, targetH);
    } else if (bg[3] > 0) {
      ctx.fillStyle = `rgba(${bg[0]}, ${bg[1]}, ${bg[2]}, ${bg[3] / 255})`;
      ctx.fillRect(0, 0, targetW, targetH);
    }
    const pasteX = Math.floor((targetW - newW) / 2);
    const pasteY = Math.floor((targetH - newH) / 2);
    ctx.drawImage(img, pasteX, pasteY, newW, newH);
  } else if (fitMode.startsWith('Center Crop')) {
    const targetRatio = targetW / targetH;
    const origRatio = origW / origH;
    let left = 0;
    let top = 0;
    let cropW = origW;
    let cropH = origH;

    if (origRatio > targetRatio) {
      cropW = Math.floor(origH * targetRatio);
      left = Math.floor((origW - cropW) / 2);
    } else {
      cropH = Math.floor(origW / targetRatio);
      top = Math.floor((origH - cropH) / 2);
    }

    finalCanvas = document.createElement('canvas');
    finalCanvas.width = targetW;
    finalCanvas.height = targetH;
    const ctx = finalCanvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (targetFormat === 'JPEG' || targetFormat === 'BMP') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(img, left, top, cropW, cropH, 0, 0, targetW, targetH);
  } else if (fitMode.startsWith('Stretch')) {
    finalCanvas = document.createElement('canvas');
    finalCanvas.width = targetW;
    finalCanvas.height = targetH;
    const ctx = finalCanvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (targetFormat === 'JPEG' || targetFormat === 'BMP') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);
  } else if (fitMode.startsWith('Proportional')) {
    const scale = Math.min(1, targetW / origW, targetH / origH);
    const newW = Math.max(1, Math.round(origW * scale));
    const newH = Math.max(1, Math.round(origH * scale));
    finalCanvas = resizeCanvas(img, newW, newH);
    if (targetFormat === 'JPEG' || targetFormat === 'BMP') {
      finalCanvas = flattenOpaqueCanvas(finalCanvas);
    }
  } else {
    finalCanvas = resizeCanvas(img, targetW, targetH);
    if (targetFormat === 'JPEG' || targetFormat === 'BMP') {
      finalCanvas = flattenOpaqueCanvas(finalCanvas);
    }
  }

  let quality = 95;
  let out: Uint8Array;
  if (targetFormat === 'JPEG' || targetFormat === 'WEBP') {
    out = await encodeCanvas(finalCanvas, targetFormat, quality / 100);
    while (out.byteLength > maxBytes && quality > 20) {
      quality -= 5;
      out = await encodeCanvas(finalCanvas, targetFormat, quality / 100);
    }
  } else {
    out = await encodeCanvas(finalCanvas, targetFormat);
  }

  return {
    bytes: out,
    ext,
    sizeBytes: out.byteLength,
    origWidth: origW,
    origHeight: origH,
    width: finalCanvas.width,
    height: finalCanvas.height,
  };
}
