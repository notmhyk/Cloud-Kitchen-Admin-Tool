import React, { useState } from 'react';
import JSZip from 'jszip';
import { Download } from 'lucide-react';
import { AlertBox, DataTableView, FileDropzone, MetricCard, ProgressBar } from '../components/UiPrimitives';
import { downloadBlob, ParsedTable, parseSpreadsheetFile, toCsvString } from '../lib/csvUtils';
import { autoDetectDownloaderColumns, sanitizeFilename } from '../lib/menuEngine';
import { convertBytesToPng } from '../lib/imageEngine';

interface DownloadResult {
  zipBlob: Blob;
  downloadedCount: number;
  failedCount: number;
  skippedCount: number;
  outputRows: Record<string, unknown>[];
}

export function ImageDownloaderPage() {
  const [file, setFile] = useState<File | null>(null);
  const [table, setTable] = useState<ParsedTable | null>(null);
  const [nameCol, setNameCol] = useState('');
  const [photoCol, setPhotoCol] = useState('');
  const [skipGrabGuide, setSkipGrabGuide] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [result, setResult] = useState<DownloadResult | null>(null);

  const handleUpload = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setError(null);
    setResult(null);
    try {
      const parsed = await parseSpreadsheetFile(f);
      setFile(f);
      setTable(parsed);
      const detected = autoDetectDownloaderColumns(parsed.columns);
      setNameCol(detected.nameCol || parsed.columns[0] || '');
      setPhotoCol(detected.photoCol || parsed.columns[1] || parsed.columns[0] || '');
    } catch (e) {
      setError(`Failed to read file: ${e instanceof Error ? e.message : String(e)}`);
      setTable(null);
    }
  };

  const handleStartDownload = async () => {
    if (!table) return;
    setRunning(true);
    setResult(null);
    setProgress(0);
    setStatusText('Starting image download...');

    const outputRows: Record<string, unknown>[] = [];
    const seenFilenames: Record<string, number> = {};
    const totalRows = table.rows.length;
    let downloadedCount = 0;
    let failedCount = 0;
    let skippedCount = 0;

    const zip = new JSZip();

    for (let idx = 0; idx < totalRows; idx++) {
      setProgress((idx + 1) / Math.max(totalRows, 1));
      const row = table.rows[idx];

      if (skipGrabGuide && idx === 0) {
        skippedCount++;
        setStatusText('Skipped Row 2 (Grab Guide Row)');
        continue;
      }

      const itemNameRaw = String(row[nameCol] ?? '').trim();
      const photoUrlRaw = String(row[photoCol] ?? '').trim();

      if (!itemNameRaw || ['nan', 'none'].includes(itemNameRaw.toLowerCase())) {
        skippedCount++;
        continue;
      }

      if (!photoUrlRaw || ['nan', 'none', ''].includes(photoUrlRaw.toLowerCase())) {
        skippedCount++;
        outputRows.push({ Itemname: itemNameRaw, URL: photoUrlRaw, Filename: 'NO_URL' });
        continue;
      }

      const baseFilename = sanitizeFilename(itemNameRaw);
      let uniqueFilename: string;
      if (Object.prototype.hasOwnProperty.call(seenFilenames, baseFilename)) {
        seenFilenames[baseFilename] += 1;
        uniqueFilename = `${baseFilename}_${seenFilenames[baseFilename]}.png`;
      } else {
        seenFilenames[baseFilename] = 0;
        uniqueFilename = `${baseFilename}.png`;
      }

      setStatusText(`Downloading [${idx + 1}/${totalRows}]: ${itemNameRaw}`);

      try {
        const res = await fetch('/api/fetch-image', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: photoUrlRaw }),
        });
        if (!res.ok) {
          failedCount++;
          outputRows.push({ Itemname: itemNameRaw, URL: photoUrlRaw, Filename: 'FAILED_DOWNLOAD' });
          continue;
        }
        const rawBytes = new Uint8Array(await res.arrayBuffer());
        if (rawBytes.byteLength === 0) {
          failedCount++;
          outputRows.push({ Itemname: itemNameRaw, URL: photoUrlRaw, Filename: 'FAILED_DOWNLOAD' });
          continue;
        }

        try {
          const pngBytes = await convertBytesToPng(rawBytes, uniqueFilename);
          zip.file(`dwnldImg/${uniqueFilename}`, pngBytes);
          downloadedCount++;
          outputRows.push({ Itemname: itemNameRaw, URL: photoUrlRaw, Filename: uniqueFilename });
        } catch {
          failedCount++;
          outputRows.push({ Itemname: itemNameRaw, URL: photoUrlRaw, Filename: 'FAILED_CONVERSION' });
        }
      } catch {
        failedCount++;
        outputRows.push({ Itemname: itemNameRaw, URL: photoUrlRaw, Filename: 'FAILED_DOWNLOAD' });
      }
    }

    const csvText = toCsvString(['Itemname', 'URL', 'Filename'], outputRows);
    zip.file('urlToImg.csv', csvText);

    const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    setStatusText('Processing complete!');
    setProgress(1);
    setRunning(false);
    setResult({
      zipBlob,
      downloadedCount,
      failedCount,
      skippedCount,
      outputRows,
    });
  };

  return (
    <div>
      <h1 className="page-title">Image Downloader</h1>
      <p className="page-subtitle">
        Upload your raw CSV file containing <strong>Itemname</strong> and <strong>Photo1</strong> (Image URL) columns. This tool will download all photos, convert them to <code>.png</code> format, store them in a <strong><code>dwnldImg</code></strong> folder, and generate a <strong><code>urlToImg.csv</code></strong> file packaged inside a downloadable <strong>ZIP archive</strong>.
      </p>

      <FileDropzone
        label="Upload Raw CSV or Excel File"
        hint="Make sure your file has 'Itemname' and 'Photo1' (URL) columns."
        accept=".csv,.xlsx,.xls"
        files={file ? [file] : []}
        onFilesSelected={handleUpload}
        testId="image-downloader-upload"
      />

      {error && <AlertBox variant="error">{error}</AlertBox>}

      {table && file && (
        <>
          <AlertBox variant="success">
            Successfully loaded <code>{file.name}</code> ({table.rows.length} rows)
          </AlertBox>

          <h2 className="section-title">Column Mapping &amp; Settings</h2>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="dl-name-col">Select Itemname Column:</label>
              <select
                id="dl-name-col"
                className="select"
                value={nameCol}
                onChange={(e) => setNameCol(e.target.value)}
              >
                {table.columns.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="dl-photo-col">Select Photo1 / URL Column:</label>
              <select
                id="dl-photo-col"
                className="select"
                value={photoCol}
                onChange={(e) => setPhotoCol(e.target.value)}
              >
                {table.columns.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={skipGrabGuide}
              onChange={(e) => setSkipGrabGuide(e.target.checked)}
            />
            <span>Ignore Row 2 (Grab&apos;s Guide Row)</span>
          </label>

          <hr className="divider" />

          <button
            type="button"
            className="btn btn-primary btn-full"
            disabled={running}
            onClick={handleStartDownload}
          >
            {running ? 'Downloading Images...' : 'Start Image Download'}
          </button>

          {running && <ProgressBar value={progress} label={statusText} />}

          {result && (
            <>
              <AlertBox variant="success">
                All images downloaded and zip package created successfully!
              </AlertBox>

              <div className="grid-3">
                <MetricCard label="Downloaded Successfully" value={result.downloadedCount} />
                <MetricCard label="Failed Downloads" value={result.failedCount} />
                <MetricCard label="Skipped / Guide Rows" value={result.skippedCount} />
              </div>

              <h3 className="section-title">Download Output ZIP Archive</h3>
              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={() => downloadBlob(result.zipBlob, 'ImageDownloader_Output.zip')}
              >
                <Download size={16} /> Download ZIP Archive (Contains urlToImg.csv &amp; dwnldImg/)
              </button>

              <h3 className="section-title">Summary CSV Preview (<code>urlToImg.csv</code>)</h3>
              <DataTableView
                columns={['Itemname', 'URL', 'Filename']}
                rows={result.outputRows}
                title="urlToImg.csv"
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
