import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { AlertBox, DataTableView, FileDropzone, MetricCard } from '../components/UiPrimitives';
import { BranchMappings, vlookupGrabBranch } from '../lib/mapping';
import { downloadText, ParsedTable, parseSpreadsheetFile, toCsvString } from '../lib/csvUtils';
import { detectStoreColumn, findNetSalesColumn, parseCurrencySum } from '../lib/viewCsvEngine';

export function ViewCsvDataPage({ mappings }: { mappings: BranchMappings }) {
  const [file, setFile] = useState<File | null>(null);
  const [table, setTable] = useState<ParsedTable | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [storeCol, setStoreCol] = useState<string>('');
  const [netSalesCol, setNetSalesCol] = useState<string>('');
  const [selectedBranch, setSelectedBranch] = useState<string>('All');

  const handleUpload = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setError(null);
    try {
      const parsed = await parseSpreadsheetFile(f);
      setFile(f);
      setTable(parsed);
      const dStore = detectStoreColumn(parsed.columns) || parsed.columns[0] || '';
      const dNet = findNetSalesColumn(parsed.columns) || parsed.columns[0] || '';
      setStoreCol(dStore);
      setNetSalesCol(dNet);
      setSelectedBranch('All');
    } catch (e) {
      setError(`Error reading file: ${e instanceof Error ? e.message : String(e)}`);
      setTable(null);
    }
  };

  const mappedRows = useMemo<Record<string, unknown>[]>(() => {
    if (!table || !storeCol) return [];
    return table.rows.map((r) => ({
      ...r,
      Branch: vlookupGrabBranch(r[storeCol], mappings.grabMap, mappings.pandaMap),
    }));
  }, [table, storeCol, mappings]);

  const branchOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of mappedRows) set.add(String(r.Branch));
    return ['All', ...Array.from(set).sort()];
  }, [mappedRows]);

  const filteredRows = useMemo(() => {
    if (selectedBranch === 'All') return mappedRows;
    return mappedRows.filter((r) => r.Branch === selectedBranch);
  }, [mappedRows, selectedBranch]);

  const totalNetSales = useMemo(() => {
    if (!netSalesCol) return 0;
    return parseCurrencySum(filteredRows.map((r) => r[netSalesCol]));
  }, [filteredRows, netSalesCol]);

  const displayCols = useMemo(() => {
    if (!table) return [];
    return table.columns.includes('Branch') ? table.columns : [...table.columns, 'Branch'];
  }, [table]);

  return (
    <div>
      <h1 className="page-title">View CSV Data</h1>
      <p className="page-subtitle">
        Upload your raw CSV file to perform <strong>VLOOKUP Grab Branch</strong> mapping, filter by Branch, and automatically view <strong>Total Net Sales</strong>.
      </p>

      <FileDropzone
        label="Upload CSV File"
        hint="Supports CSV, XLSX, and XLS files"
        accept=".csv,.xlsx,.xls"
        files={file ? [file] : []}
        onFilesSelected={handleUpload}
        testId="view-csv-upload"
      />

      {error && <AlertBox variant="error">{error}</AlertBox>}

      {!table && !error && (
        <AlertBox variant="info">Please upload a CSV or Excel file to get started.</AlertBox>
      )}

      {table && file && (
        <>
          <AlertBox variant="success">
            Successfully loaded <code>{file.name}</code> ({table.rows.length.toLocaleString()} total rows)
          </AlertBox>

          <h2 className="section-title">Store &amp; Net Sales Column Configuration</h2>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="viewcsv-store-col">Select Store / Merchant Column:</label>
              <select
                id="viewcsv-store-col"
                className="select"
                value={storeCol}
                onChange={(e) => {
                  setStoreCol(e.target.value);
                  setSelectedBranch('All');
                }}
              >
                {table.columns.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="viewcsv-net-col">Select Net Sales Column:</label>
              <select
                id="viewcsv-net-col"
                className="select"
                value={netSalesCol}
                onChange={(e) => setNetSalesCol(e.target.value)}
              >
                {table.columns.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          <hr className="divider" />

          <h2 className="section-title">Branch Filter</h2>
          <div className="field" style={{ maxWidth: 420 }}>
            <label htmlFor="viewcsv-branch-filter">Select Branch to Filter:</label>
            <select
              id="viewcsv-branch-filter"
              className="select"
              value={selectedBranch}
              onChange={(e) => setSelectedBranch(e.target.value)}
            >
              {branchOptions.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </div>

          <hr className="divider" />

          <h2 className="section-title">Summary Metrics</h2>
          <div className="grid-3">
            <MetricCard label="Selected Branch" value={selectedBranch} />
            <MetricCard label="Total Rows" value={filteredRows.length.toLocaleString()} />
            <MetricCard
              label="Total Net Sales"
              value={`₱${totalNetSales.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              delta={`Column: ${netSalesCol}`}
            />
          </div>

          <hr className="divider" />

          <h2 className="section-title">Data Table Preview</h2>
          <DataTableView columns={displayCols} rows={filteredRows} title={`Filtered Data (${selectedBranch})`} />

          <div style={{ marginTop: 14 }}>
            <button
              type="button"
              className="btn btn-primary btn-full"
              onClick={() => {
                const csvText = toCsvString(displayCols, filteredRows);
                downloadText(csvText, `View_CSV_Export_${selectedBranch}.csv`, 'text/csv;charset=utf-8');
              }}
            >
              <Download size={16} /> Download Filtered CSV
            </button>
          </div>
        </>
      )}
    </div>
  );
}
