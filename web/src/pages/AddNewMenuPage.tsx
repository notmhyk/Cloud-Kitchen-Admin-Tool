import React, { useState } from 'react';
import JSZip from 'jszip';
import { Download } from 'lucide-react';
import { AlertBox, DataTableView, FileDropzone, MetricCard, ProgressBar } from '../components/UiPrimitives';
import {
  decodeCsvBytes,
  downloadBlob,
  ParsedTable,
  parseCsvRawRows,
  parseCsvText,
  toCsvFromRawRows,
} from '../lib/csvUtils';
import { findBestMatchingColumn, normalizeKey, sanitizeFilename } from '../lib/menuEngine';
import { convertBytesToPng } from '../lib/imageEngine';

interface CreatedMenuResult {
  zipBlob: Blob;
  mappingRows: Record<string, unknown>[];
  outputHeaders: string[];
  outputPreviewRows: Record<string, unknown>[];
  downloadedCount: number;
}

export function AddNewMenuPage() {
  const [file, setFile] = useState<File | null>(null);
  const [previewTable, setPreviewTable] = useState<ParsedTable | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [result, setResult] = useState<CreatedMenuResult | null>(null);

  const handleUpload = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setError(null);
    setResult(null);
    try {
      const buf = await f.arrayBuffer();
      const parsed = parseCsvText(decodeCsvBytes(buf));
      setFile(f);
      setPreviewTable(parsed);
    } catch (e) {
      setError(`Error previewing uploaded file: ${e instanceof Error ? e.message : String(e)}`);
      setPreviewTable(null);
    }
  };

  const handleCreateMenu = async () => {
    if (!previewTable) return;
    setError(null);
    setResult(null);
    setProcessing(true);
    setProgress(0);
    setStatusText('Loading template temp.csv...');

    try {
      const tempRes = await fetch('/newmenu/temp.csv');
      if (!tempRes.ok) {
        throw new Error('Template file newmenu/temp.csv not found!');
      }
      const tempText = await tempRes.text();
      const templateRows = parseCsvRawRows(tempText);
      if (templateRows.length < 2) {
        throw new Error('Invalid template file in newmenu/temp.csv. Must have at least 2 rows!');
      }

      const tempHeaders = templateRows[0];
      const tempInstructions = templateRows[1];
      const uploadedCols = previewTable.columns;

      const columnMapping: Record<string, string | null> = {};
      const mappingRows: Record<string, unknown>[] = [];
      for (const tCol of tempHeaders) {
        const matched = findBestMatchingColumn(tCol, uploadedCols);
        columnMapping[tCol] = matched;
        mappingRows.push({
          'Template Column (temp.csv)': tCol,
          'Matched Uploaded Column': matched || '(Left Blank for Data Rows)',
        });
      }

      // Skip Row 2 of uploaded CSV (index 0 of previewTable.rows)
      const dataRows = previewTable.rows.length > 1 ? previewTable.rows.slice(1) : [];

      let itemNameCol: string | null = null;
      for (const tc of tempHeaders) {
        if (normalizeKey(tc) === 'itemname') {
          itemNameCol = columnMapping[tc];
          break;
        }
      }
      if (!itemNameCol) {
        for (const uc of uploadedCols) {
          if (['itemname', 'name', 'dishname'].includes(normalizeKey(uc))) {
            itemNameCol = uc;
            break;
          }
        }
      }

      let photo1Col: string | null = null;
      for (const tc of tempHeaders) {
        if (normalizeKey(tc) === 'photo1') {
          photo1Col = columnMapping[tc];
          break;
        }
      }
      if (!photo1Col) {
        for (const uc of uploadedCols) {
          if (['photo1', 'image1', 'url', 'imageurl'].includes(normalizeKey(uc))) {
            photo1Col = uc;
            break;
          }
        }
      }

      const zip = new JSZip();
      const outputRows: string[][] = [tempHeaders, tempInstructions];
      let downloadedCount = 0;
      const totalItems = dataRows.length;

      for (let i = 0; i < totalItems; i++) {
        const idx = i + 1;
        const row = dataRows[i];
        setStatusText(`Processing item ${idx} of ${totalItems} (Downloading images to newmenu/images/)...`);
        setProgress(idx / Math.max(totalItems, 1));

        const rawItem = itemNameCol ? row[itemNameCol] : null;
        const itemNameVal =
          rawItem !== null && rawItem !== undefined && String(rawItem).trim()
            ? String(rawItem).trim()
            : `item_${idx}`;

        const rawPhoto = photo1Col ? row[photo1Col] : null;
        const photo1Val =
          rawPhoto !== null && rawPhoto !== undefined ? String(rawPhoto).trim() : '';

        let finalPhoto1Text = '';
        if (photo1Val && !['nan', 'none', ''].includes(photo1Val.toLowerCase())) {
          if (/^https?:\/\//i.test(photo1Val)) {
            const cleanItemName = sanitizeFilename(itemNameVal);
            const imageFilename = `${cleanItemName}.png`;
            try {
              const imgRes = await fetch('/api/fetch-image', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: photo1Val }),
              });
              if (imgRes.ok) {
                const rawBytes = new Uint8Array(await imgRes.arrayBuffer());
                const pngBytes = await convertBytesToPng(rawBytes, imageFilename);
                zip.file(`images/${imageFilename}`, pngBytes);
                finalPhoto1Text = imageFilename;
                downloadedCount++;
              }
            } catch {
              finalPhoto1Text = '';
            }
          } else {
            finalPhoto1Text = photo1Val;
          }
        }

        const newRow: string[] = [];
        for (const tCol of tempHeaders) {
          if (normalizeKey(tCol) === 'photo1') {
            newRow.push(finalPhoto1Text);
          } else {
            const mCol = columnMapping[tCol];
            const val = mCol ? row[mCol] : '';
            newRow.push(val !== null && val !== undefined ? String(val).trim() : '');
          }
        }
        outputRows.push(newRow);
      }

      // Add temp.csv (UTF-8 with BOM) and readme.txt at ZIP root
      const finalCsv = toCsvFromRawRows(outputRows, true);
      zip.file('temp.csv', finalCsv);
      try {
        const readmeRes = await fetch('/newmenu/readme.txt');
        if (readmeRes.ok) {
          zip.file('readme.txt', await readmeRes.text());
        }
      } catch {
        // Optional readme
      }

      const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const outputPreviewRows = outputRows.slice(1).map((r) => {
        const obj: Record<string, unknown> = {};
        tempHeaders.forEach((h, cIdx) => {
          obj[h] = r[cIdx] ?? '';
        });
        return obj;
      });

      setResult({
        zipBlob,
        mappingRows,
        outputHeaders: tempHeaders,
        outputPreviewRows,
        downloadedCount,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProcessing(false);
      setStatusText('');
    }
  };

  return (
    <div>
      <h1 className="page-title">Add New Menu</h1>
      <p className="page-subtitle">
        Upload your existing menu CSV file to download image URLs as <code>.png</code> files into <code>newmenu/images/</code> and generate a complete <strong>newmenu</strong> ZIP package.
      </p>
      <hr className="divider" />

      <div className="grid-main-side">
        <div>
          <FileDropzone
            label="Upload Existing Menu CSV File"
            hint="Upload your existing menu CSV file to process images and create newmenu ZIP package"
            accept=".csv"
            files={file ? [file] : []}
            onFilesSelected={handleUpload}
            testId="add-new-menu-upload"
          />

          {error && <AlertBox variant="error">{error}</AlertBox>}

          {previewTable && file && (
            <>
              <AlertBox variant="success">
                Existing menu file uploaded: <strong>{file.name}</strong>
              </AlertBox>

              <div className="grid-3">
                <MetricCard label="Total Items (Rows)" value={Math.max(0, previewTable.rows.length - 1)} />
                <MetricCard label="Total Columns" value={previewTable.columns.length} />
                <MetricCard label="File Size" value={`${(file.size / 1024).toFixed(1)} KB`} />
              </div>

              <hr className="divider" />
              <h2 className="section-title">Uploaded Existing Menu Preview</h2>
              <DataTableView columns={previewTable.columns} rows={previewTable.rows} title="Existing Menu CSV" />

              <hr className="divider" />
              <button
                type="button"
                className="btn btn-primary btn-full"
                disabled={processing}
                onClick={handleCreateMenu}
              >
                {processing ? 'Creating New Menu...' : 'Create New Menu'}
              </button>

              {processing && <ProgressBar value={progress} label={statusText} />}
            </>
          )}

          {result && (
            <>
              <AlertBox variant="success">
                New Menu created successfully! Downloaded <strong>{result.downloadedCount}</strong> image(s) to <code>newmenu/images/</code>.
              </AlertBox>

              <hr className="divider" />
              <h2 className="section-title">Column Mapping Summary</h2>
              <DataTableView
                columns={['Template Column (temp.csv)', 'Matched Uploaded Column']}
                rows={result.mappingRows}
                title="Column Mapping"
              />

              <hr className="divider" />
              <h2 className="section-title">Image Download Status</h2>
              <AlertBox variant="success">
                Downloaded <strong>{result.downloadedCount}</strong> <code>.png</code> image file(s) into <code>images/</code>!
              </AlertBox>

              <hr className="divider" />
              <h2 className="section-title">Generated Menu Preview (<code>temp.csv</code> structure)</h2>
              <AlertBox variant="info">
                Rows 1 and 2 of <code>temp.csv</code> are strictly preserved. Photo 1 column now contains <code>[Itemname].png</code> filename text.
              </AlertBox>
              <DataTableView
                columns={result.outputHeaders}
                rows={result.outputPreviewRows}
                title="Generated temp.csv"
              />

              <hr className="divider" />
              <h2 className="section-title">Download Complete New Menu Package</h2>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => downloadBlob(result.zipBlob, 'new_menu_package.zip')}
              >
                <Download size={16} /> Download New Menu Package (.zip)
              </button>
            </>
          )}
        </div>

        <div>
          <h2 className="section-title" style={{ marginTop: 0 }}>Instructions &amp; Rules</h2>
          <AlertBox variant="info">
            <strong>Rules &amp; Package Downloads:</strong>
            <ol>
              <li><strong>Pre-Clean Slate</strong>: Clicking &apos;Create New Menu&apos; automatically creates a fresh clean slate with Rows 1 &amp; 2 preserved.</li>
              <li><strong>Template Structure</strong>: Uses <code>newmenu/temp.csv</code> as target structure.</li>
              <li><strong>Preserve Rows 1 &amp; 2</strong>: Row 1 (Headers) and Row 2 (Instructions) of <code>temp.csv</code> are strictly untouched.</li>
              <li><strong>Image Download</strong>: Downloads image URLs from Photo 1 column, converts to <code>.png</code>, and saves to <code>images/[Itemname].png</code>.</li>
              <li><strong>ZIP Package Download</strong>: Downloads the fresh <code>newmenu</code> contents directly at root level.</li>
            </ol>
          </AlertBox>
        </div>
      </div>
    </div>
  );
}
