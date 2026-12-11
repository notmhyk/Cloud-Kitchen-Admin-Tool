import React, { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { Check, Copy, Download } from 'lucide-react';
import {
  AlertBox,
  DataTableView,
  Expander,
  FileDropzone,
  MetricCard,
  Tabs,
} from '../components/UiPrimitives';
import { downloadBlob, downloadText, downloadUint8Array, toCsvString } from '../lib/csvUtils';
import {
  cleanTextSpacing,
  computeNewFilename,
  escapeRegExp,
  extractBaseFilename,
  parseDishFilename,
  SUPPORTED_IMAGE_AND_ZIP_EXTENSIONS,
  SUPPORTED_IMAGE_EXTENSIONS,
  toTitleCase,
  VariantChoice,
} from '../lib/renamerEngine';

interface ExtractedFileItem {
  origFilename: string;
  exactStem: string;
  ext: string;
  sizeBytes: number;
  bytes: Uint8Array;
  previewUrl: string;
}

interface RenamerItem {
  id: string;
  origFilename: string;
  origBaseName: string;
  baseName: string;
  detectedVariant: 'Solo' | 'Sharing' | null;
  choice: VariantChoice;
  customSuffix: string;
  manualOverride: string;
  ext: string;
  bytes: Uint8Array;
  previewUrl: string;
}

async function unpackUploadedFiles(files: File[]): Promise<{
  items: Array<{ name: string; bytes: Uint8Array }>;
  errors: string[];
}> {
  const out: Array<{ name: string; bytes: Uint8Array }> = [];
  const errors: string[] = [];
  const allowedSet = new Set([...SUPPORTED_IMAGE_EXTENSIONS, 'jpg', 'jpeg', 'png', 'webp', 'jfif']);

  for (const f of files) {
    const rawBytes = new Uint8Array(await f.arrayBuffer());
    if (f.name.toLowerCase().endsWith('.zip')) {
      try {
        const zip = await JSZip.loadAsync(rawBytes);
        for (const [entryPath, entry] of Object.entries(zip.files)) {
          if (entry.dir) continue;
          const parts = entryPath.split('/');
          const baseFn = parts[parts.length - 1];
          if (!baseFn || baseFn.startsWith('.') || entryPath.includes('__MACOSX')) continue;
          const [, ext] = extractBaseFilename(baseFn);
          const extLower = ext.toLowerCase().replace(/^\./, '');
          if (allowedSet.has(extLower)) {
            const imgB = await entry.async('uint8array');
            out.push({ name: baseFn, bytes: imgB });
          }
        }
      } catch (e) {
        errors.push(`Error reading ZIP file '${f.name}': ${e instanceof Error ? e.message : String(e)}`);
      }
    } else {
      out.push({ name: f.name, bytes: rawBytes });
    }
  }
  return { items: out, errors };
}

function makePreviewUrl(bytes: Uint8Array): string {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return URL.createObjectURL(new Blob([copy.buffer]));
}

function FilenameExtractorTab() {
  const [uploadedFiles, setUploadedFiles] = useState<File[]>([]);
  const [extractedItems, setExtractedItems] = useState<ExtractedFileItem[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [sortOrder, setSortOrder] = useState<'Original Upload Order' | 'Alphabetical (A → Z)' | 'Alphabetical (Z → A)'>('Original Upload Order');
  const [caseTransform, setCaseTransform] = useState<'Exact Original Case' | 'Title Case' | 'UPPERCASE' | 'lowercase'>('Exact Original Case');
  const [deduplicate, setDeduplicate] = useState(false);
  const [stripVariants, setStripVariants] = useState(false);
  const [copied, setCopied] = useState(false);
  const [previewTab, setPreviewTab] = useState('Interactive Data Table');

  useEffect(() => {
    return () => {
      extractedItems.forEach((i) => URL.revokeObjectURL(i.previewUrl));
    };
  }, [extractedItems]);

  const handleUpload = async (files: File[]) => {
    extractedItems.forEach((i) => URL.revokeObjectURL(i.previewUrl));
    setUploadedFiles(files);
    const { items, errors: errs } = await unpackUploadedFiles(files);
    setErrors(errs);
    setExtractedItems(
      items.map((it) => {
        const [exactStem, ext] = extractBaseFilename(it.name);
        return {
          origFilename: it.name,
          exactStem,
          ext,
          sizeBytes: it.bytes.byteLength,
          bytes: it.bytes,
          previewUrl: makePreviewUrl(it.bytes),
        };
      })
    );
  };

  const processedRecords = useMemo(() => {
    const recs = extractedItems.map((item, idx) => {
      let name = item.exactStem;
      if (stripVariants) {
        name = parseDishFilename(item.origFilename).baseName;
      }
      if (caseTransform === 'Title Case') name = toTitleCase(name);
      else if (caseTransform === 'UPPERCASE') name = name.toUpperCase();
      else if (caseTransform === 'lowercase') name = name.toLowerCase();

      return {
        index: idx + 1,
        extractedName: name,
        origFilename: item.origFilename,
        extension: item.ext,
        sizeKb: `${(item.sizeBytes / 1024).toFixed(1)} KB`,
        previewUrl: item.previewUrl,
      };
    });

    if (sortOrder === 'Alphabetical (A → Z)') {
      recs.sort((a, b) => a.extractedName.toLowerCase().localeCompare(b.extractedName.toLowerCase()));
    } else if (sortOrder === 'Alphabetical (Z → A)') {
      recs.sort((a, b) => b.extractedName.toLowerCase().localeCompare(a.extractedName.toLowerCase()));
    }
    return recs;
  }, [extractedItems, stripVariants, caseTransform, sortOrder]);

  const finalNamesList = useMemo(() => {
    const all = processedRecords.map((r) => r.extractedName);
    if (!deduplicate) return all;
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const n of all) {
      if (!seen.has(n)) {
        seen.add(n);
        unique.push(n);
      }
    }
    return unique;
  }, [processedRecords, deduplicate]);

  const namesMultilineText = finalNamesList.join('\n');
  const uniqueCount = new Set(processedRecords.map((r) => r.extractedName)).size;
  const extensionsFound = Array.from(new Set(extractedItems.map((i) => i.ext.toLowerCase()))).sort();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(namesMultilineText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback
    }
  };

  const handleExportExcel = async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Extracted Names');
    if (deduplicate) {
      ws.addRow(['Extracted File Name']);
      finalNamesList.forEach((n) => ws.addRow([n]));
    } else {
      ws.addRow(['#', 'Extracted File Name', 'Original Filename', 'Format', 'File Size']);
      processedRecords.forEach((r) =>
        ws.addRow([r.index, r.extractedName, r.origFilename, r.extension, r.sizeKb])
      );
    }
    const buf = await wb.xlsx.writeBuffer();
    downloadUint8Array(
      new Uint8Array(buf),
      'Extracted_File_Names.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
  };

  const handleExportCsv = () => {
    if (deduplicate) {
      const csv = toCsvString(
        ['Extracted File Name'],
        finalNamesList.map((n) => ({ 'Extracted File Name': n }))
      );
      downloadText(csv, 'Extracted_File_Names.csv', 'text/csv;charset=utf-8');
    } else {
      const csv = toCsvString(
        ['#', 'Extracted File Name', 'Original Filename', 'Format', 'File Size'],
        processedRecords.map((r) => ({
          '#': r.index,
          'Extracted File Name': r.extractedName,
          'Original Filename': r.origFilename,
          Format: r.extension,
          'File Size': r.sizeKb,
        }))
      );
      downloadText(csv, 'Extracted_File_Names.csv', 'text/csv;charset=utf-8');
    }
  };

  const acceptStr = SUPPORTED_IMAGE_AND_ZIP_EXTENSIONS.map((e) => `.${e}`).join(',');

  return (
    <div>
      <p className="page-subtitle">
        Upload your dish images or a ZIP archive to automatically extract the <strong>exact file names</strong> (with format extensions like <code>.png</code>, <code>.jpg</code>, <code>.webp</code>, <code>.jfif</code> removed).
      </p>

      <FileDropzone
        label="Upload Images or a ZIP Folder of Images to Extract File Names"
        hint="Upload multiple images (PNG, JPG, JFIF, WEBP, HEIC, etc.) or a ZIP file."
        accept={acceptStr}
        multiple
        files={uploadedFiles}
        onFilesSelected={handleUpload}
        testId="extractor-upload"
      />

      {errors.map((e, i) => (
        <AlertBox key={i} variant="error">{e}</AlertBox>
      ))}

      {extractedItems.length === 0 ? (
        <AlertBox variant="info">Upload your image files or a ZIP archive above to extract exact file names.</AlertBox>
      ) : (
        <>
          <hr className="divider" />
          <h2 className="section-title">Extraction &amp; Formatting Options</h2>

          <div className="grid-4">
            <div className="field">
              <label htmlFor="ext-sort">Sort Names:</label>
              <select
                id="ext-sort"
                className="select"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as typeof sortOrder)}
              >
                <option value="Original Upload Order">Original Upload Order</option>
                <option value="Alphabetical (A → Z)">Alphabetical (A → Z)</option>
                <option value="Alphabetical (Z → A)">Alphabetical (Z → A)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="ext-case">Text Case:</label>
              <select
                id="ext-case"
                className="select"
                value={caseTransform}
                onChange={(e) => setCaseTransform(e.target.value as typeof caseTransform)}
              >
                <option value="Exact Original Case">Exact Original Case</option>
                <option value="Title Case">Title Case</option>
                <option value="UPPERCASE">UPPERCASE</option>
                <option value="lowercase">lowercase</option>
              </select>
            </div>
            <div style={{ paddingTop: 22 }}>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={deduplicate}
                  onChange={(e) => setDeduplicate(e.target.checked)}
                />
                <span>Unique Names Only (De-duplicate)</span>
              </label>
            </div>
            <div style={{ paddingTop: 22 }}>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={stripVariants}
                  onChange={(e) => setStripVariants(e.target.checked)}
                />
                <span>Strip Variant Suffixes</span>
              </label>
            </div>
          </div>

          <div className="grid-4" style={{ marginTop: 12 }}>
            <MetricCard label="Total Images Uploaded" value={extractedItems.length} />
            <MetricCard label="Extracted Names" value={finalNamesList.length} />
            <MetricCard label="Unique Names" value={uniqueCount} />
            <MetricCard label="File Formats Found" value={extensionsFound.length > 0 ? extensionsFound.join(', ') : 'None'} />
          </div>

          <hr className="divider" />
          <h2 className="section-title">1-Click Copy Extracted Names</h2>
          <div className="code-box">
            <button type="button" className="btn code-copy-btn" onClick={handleCopy}>
              {copied ? <><Check size={13} /> Copied!</> : <><Copy size={13} /> Copy</>}
            </button>
            {namesMultilineText}
          </div>

          <Expander title="View / Edit Extracted Names in Text Area">
            <textarea
              className="textarea"
              rows={8}
              value={namesMultilineText}
              readOnly
            />
          </Expander>

          <hr className="divider" />
          <h2 className="section-title">Download Extracted Names</h2>
          <div className="grid-4">
            <button
              type="button"
              className="btn btn-primary btn-full"
              onClick={() => downloadText(namesMultilineText, 'Extracted_File_Names.txt', 'text/plain;charset=utf-8')}
            >
              <Download size={14} /> Download as TXT (.txt)
            </button>
            <button type="button" className="btn btn-full" onClick={handleExportCsv}>
              <Download size={14} /> Download as CSV (.csv)
            </button>
            <button type="button" className="btn btn-full" onClick={handleExportExcel}>
              <Download size={14} /> Download as Excel (.xlsx)
            </button>
            <button
              type="button"
              className="btn btn-full"
              onClick={() =>
                downloadText(JSON.stringify(finalNamesList, null, 2), 'Extracted_File_Names.json', 'application/json')
              }
            >
              <Download size={14} /> Download as JSON (.json)
            </button>
          </div>

          <hr className="divider" />
          <h2 className="section-title">Extracted Names Table &amp; Image Previews</h2>
          <Tabs
            tabs={['Interactive Data Table', 'Visual Image Gallery']}
            active={previewTab}
            onChange={setPreviewTab}
          />

          {previewTab === 'Interactive Data Table' ? (
            <DataTableView
              columns={['#', 'Extracted Name (No Ext)', 'Original Filename', 'Format', 'File Size']}
              rows={processedRecords.map((r, idx) => ({
                '#': idx + 1,
                'Extracted Name (No Ext)': r.extractedName,
                'Original Filename': r.origFilename,
                Format: r.extension,
                'File Size': r.sizeKb,
              }))}
              title="Extracted Names"
            />
          ) : (
            <div className="grid-3">
              {processedRecords.map((rec, idx) => (
                <div className="card" key={`${rec.origFilename}-${idx}`}>
                  <img src={rec.previewUrl} alt={rec.origFilename} className="preview-thumb" style={{ marginBottom: 10 }} />
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>Extracted:</div>
                  <AlertBox variant="success"><code>{rec.extractedName}</code></AlertBox>
                  <div style={{ fontSize: 12, color: '#9ca3af' }}>
                    Original: <code>{rec.origFilename}</code> ({rec.sizeKb})
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function BatchRenamerTab() {
  const [uploadedFiles, setUploadedFiles] = useState<File[]>([]);
  const [items, setItems] = useState<RenamerItem[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [textTab, setTextTab] = useState('Remove Word / Text from All Names');
  const [viewMode, setViewMode] = useState<'Detailed List' | 'Compact Cards'>('Detailed List');

  // Remove word controls
  const [textToRemove, setTextToRemove] = useState('');
  const [remCaseInsensitive, setRemCaseInsensitive] = useState(true);
  const [remWholeWord, setRemWholeWord] = useState(false);
  const [remCleanSpaces, setRemCleanSpaces] = useState(true);

  // Find & Replace controls
  const [findText, setFindText] = useState('');
  const [repText, setRepText] = useState('');
  const [repCaseInsensitive, setRepCaseInsensitive] = useState(true);
  const [repCleanSpaces, setRepCleanSpaces] = useState(true);

  const [feedback, setFeedback] = useState<{ variant: 'success' | 'warning' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    return () => {
      items.forEach((i) => URL.revokeObjectURL(i.previewUrl));
    };
  }, [items]);

  const handleUpload = async (files: File[]) => {
    items.forEach((i) => URL.revokeObjectURL(i.previewUrl));
    setUploadedFiles(files);
    setFeedback(null);
    const { items: rawItems, errors: errs } = await unpackUploadedFiles(files);
    setErrors(errs);
    setItems(
      rawItems.map((it, idx) => {
        const parsed = parseDishFilename(it.name);
        return {
          id: `${it.name}-${idx}`,
          origFilename: it.name,
          origBaseName: parsed.baseName,
          baseName: parsed.baseName,
          detectedVariant: parsed.detectedVariant,
          choice: parsed.detectedVariant ? parsed.detectedVariant : 'Keep Original',
          customSuffix: '',
          manualOverride: '',
          ext: parsed.ext,
          bytes: it.bytes,
          previewUrl: makePreviewUrl(it.bytes),
        };
      })
    );
  };

  const updateItem = (idx: number, patch: Partial<RenamerItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const applyAllChoice = (choice: VariantChoice) => {
    setItems((prev) => prev.map((it) => ({ ...it, choice, manualOverride: '' })));
  };

  const applySwap = () => {
    setItems((prev) =>
      prev.map((it) => {
        let next = it.choice;
        if (it.choice === 'Sharing') next = 'Solo';
        else if (it.choice === 'Solo') next = 'Sharing';
        else if (it.detectedVariant === 'Sharing') next = 'Solo';
        else if (it.detectedVariant === 'Solo') next = 'Sharing';
        return { ...it, choice: next, manualOverride: '' };
      })
    );
  };

  const applyReset = () => {
    setItems((prev) =>
      prev.map((it) => ({
        ...it,
        baseName: it.origBaseName,
        choice: it.detectedVariant ? it.detectedVariant : 'Keep Original',
        manualOverride: '',
        customSuffix: '',
      }))
    );
  };

  const handleBulkRemove = () => {
    if (!textToRemove.trim()) {
      setFeedback({ variant: 'error', msg: 'Please enter the text you want to remove.' });
      return;
    }
    let targetStr = textToRemove.trim();
    for (const extTest of ['.png', '.jpg', '.jpeg', '.webp', '.jfif', '.gif', '.bmp']) {
      if (targetStr.toLowerCase().endsWith(extTest)) {
        targetStr = targetStr.slice(0, -extTest.length).trim();
      }
    }
    const flags = remCaseInsensitive ? 'gi' : 'g';
    const pattern = new RegExp(
      remWholeWord ? `\\b${escapeRegExp(targetStr)}\\b` : escapeRegExp(targetStr),
      flags
    );
    let modifiedCount = 0;
    setItems((prev) =>
      prev.map((it) => {
        let newBase = it.baseName.replace(pattern, '');
        if (remCleanSpaces) newBase = cleanTextSpacing(newBase);
        if (newBase !== it.baseName) modifiedCount++;
        let newManual = it.manualOverride;
        if (newManual) {
          newManual = newManual.replace(pattern, '');
          if (remCleanSpaces) newManual = cleanTextSpacing(newManual);
        }
        return { ...it, baseName: newBase, manualOverride: newManual };
      })
    );
    setFeedback(
      modifiedCount > 0
        ? { variant: 'success', msg: `Successfully removed '${targetStr}' from ${modifiedCount} image name(s)!` }
        : { variant: 'warning', msg: `No image names contained '${targetStr}'.` }
    );
  };

  const handleBulkReplace = () => {
    if (!findText) {
      setFeedback({ variant: 'error', msg: 'Please enter the text to find.' });
      return;
    }
    const flags = repCaseInsensitive ? 'gi' : 'g';
    const pattern = new RegExp(escapeRegExp(findText), flags);
    let count = 0;
    setItems((prev) =>
      prev.map((it) => {
        let newBase = it.baseName.replace(pattern, repText);
        if (repCleanSpaces) newBase = cleanTextSpacing(newBase);
        if (newBase !== it.baseName) count++;
        let newManual = it.manualOverride;
        if (newManual) {
          newManual = newManual.replace(pattern, repText);
          if (repCleanSpaces) newManual = cleanTextSpacing(newManual);
        }
        return { ...it, baseName: newBase, manualOverride: newManual };
      })
    );
    setFeedback({
      variant: 'success',
      msg: `Replaced '${findText}' with '${repText}' across ${count} item(s)!`,
    });
  };

  const renameList = useMemo(
    () =>
      items.map((item, idx) => {
        const newFilename = computeNewFilename(
          item.baseName,
          item.choice,
          item.customSuffix,
          item.manualOverride,
          item.detectedVariant,
          item.ext
        );
        return {
          index: idx,
          origFilename: item.origFilename,
          newFilename,
          isChanged: newFilename !== item.origFilename,
          bytes: item.bytes,
          ext: item.ext,
        };
      }),
    [items]
  );

  const renamedCount = renameList.filter((r) => r.isChanged).length;

  const handleDownloadZip = async () => {
    const zip = new JSZip();
    for (const info of renameList) {
      zip.file(info.newFilename, info.bytes);
    }
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    downloadBlob(blob, 'Renamed_Images_Package.zip');
  };

  const mappingRows = useMemo(
    () =>
      renameList.map((info) => ({
        'Original Filename': info.origFilename,
        'New Filename': info.newFilename,
        Status: info.isChanged ? 'Renamed' : 'Kept Same',
        'File Size (KB)': `${(info.bytes.byteLength / 1024).toFixed(1)} KB`,
      })),
    [renameList]
  );

  const acceptStr = SUPPORTED_IMAGE_AND_ZIP_EXTENSIONS.map((e) => `.${e}`).join(',');
  const choiceOptions: VariantChoice[] = ['Solo', 'Sharing', 'No Suffix', 'Custom', 'Keep Original'];

  return (
    <div>
      <p className="page-subtitle">
        Easily batch rename dish images, switch suffixes (e.g. <strong><code>- Sharing</code></strong> ↔ <strong><code>- Solo</code></strong>), or <strong>remove common words</strong> (like <em>&quot;tray&quot;</em>, <em>&quot;platter&quot;</em>, etc.) across all image names at once.
      </p>

      <FileDropzone
        label="Upload Images or a ZIP Folder of Images to Rename"
        hint="Upload multiple images (JFIF, PNG, JPG, WEBP, HEIC, etc.) or a ZIP file containing images."
        accept={acceptStr}
        multiple
        files={uploadedFiles}
        onFilesSelected={handleUpload}
        testId="renamer-upload"
      />

      {errors.map((e, i) => (
        <AlertBox key={i} variant="error">{e}</AlertBox>
      ))}

      {items.length === 0 ? (
        <AlertBox variant="info">Upload your image files or a ZIP archive above to begin reviewing and renaming.</AlertBox>
      ) : (
        <>
          <hr className="divider" />
          <h2 className="section-title">Bulk Quick Suffix Actions</h2>
          <div className="grid-5">
            <button type="button" className="btn btn-full" onClick={() => applyAllChoice('Solo')}>
              Set All to - Solo
            </button>
            <button type="button" className="btn btn-full" onClick={() => applyAllChoice('Sharing')}>
              Set All to - Sharing
            </button>
            <button type="button" className="btn btn-full" onClick={applySwap}>
              Swap Sharing ↔ Solo
            </button>
            <button type="button" className="btn btn-full" onClick={() => applyAllChoice('No Suffix')}>
              Remove All Suffixes
            </button>
            <button type="button" className="btn btn-full" onClick={applyReset}>
              Reset to Original
            </button>
          </div>

          <h3 className="section-title">Bulk Text Removal &amp; Find / Replace</h3>
          <Tabs
            tabs={['Remove Word / Text from All Names', 'Find & Replace Text']}
            active={textTab}
            onChange={setTextTab}
          />

          {textTab === 'Remove Word / Text from All Names' ? (
            <div className="card">
              <div className="grid-3">
                <div className="field">
                  <label htmlFor="bulk-rem-input">Text to remove from all image names:</label>
                  <input
                    id="bulk-rem-input"
                    className="input"
                    placeholder="e.g. tray"
                    value={textToRemove}
                    onChange={(e) => setTextToRemove(e.target.value)}
                  />
                </div>
                <div>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={remCaseInsensitive}
                      onChange={(e) => setRemCaseInsensitive(e.target.checked)}
                    />
                    <span>Case-insensitive (removes tray, Tray, TRAY)</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={remWholeWord}
                      onChange={(e) => setRemWholeWord(e.target.checked)}
                    />
                    <span>Match whole word only</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={remCleanSpaces}
                      onChange={(e) => setRemCleanSpaces(e.target.checked)}
                    />
                    <span>Clean extra spaces &amp; hyphens</span>
                  </label>
                </div>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <button type="button" className="btn btn-primary btn-full" onClick={handleBulkRemove}>
                    Remove from All
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="card">
              <div className="grid-4">
                <div className="field">
                  <label htmlFor="bulk-find-input">Find text:</label>
                  <input
                    id="bulk-find-input"
                    className="input"
                    placeholder="e.g. - Sharing"
                    value={findText}
                    onChange={(e) => setFindText(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="bulk-rep-input">Replace with:</label>
                  <input
                    id="bulk-rep-input"
                    className="input"
                    placeholder="e.g. - Solo"
                    value={repText}
                    onChange={(e) => setRepText(e.target.value)}
                  />
                </div>
                <div>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={repCaseInsensitive}
                      onChange={(e) => setRepCaseInsensitive(e.target.checked)}
                    />
                    <span>Case-insensitive</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={repCleanSpaces}
                      onChange={(e) => setRepCleanSpaces(e.target.checked)}
                    />
                    <span>Auto-clean spaces</span>
                  </label>
                </div>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <button type="button" className="btn btn-primary btn-full" onClick={handleBulkReplace}>
                    Apply Replace
                  </button>
                </div>
              </div>
            </div>
          )}

          {feedback && <AlertBox variant={feedback.variant}>{feedback.msg}</AlertBox>}

          <hr className="divider" />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <h2 className="section-title" style={{ margin: 0 }}>
              Review &amp; Rename Images ({items.length} Items)
            </h2>
            <div className="radio-group">
              <span style={{ fontSize: 13, color: '#9ca3af' }}>View Layout:</span>
              {(['Detailed List', 'Compact Cards'] as const).map((m) => (
                <label className="radio-option" key={m}>
                  <input
                    type="radio"
                    name="renamer_view"
                    checked={viewMode === m}
                    onChange={() => setViewMode(m)}
                  />
                  <span>{m}</span>
                </label>
              ))}
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            {viewMode === 'Detailed List' ? (
              items.map((item, idx) => {
                const info = renameList[idx];
                return (
                  <div className="card" key={item.id} style={{ marginBottom: 12 }}>
                    <div className="grid-3" style={{ alignItems: 'center' }}>
                      <div>
                        <img src={item.previewUrl} alt={item.origFilename} className="preview-thumb" />
                      </div>
                      <div>
                        <div style={{ marginBottom: 4 }}>
                          <strong>Original:</strong> <code>{item.origFilename}</code>
                        </div>
                        <div style={{ fontSize: 13, color: '#9ca3af', marginBottom: 10 }}>
                          Base Dish: <strong>{item.baseName}</strong>
                        </div>
                        <div className="radio-group" style={{ marginBottom: 8 }}>
                          {choiceOptions.map((opt) => (
                            <label className="radio-option" key={opt}>
                              <input
                                type="radio"
                                name={`choice_${idx}`}
                                checked={item.choice === opt}
                                onChange={() => updateItem(idx, { choice: opt })}
                              />
                              <span>{opt}</span>
                            </label>
                          ))}
                        </div>
                        {item.choice === 'Custom' && (
                          <div className="field">
                            <label>Custom Suffix:</label>
                            <input
                              className="input"
                              placeholder="e.g. - Large, - Platter"
                              value={item.customSuffix}
                              onChange={(e) => updateItem(idx, { customSuffix: e.target.value })}
                            />
                          </div>
                        )}
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>
                          {info.isChanged ? 'New Name:' : 'Name:'}
                        </div>
                        <AlertBox variant={info.isChanged ? 'success' : 'info'}>
                          <strong>{info.newFilename}</strong> {!info.isChanged && '(Unchanged)'}
                        </AlertBox>
                        <Expander title="Manual Name Override">
                          <div className="field">
                            <label>Exact Filename:</label>
                            <input
                              className="input"
                              value={item.manualOverride || info.newFilename}
                              onChange={(e) => updateItem(idx, { manualOverride: e.target.value })}
                            />
                          </div>
                        </Expander>
                        <button
                          type="button"
                          className="btn btn-full"
                          onClick={() => downloadUint8Array(item.bytes, info.newFilename, 'application/octet-stream')}
                        >
                          <Download size={14} /> Download {info.newFilename}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="grid-2">
                {items.map((item, idx) => {
                  const info = renameList[idx];
                  return (
                    <div className="card" key={item.id}>
                      <img src={item.previewUrl} alt={item.origFilename} className="preview-thumb" style={{ marginBottom: 10 }} />
                      <div style={{ marginBottom: 8 }}>
                        <strong>Original:</strong> <code>{item.origFilename}</code>
                      </div>
                      <div className="field">
                        <label>Variant (#{idx + 1}):</label>
                        <select
                          className="select"
                          value={item.choice}
                          onChange={(e) => updateItem(idx, { choice: e.target.value as VariantChoice })}
                        >
                          {choiceOptions.map((opt) => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                      </div>
                      {item.choice === 'Custom' && (
                        <div className="field">
                          <label>Custom Suffix:</label>
                          <input
                            className="input"
                            placeholder="e.g. - Large"
                            value={item.customSuffix}
                            onChange={(e) => updateItem(idx, { customSuffix: e.target.value })}
                          />
                        </div>
                      )}
                      <AlertBox variant={info.isChanged ? 'success' : 'info'}>
                        -&gt; <code>{info.newFilename}</code>
                      </AlertBox>
                      <button
                        type="button"
                        className="btn btn-full"
                        onClick={() => downloadUint8Array(item.bytes, info.newFilename, 'application/octet-stream')}
                      >
                        <Download size={14} /> Download
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <hr className="divider" />
          <h2 className="section-title">Export Renamed Image Package</h2>
          <div className="grid-3">
            <MetricCard label="Total Images" value={items.length} />
            <MetricCard label="Files Renamed / Modified" value={renamedCount} />
            <MetricCard label="Unchanged Files" value={items.length - renamedCount} />
          </div>

          <div className="grid-2" style={{ marginTop: 14 }}>
            <button type="button" className="btn btn-primary btn-full" onClick={handleDownloadZip}>
              <Download size={16} /> Download All {items.length} Renamed Images as ZIP
            </button>
            <button
              type="button"
              className="btn btn-full"
              onClick={() => {
                const csv = toCsvString(
                  ['Original Filename', 'New Filename', 'Status', 'File Size (KB)'],
                  mappingRows
                );
                downloadText(csv, 'Rename_Mapping_Summary.csv', 'text/csv;charset=utf-8');
              }}
            >
              <Download size={16} /> Download Rename Mapping (CSV)
            </button>
          </div>

          <Expander title="View Complete Rename Mapping Table">
            <DataTableView
              columns={['Original Filename', 'New Filename', 'Status', 'File Size (KB)']}
              rows={mappingRows}
              title="Rename Mapping"
            />
          </Expander>
        </>
      )}
    </div>
  );
}

export function ImageRenamerPage() {
  const [activeTab, setActiveTab] = useState('Filename Extractor (Exact Names)');

  return (
    <div>
      <h1 className="page-title">Image Filename Extractor &amp; Renamer</h1>
      <Tabs
        tabs={['Filename Extractor (Exact Names)', 'Batch Variant & Suffix Renamer']}
        active={activeTab}
        onChange={setActiveTab}
      />
      {activeTab === 'Filename Extractor (Exact Names)' ? <FilenameExtractorTab /> : <BatchRenamerTab />}
    </div>
  );
}
