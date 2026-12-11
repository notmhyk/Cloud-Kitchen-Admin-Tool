import React, { useEffect, useState } from 'react';
import JSZip from 'jszip';
import { Download } from 'lucide-react';
import {
  AlertBox,
  DataTableView,
  Expander,
  FileDropzone,
  MetricCard,
  ProgressBar,
} from '../components/UiPrimitives';
import { downloadBlob, downloadUint8Array } from '../lib/csvUtils';
import {
  FORMAT_MIME_MAP,
  PadColorName,
  resizeImageToPixels,
  TargetImageFormat,
} from '../lib/imageEngine';
import { extractBaseFilename, SUPPORTED_IMAGE_EXTENSIONS } from '../lib/renamerEngine';

interface ResizedItem {
  originalName: string;
  convertedName: string;
  origDims: string;
  convertedDims: string;
  originalSize: string;
  finalSize: string;
  bytes: Uint8Array;
  previewUrl: string;
  mime: string;
}

export function ImagePixelConverterPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [targetW, setTargetW] = useState<number>(540);
  const [targetH, setTargetH] = useState<number>(540);
  const [fitModeType, setFitModeType] = useState<'Pad' | 'Crop' | 'Stretch' | 'Proportional'>('Pad');
  const [padColorName, setPadColorName] = useState<PadColorName>('White');
  const [targetFormat, setTargetFormat] = useState<TargetImageFormat>('PNG');
  const [maxMb, setMaxMb] = useState<number>(5.0);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [results, setResults] = useState<ResizedItem[]>([]);
  const [zipBlob, setZipBlob] = useState<Blob | null>(null);
  const [savedMeta, setSavedMeta] = useState<{
    w: number;
    h: number;
    mode: string;
    format: TargetImageFormat;
    total: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      results.forEach((r) => URL.revokeObjectURL(r.previewUrl));
    };
  }, [results]);

  const fitModeLabel =
    fitModeType === 'Pad'
      ? `Pad to Canvas (${targetW}x${targetH})`
      : fitModeType === 'Crop'
      ? `Center Crop (${targetW}x${targetH})`
      : fitModeType === 'Stretch'
      ? `Stretch Fit (${targetW}x${targetH})`
      : `Proportional Scale (Max ${targetW}x${targetH})`;

  const clearResults = () => {
    results.forEach((r) => URL.revokeObjectURL(r.previewUrl));
    setResults([]);
    setZipBlob(null);
    setSavedMeta(null);
    setErrors([]);
  };

  const handleFilesSelected = (selected: File[]) => {
    clearResults();
    setFiles(selected);
  };

  const handleConvert = async () => {
    if (files.length === 0) return;
    clearResults();
    setRunning(true);
    setProgress(0);
    const maxBytes = Math.floor(maxMb * 1024 * 1024);
    const zip = new JSZip();
    const outItems: ResizedItem[] = [];
    const errs: string[] = [];

    for (let idx = 0; idx < files.length; idx++) {
      const f = files[idx];
      setStatusText(`Processing [${idx + 1}/${files.length}]: ${f.name}`);
      setProgress((idx + 1) / files.length);

      try {
        const rawBytes = new Uint8Array(await f.arrayBuffer());
        const origSizeMb = rawBytes.byteLength / (1024 * 1024);
        const [baseName] = extractBaseFilename(f.name);
        const res = await resizeImageToPixels({
          rawBytes,
          filename: f.name,
          targetW,
          targetH,
          fitMode: fitModeLabel,
          padColorName,
          targetFormat,
          maxBytes,
        });
        const outputFilename = `${baseName}_${targetW}x${targetH}${res.ext}`;
        const finalSizeMb = res.sizeBytes / (1024 * 1024);
        const mime = FORMAT_MIME_MAP[targetFormat];
        const copy = new Uint8Array(res.bytes.byteLength);
        copy.set(res.bytes);
        const previewUrl = URL.createObjectURL(new Blob([copy.buffer], { type: mime }));

        zip.file(outputFilename, res.bytes);
        outItems.push({
          originalName: f.name,
          convertedName: outputFilename,
          origDims: `${res.origWidth}x${res.origHeight} px`,
          convertedDims: `${res.width}x${res.height} px`,
          originalSize: `${origSizeMb.toFixed(2)} MB`,
          finalSize: `${finalSizeMb.toFixed(2)} MB`,
          bytes: res.bytes,
          previewUrl,
          mime,
        });
      } catch (e) {
        errs.push(`Failed to process ${f.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    const generatedZip = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    setErrors(errs);
    setResults(outItems);
    setZipBlob(generatedZip);
    setSavedMeta({ w: targetW, h: targetH, mode: fitModeLabel, format: targetFormat, total: files.length });
    setStatusText('Pixel conversion complete!');
    setProgress(1);
    setRunning(false);
  };

  const acceptStr = SUPPORTED_IMAGE_EXTENSIONS.map((e) => `.${e}`).join(',');

  return (
    <div>
      <h1 className="page-title">Image Converter (540x540 Pixels)</h1>
      <p className="page-subtitle">
        Convert and resize your images to exact pixel dimensions (default <strong>540 x 540 pixels</strong>). Supports <strong>all image formats</strong> including <strong>JFIF</strong>, <strong>JPEG</strong>, <strong>PNG</strong>, <strong>WEBP</strong>, <strong>HEIC</strong> (iPhone), <strong>AVIF</strong>, <strong>BMP</strong>, <strong>TIFF</strong>, <strong>GIF</strong>, and more!
      </p>

      <FileDropzone
        label="Upload Images to Resize (Any format: JFIF, JPG, PNG, WEBP, HEIC, AVIF, TIFF, BMP, GIF, etc.)"
        hint="Select or drag-and-drop one or multiple images to convert to 540x540 pixels."
        accept={acceptStr}
        multiple
        files={files}
        onFilesSelected={handleFilesSelected}
        testId="pixel-converter-upload"
      />

      <h2 className="section-title">Dimension &amp; Resizing Settings</h2>
      <div className="grid-3">
        <div className="field">
          <label htmlFor="px-w">Target Width (px):</label>
          <input
            id="px-w"
            type="number"
            className="input"
            min={10}
            max={4096}
            step={10}
            value={targetW}
            onChange={(e) => setTargetW(Math.max(10, Math.min(4096, Number(e.target.value) || 540)))}
          />
        </div>
        <div className="field">
          <label htmlFor="px-h">Target Height (px):</label>
          <input
            id="px-h"
            type="number"
            className="input"
            min={10}
            max={4096}
            step={10}
            value={targetH}
            onChange={(e) => setTargetH(Math.max(10, Math.min(4096, Number(e.target.value) || 540)))}
          />
        </div>
        <div className="field">
          <label htmlFor="px-mode">Resizing Mode:</label>
          <select
            id="px-mode"
            className="select"
            value={fitModeType}
            onChange={(e) => setFitModeType(e.target.value as typeof fitModeType)}
          >
            <option value="Pad">Pad to Canvas ({targetW}x{targetH})</option>
            <option value="Crop">Center Crop ({targetW}x{targetH})</option>
            <option value="Stretch">Stretch Fit ({targetW}x{targetH})</option>
            <option value="Proportional">Proportional Scale (Max {targetW}x{targetH})</option>
          </select>
        </div>
      </div>

      <div className="grid-3">
        <div className="field">
          <label htmlFor="px-pad-color">Canvas Padding Color (for Pad mode):</label>
          <select
            id="px-pad-color"
            className="select"
            value={padColorName}
            disabled={fitModeType !== 'Pad'}
            onChange={(e) => setPadColorName(e.target.value as PadColorName)}
          >
            {(['White', 'Black', 'Transparent', 'Light Gray', 'Dark Gray'] as PadColorName[]).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="px-format">Output Image Format:</label>
          <select
            id="px-format"
            className="select"
            value={targetFormat}
            onChange={(e) => setTargetFormat(e.target.value as TargetImageFormat)}
          >
            {(['PNG', 'JPEG', 'WEBP', 'BMP', 'TIFF'] as TargetImageFormat[]).map((fmt) => (
              <option key={fmt} value={fmt}>{fmt}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="px-max-mb">Max Size per Image (MB):</label>
          <input
            id="px-max-mb"
            type="number"
            className="input"
            min={0.1}
            max={50.0}
            step={0.5}
            value={maxMb}
            onChange={(e) => setMaxMb(Math.max(0.1, Number(e.target.value) || 5.0))}
          />
        </div>
      </div>

      {files.length > 0 && (
        <>
          <hr className="divider" />
          <div style={{ display: 'flex', gap: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 4 }}
              disabled={running}
              onClick={handleConvert}
            >
              {running ? 'Resizing...' : 'Start 540x540 Pixel Conversion'}
            </button>
            {results.length > 0 && (
              <button type="button" className="btn" style={{ flex: 1 }} onClick={clearResults}>
                Clear Results
              </button>
            )}
          </div>
        </>
      )}

      {running && <ProgressBar value={progress} label={statusText} />}
      {errors.map((err, i) => (
        <AlertBox key={i} variant="error">{err}</AlertBox>
      ))}

      {results.length > 0 && savedMeta && zipBlob && (
        <>
          <AlertBox variant="success">
            Successfully converted {results.length} of {savedMeta.total} images to {savedMeta.w}x{savedMeta.h} pixels!
          </AlertBox>

          <div className="grid-4">
            <MetricCard label="Total Images" value={savedMeta.total} />
            <MetricCard label="Target Resolution" value={`${savedMeta.w} x ${savedMeta.h} px`} />
            <MetricCard label="Resizing Mode" value={savedMeta.mode.split(' (')[0]} />
            <MetricCard label="Output Format" value={savedMeta.format} />
          </div>

          <h3 className="section-title">Download Converted ZIP Package</h3>
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => downloadBlob(zipBlob, `Resized_Images_${savedMeta.w}x${savedMeta.h}_${savedMeta.format}.zip`)}
          >
            <Download size={16} /> Download All Resized Images ({savedMeta.w}x{savedMeta.h} px ZIP)
          </button>

          <h3 className="section-title">Converted Files Summary Table</h3>
          <DataTableView
            columns={['Original File', 'Converted File', 'Original Dims', 'Converted Dims', 'Original Size', 'Final Size']}
            rows={results.map((r) => ({
              'Original File': r.originalName,
              'Converted File': r.convertedName,
              'Original Dims': r.origDims,
              'Converted Dims': r.convertedDims,
              'Original Size': r.originalSize,
              'Final Size': r.finalSize,
            }))}
            title="Resized Images Summary"
          />

          <Expander title="Individual Image Download & Previews" defaultOpen>
            {results.map((r, idx) => (
              <div className="preview-row" key={`${r.convertedName}-${idx}`}>
                <div>
                  {savedMeta.format !== 'TIFF' ? (
                    <img src={r.previewUrl} alt={r.convertedName} className="preview-thumb" />
                  ) : (
                    <div className="card" style={{ textAlign: 'center', fontSize: 12 }}>
                      {r.convertedName}
                    </div>
                  )}
                </div>
                <div>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>{r.convertedName}</div>
                  <div style={{ fontSize: 13, color: '#9ca3af', marginBottom: 4 }}>
                    Dimensions: <code>{r.origDims}</code> → <code>{r.convertedDims}</code>
                  </div>
                  <div style={{ fontSize: 13, color: '#9ca3af', marginBottom: 10 }}>
                    File Size: <code>{r.finalSize}</code>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => downloadUint8Array(r.bytes, r.convertedName, r.mime)}
                  >
                    <Download size={14} /> Download {r.convertedName}
                  </button>
                </div>
              </div>
            ))}
          </Expander>
        </>
      )}
    </div>
  );
}
