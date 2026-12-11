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
  convertAndCompressImage,
  FORMAT_MIME_MAP,
  TargetImageFormat,
} from '../lib/imageEngine';
import { extractBaseFilename, SUPPORTED_IMAGE_EXTENSIONS } from '../lib/renamerEngine';

interface ConvertedItem {
  originalName: string;
  convertedName: string;
  originalSizeMb: string;
  finalSizeMb: string;
  finalDims: string;
  bytes: Uint8Array;
  previewUrl: string;
  mime: string;
}

export function ImageConverterPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [targetFormat, setTargetFormat] = useState<TargetImageFormat>('PNG');
  const [maxMb, setMaxMb] = useState<number>(2.0);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [results, setResults] = useState<ConvertedItem[]>([]);
  const [zipBlob, setZipBlob] = useState<Blob | null>(null);
  const [savedMeta, setSavedMeta] = useState<{ format: TargetImageFormat; total: number; maxMb: number } | null>(null);

  useEffect(() => {
    return () => {
      results.forEach((r) => URL.revokeObjectURL(r.previewUrl));
    };
  }, [results]);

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
    const outItems: ConvertedItem[] = [];
    const errs: string[] = [];

    for (let idx = 0; idx < files.length; idx++) {
      const f = files[idx];
      setStatusText(`Converting [${idx + 1}/${files.length}]: ${f.name}`);
      setProgress((idx + 1) / files.length);

      try {
        const rawBytes = new Uint8Array(await f.arrayBuffer());
        const origSizeMb = rawBytes.byteLength / (1024 * 1024);
        const [baseName] = extractBaseFilename(f.name);
        const res = await convertAndCompressImage(rawBytes, f.name, targetFormat, maxBytes);
        const outputFilename = `${baseName}${res.ext}`;
        const finalSizeMb = res.sizeBytes / (1024 * 1024);
        const mime = FORMAT_MIME_MAP[targetFormat];
        const copy = new Uint8Array(res.bytes.byteLength);
        copy.set(res.bytes);
        const previewUrl = URL.createObjectURL(new Blob([copy.buffer], { type: mime }));

        zip.file(outputFilename, res.bytes);
        outItems.push({
          originalName: f.name,
          convertedName: outputFilename,
          originalSizeMb: `${origSizeMb.toFixed(2)} MB`,
          finalSizeMb: `${finalSizeMb.toFixed(2)} MB`,
          finalDims: `${res.width}x${res.height} px`,
          bytes: res.bytes,
          previewUrl,
          mime,
        });
      } catch (e) {
        errs.push(`Failed to convert ${f.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    const generatedZip = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    setErrors(errs);
    setResults(outItems);
    setZipBlob(generatedZip);
    setSavedMeta({ format: targetFormat, total: files.length, maxMb });
    setStatusText('Conversion complete!');
    setProgress(1);
    setRunning(false);
  };

  const acceptStr = SUPPORTED_IMAGE_EXTENSIONS.map((e) => `.${e}`).join(',');

  return (
    <div>
      <h1 className="page-title">Image Converter</h1>
      <p className="page-subtitle">
        Upload your images to batch convert them to <strong>PNG</strong>, <strong>JPEG</strong>, <strong>WEBP</strong>, <strong>BMP</strong>, or <strong>TIFF</strong> formats. Supports <strong>all image formats</strong> including <strong>JFIF</strong>, <strong>JPEG</strong>, <strong>PNG</strong>, <strong>WEBP</strong>, <strong>HEIC</strong> (iPhone), <strong>AVIF</strong>, <strong>BMP</strong>, <strong>TIFF</strong>, <strong>GIF</strong>, <strong>ICO</strong>, and more!
      </p>

      <FileDropzone
        label="Upload Images (Any format supported: JFIF, JPG, PNG, WEBP, HEIC, AVIF, TIFF, BMP, GIF, etc.)"
        hint="Select or drag-and-drop one or multiple images of any format."
        accept={acceptStr}
        multiple
        files={files}
        onFilesSelected={handleFilesSelected}
        testId="image-converter-upload"
      />

      <h2 className="section-title">Conversion Settings</h2>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="conv-format">Target Output Format:</label>
          <select
            id="conv-format"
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
          <label htmlFor="conv-max-mb">Maximum Size per Image (MB):</label>
          <input
            id="conv-max-mb"
            type="number"
            className="input"
            min={0.1}
            max={50.0}
            step={0.1}
            value={maxMb}
            onChange={(e) => setMaxMb(Math.max(0.1, Number(e.target.value) || 0.1))}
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
              {running ? 'Converting...' : 'Start Image Conversion'}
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
            Successfully converted {results.length} of {savedMeta.total} images!
          </AlertBox>

          <div className="grid-4">
            <MetricCard label="Total Input Images" value={savedMeta.total} />
            <MetricCard label="Converted Images" value={results.length} />
            <MetricCard label="Output Format" value={savedMeta.format} />
            <MetricCard label="Max MB Limit" value={`${savedMeta.maxMb.toFixed(1)} MB`} />
          </div>

          <h3 className="section-title">Download Converted Package</h3>
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => downloadBlob(zipBlob, `Converted_Images_${savedMeta.format}.zip`)}
          >
            <Download size={16} /> Download All Images as ZIP ({savedMeta.format})
          </button>

          <h3 className="section-title">Converted Files Summary</h3>
          <DataTableView
            columns={['Original File', 'Converted File', 'Original Size', 'Final Size', 'Dimensions']}
            rows={results.map((r) => ({
              'Original File': r.originalName,
              'Converted File': r.convertedName,
              'Original Size': r.originalSizeMb,
              'Final Size': r.finalSizeMb,
              Dimensions: r.finalDims,
            }))}
            title="Converted Files"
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
                  <div style={{ fontSize: 13, color: '#9ca3af', marginBottom: 10 }}>
                    Dimensions: <code>{r.finalDims}</code> | Size: <code>{r.finalSizeMb}</code>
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
