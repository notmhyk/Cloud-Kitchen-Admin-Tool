import React, { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { AlertBox, DataTableView, FileDropzone, MetricCard, Tabs } from '../components/UiPrimitives';
import { BranchMappings } from '../lib/mapping';
import {
  decodeCsvBytes,
  downloadText,
  downloadUint8Array,
  fetchAssetAsBase64,
  parseCsvText,
  toCsvString,
} from '../lib/csvUtils';
import {
  buildGrabSummaryTable,
  buildPandaSummaryTable,
  DataTable,
  formatSummaryTableForDisplay,
  generateCombinedCsvText,
  generateInteractiveHtmlReport,
  generateSingleSheetExcelBytes,
  getAvailableMonths,
  processGrabTables,
  processPandaTables,
  ReportLogos,
  sortMonthKeysChronologically,
  SummaryTable,
} from '../lib/reportEngine';

const BASE_BRANCHES = ['ALL', 'Angeles City', 'Caloocan City', 'Quezon City', 'San Fernando City'];

function fmtPeso(n: number): string {
  return `₱${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function parseCsvFiles(files: File[]): Promise<DataTable[]> {
  const out: DataTable[] = [];
  for (const f of files) {
    try {
      const buf = await f.arrayBuffer();
      const parsed = parseCsvText(decodeCsvBytes(buf));
      if (parsed.columns.length > 0) out.push(parsed);
    } catch {
      // Skip unreadable file like Python process_grab_data
    }
  }
  return out;
}

function buildCombinedPreviewMatrix(grabTbl: SummaryTable, pandaTbl: SummaryTable) {
  const gFmt =
    grabTbl.rows.length > 0
      ? formatSummaryTableForDisplay(grabTbl, ['Branch', 'Merchant'])
      : { columns: ['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'], rows: [] };
  const pFmt =
    pandaTbl.rows.length > 0
      ? formatSummaryTableForDisplay(pandaTbl, ['Branch', 'Outlet Name'])
      : { columns: ['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'], rows: [] };

  const maxLen = Math.max(gFmt.rows.length, pFmt.rows.length, 1);
  // Make column keys unique while keeping display labels clean
  const gKeys = gFmt.columns.map((c, i) => ({ key: `g_${i}_${c}`, label: c }));
  const pKeys = pFmt.columns.map((c, i) => ({ key: `p_${i}_${c}`, label: c }));
  const displayCols = [
    ...gKeys.map((k) => k.label),
    ' ',
    '  ',
    ...pKeys.map((k) => k.label),
  ];

  // Use unique internal headers if Grab & Panda share names like "Branch", "Total Net Sales"
  // We'll render a custom side-by-side table directly for crisp grouped headers!
  const rows: string[][] = [];
  const totalFlags: boolean[] = [];
  for (let i = 0; i < maxLen; i++) {
    const gr = gFmt.rows[i];
    const pr = pFmt.rows[i];
    const row: string[] = [];
    for (const c of gFmt.columns) row.push(gr ? String(gr[c] ?? '') : '');
    row.push('', '');
    for (const c of pFmt.columns) row.push(pr ? String(pr[c] ?? '') : '');
    rows.push(row);
    totalFlags.push(gr?.Branch === 'Overall Total' || pr?.Branch === 'Overall Total');
  }

  return {
    gCount: gFmt.columns.length,
    pCount: pFmt.columns.length,
    displayCols,
    rows,
    totalFlags,
  };
}

function SideBySidePreviewTable({
  grabTbl,
  pandaTbl,
  title,
}: {
  grabTbl: SummaryTable;
  pandaTbl: SummaryTable;
  title: string;
}) {
  const [fullscreen, setFullscreen] = useState(false);
  const matrix = useMemo(() => buildCombinedPreviewMatrix(grabTbl, pandaTbl), [grabTbl, pandaTbl]);

  const renderTable = () => (
    <table className="data-table">
      <thead>
        <tr>
          <th colSpan={matrix.gCount} style={{ textAlign: 'center', background: '#008577', color: '#fff' }}>
            GRAB SUMMARY
          </th>
          <th colSpan={2} style={{ background: '#161b24' }} />
          <th colSpan={matrix.pCount} style={{ textAlign: 'center', background: '#d70f64', color: '#fff' }}>
            FOODPANDA SUMMARY
          </th>
        </tr>
        <tr>
          {matrix.displayCols.map((c, idx) => (
            <th key={idx}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {matrix.rows.map((r, rIdx) => (
          <tr key={rIdx} className={matrix.totalFlags[rIdx] ? 'total-row' : undefined}>
            {r.map((cell, cIdx) => (
              <td key={cIdx}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <>
      <div className="table-card">
        <div className="table-toolbar">
          <span>{title}</span>
          <button
            type="button"
            className="btn"
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={() => setFullscreen(true)}
          >
            Full Screen
          </button>
        </div>
        <div className="table-scroll">{renderTable()}</div>
      </div>

      {fullscreen && (
        <div className="modal-overlay" onClick={() => setFullscreen(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>{title}</strong>
              <button type="button" className="btn" onClick={() => setFullscreen(false)}>
                Close
              </button>
            </div>
            <div className="modal-body">{renderTable()}</div>
          </div>
        </div>
      )}
    </>
  );
}

export function CreateReportPage({ mappings }: { mappings: BranchMappings }) {
  const [activeTab, setActiveTab] = useState('Grab CSV');
  const [logos, setLogos] = useState<ReportLogos>({ logoB64: '', grabB64: '', pandaB64: '' });

  // Tab 1: Grab state
  const [grabFiles, setGrabFiles] = useState<File[]>([]);
  const [grabTables, setGrabTables] = useState<DataTable[]>([]);
  const [grabBranch, setGrabBranch] = useState('ALL');
  const [grabMonth, setGrabMonth] = useState('All Months (Separate Tables per Month)');

  // Tab 2: Panda state
  const [pandaFiles, setPandaFiles] = useState<File[]>([]);
  const [pandaTables, setPandaTables] = useState<DataTable[]>([]);
  const [pandaBranch, setPandaBranch] = useState('ALL');
  const [pandaMonth, setPandaMonth] = useState('All Months (Separate Tables per Month)');

  // Tab 3: Combined state (dedicated uploaders with fallback to Tab 1 / Tab 2)
  const [combGrabFiles, setCombGrabFiles] = useState<File[]>([]);
  const [combGrabTables, setCombGrabTables] = useState<DataTable[]>([]);
  const [combPandaFiles, setCombPandaFiles] = useState<File[]>([]);
  const [combPandaTables, setCombPandaTables] = useState<DataTable[]>([]);
  const [combBranch, setCombBranch] = useState('ALL');
  const [combMonth, setCombMonth] = useState('All Months (Separate Tables per Month)');

  useEffect(() => {
    Promise.all([
      fetchAssetAsBase64('/images/CloudKitchen.jpg'),
      fetchAssetAsBase64('/images/grab.jpg'),
      fetchAssetAsBase64('/images/foodpanda.jpg'),
    ]).then(([logoB64, grabB64, pandaB64]) => {
      setLogos({ logoB64, grabB64, pandaB64 });
    });
  }, []);

  // Process Grab (Tab 1)
  const grabProcessed = useMemo(
    () => processGrabTables(grabTables, mappings.grabMap),
    [grabTables, mappings.grabMap]
  );
  const grabAvailMonths = useMemo(
    () => (grabProcessed ? getAvailableMonths(grabProcessed.rows, grabProcessed.dateCol) : []),
    [grabProcessed]
  );
  const grabBranchOptions = useMemo(() => {
    if (!grabProcessed) return BASE_BRANCHES;
    const extras = Array.from(new Set(grabProcessed.rows.map((r) => String(r.Branch))))
      .filter((b) => !BASE_BRANCHES.includes(b))
      .sort();
    return [...BASE_BRANCHES, ...extras];
  }, [grabProcessed]);
  const grabMonthOptions = useMemo(() => {
    if (grabAvailMonths.length > 1) return ['All Months (Separate Tables per Month)', ...grabAvailMonths];
    if (grabAvailMonths.length === 1) return grabAvailMonths;
    return ['ALL'];
  }, [grabAvailMonths]);
  const effectiveGrabMonth = grabMonthOptions.includes(grabMonth) ? grabMonth : grabMonthOptions[0];

  // Process Panda (Tab 2)
  const pandaProcessed = useMemo(
    () => processPandaTables(pandaTables, mappings.pandaMap),
    [pandaTables, mappings.pandaMap]
  );
  const pandaAvailMonths = useMemo(
    () => (pandaProcessed ? getAvailableMonths(pandaProcessed.rows, pandaProcessed.dateCol) : []),
    [pandaProcessed]
  );
  const pandaBranchOptions = useMemo(() => {
    if (!pandaProcessed) return BASE_BRANCHES;
    const extras = Array.from(new Set(pandaProcessed.rows.map((r) => String(r.Branch))))
      .filter((b) => !BASE_BRANCHES.includes(b))
      .sort();
    return [...BASE_BRANCHES, ...extras];
  }, [pandaProcessed]);
  const pandaMonthOptions = useMemo(() => {
    if (pandaAvailMonths.length > 1) return ['All Months (Separate Tables per Month)', ...pandaAvailMonths];
    if (pandaAvailMonths.length === 1) return pandaAvailMonths;
    return ['ALL'];
  }, [pandaAvailMonths]);
  const effectivePandaMonth = pandaMonthOptions.includes(pandaMonth) ? pandaMonth : pandaMonthOptions[0];

  // Process Combined (Tab 3) — prefer Tab 3 uploaders, fallback to Tab 1 / Tab 2
  const activeCombGrabFiles = combGrabFiles.length > 0 ? combGrabFiles : grabFiles;
  const activeCombPandaFiles = combPandaFiles.length > 0 ? combPandaFiles : pandaFiles;
  const activeCombGrabTables = combGrabTables.length > 0 ? combGrabTables : grabTables;
  const activeCombPandaTables = combPandaTables.length > 0 ? combPandaTables : pandaTables;

  const combGrabProcessed = useMemo(
    () => processGrabTables(activeCombGrabTables, mappings.grabMap),
    [activeCombGrabTables, mappings.grabMap]
  );
  const combPandaProcessed = useMemo(
    () => processPandaTables(activeCombPandaTables, mappings.pandaMap),
    [activeCombPandaTables, mappings.pandaMap]
  );
  const combAvailMonths = useMemo(() => {
    const gm = combGrabProcessed ? getAvailableMonths(combGrabProcessed.rows, combGrabProcessed.dateCol) : [];
    const pm = combPandaProcessed ? getAvailableMonths(combPandaProcessed.rows, combPandaProcessed.dateCol) : [];
    return sortMonthKeysChronologically([...gm, ...pm]);
  }, [combGrabProcessed, combPandaProcessed]);
  const combBranchOptions = useMemo(() => {
    const extraSet = new Set<string>();
    if (combGrabProcessed) {
      combGrabProcessed.rows.forEach((r) => {
        const b = String(r.Branch);
        if (!BASE_BRANCHES.includes(b)) extraSet.add(b);
      });
    }
    if (combPandaProcessed) {
      combPandaProcessed.rows.forEach((r) => {
        const b = String(r.Branch);
        if (!BASE_BRANCHES.includes(b)) extraSet.add(b);
      });
    }
    return [...BASE_BRANCHES, ...Array.from(extraSet).sort()];
  }, [combGrabProcessed, combPandaProcessed]);
  const combMonthOptions = useMemo(() => {
    if (combAvailMonths.length > 1) return ['All Months (Separate Tables per Month)', ...combAvailMonths];
    if (combAvailMonths.length === 1) return combAvailMonths;
    return ['ALL'];
  }, [combAvailMonths]);
  const effectiveCombMonth = combMonthOptions.includes(combMonth) ? combMonth : combMonthOptions[0];

  const handleGrabUpload = async (files: File[]) => {
    setGrabFiles(files);
    setGrabTables(await parseCsvFiles(files));
    setGrabBranch('ALL');
  };

  const handlePandaUpload = async (files: File[]) => {
    setPandaFiles(files);
    setPandaTables(await parseCsvFiles(files));
    setPandaBranch('ALL');
  };

  const handleCombGrabUpload = async (files: File[]) => {
    setCombGrabFiles(files);
    setCombGrabTables(await parseCsvFiles(files));
  };

  const handleCombPandaUpload = async (files: File[]) => {
    setCombPandaFiles(files);
    setCombPandaTables(await parseCsvFiles(files));
  };

  return (
    <div>
      <h1 className="page-title">Create Report</h1>
      <p className="page-subtitle">
        Upload your CSV file(s) from Grab or FoodPanda to generate executive branch &amp; monthly sales summaries.
      </p>
      <hr className="divider" />

      <Tabs
        tabs={['Grab CSV', 'FoodPanda CSV', 'Grab/Panda CSV']}
        active={activeTab}
        onChange={setActiveTab}
      />

      {/* ==================== TAB 1: GRAB CSV ==================== */}
      {activeTab === 'Grab CSV' && (
        <div>
          <div className="platform-header">
            <img src="/images/grab.jpg" alt="Grab" />
            <h2 className="section-title" style={{ margin: 0 }}>Upload Grab CSV File(s)</h2>
          </div>

          <div className="grid-main-side">
            <div>
              <FileDropzone
                label="Choose Grab CSV file(s)"
                hint="Upload up to 10 exported Grab CSV files"
                accept=".csv"
                multiple
                files={grabFiles}
                onFilesSelected={handleGrabUpload}
                testId="grab-csv-upload"
              />

              {grabFiles.length > 0 && (
                <>
                  <AlertBox variant="success">{grabFiles.length} file(s) uploaded successfully</AlertBox>
                  <div className="grid-3">
                    <MetricCard label="Total Files" value={grabFiles.length} />
                    <MetricCard
                      label="Total Size"
                      value={`${(grabFiles.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1)} KB`}
                    />
                    <MetricCard label="Status" value="Ready" />
                  </div>
                </>
              )}

              {grabProcessed && (
                <>
                  {grabAvailMonths.length > 0 && (
                    <AlertBox variant="info">
                      <strong>Detected Months in CSV:</strong> {grabAvailMonths.join(', ')}
                    </AlertBox>
                  )}

                  <div className="grid-2" style={{ marginTop: 12 }}>
                    <div className="field">
                      <label htmlFor="grab-branch-filter">Filter by Branch</label>
                      <select
                        id="grab-branch-filter"
                        className="select"
                        value={grabBranch}
                        onChange={(e) => setGrabBranch(e.target.value)}
                      >
                        {grabBranchOptions.map((b) => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="grab-month-filter">Filter by Month / View Mode</label>
                      <select
                        id="grab-month-filter"
                        className="select"
                        value={effectiveGrabMonth}
                        onChange={(e) => setGrabMonth(e.target.value)}
                      >
                        {grabMonthOptions.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <hr className="divider" />
                  <h3 className="section-title">Raw Data Preview</h3>
                  <DataTableView
                    columns={grabProcessed.columns}
                    rows={grabProcessed.rows}
                    title="Grab Raw Data"
                  />

                  <hr className="divider" />

                  {grabAvailMonths.length > 1 && (
                    <>
                      <h3 className="section-title">All-in-One Multi-Month Web Report</h3>
                      <AlertBox variant="info">
                        <strong>Multi-Month Detected ({grabAvailMonths.join(', ')})</strong>: You can download all months in <strong>1 single HTML file</strong>. Inside the file, you can view all months together on 1 screen or filter by individual month!
                      </AlertBox>
                      <button
                        type="button"
                        className="btn btn-primary btn-full"
                        onClick={() => {
                          const html = generateInteractiveHtmlReport({
                            grabRows: grabProcessed.rows,
                            pandaRows: null,
                            gDate: grabProcessed.dateCol,
                            gMerch: grabProcessed.merchantCol,
                            gSales: grabProcessed.netSalesCol,
                            reportMode: 'GRAB',
                            initialBranch: grabBranch,
                            initialMonth: 'ALL',
                            logos,
                          });
                          downloadText(
                            html,
                            `Grab_All_Months_Executive_Report_${grabBranch.replace(/ /g, '_')}.html`,
                            'text/html;charset=utf-8'
                          );
                        }}
                      >
                        <Download size={16} /> Download All Months in 1 HTML File ({grabAvailMonths.join(' & ')})
                      </button>
                      <hr className="divider" />
                    </>
                  )}

                  {(() => {
                    const monthsToRender =
                      effectiveGrabMonth === 'All Months (Separate Tables per Month)'
                        ? grabAvailMonths
                        : [effectiveGrabMonth];
                    const isMultiTable = effectiveGrabMonth === 'All Months (Separate Tables per Month)';
                    const isSideBySide = monthsToRender.length === 2;
                    const filteredRows =
                      grabBranch !== 'ALL'
                        ? grabProcessed.rows.filter((r) => r.Branch === grabBranch)
                        : grabProcessed.rows;

                    return (
                      <div className={isSideBySide ? 'grid-2' : undefined}>
                        {monthsToRender.map((targetM, mIdx) => {
                          const mRows =
                            targetM !== 'ALL' && targetM !== 'All Months (Separate Tables per Month)'
                              ? filteredRows.filter((r) => r.Month_Year === targetM)
                              : filteredRows;
                          const mTotalSales = mRows.reduce(
                            (s, r) => s + (Number(r[grabProcessed.netSalesCol]) || 0),
                            0
                          );
                          const mTotalTrans = mRows.length;
                          const mAvg = mTotalTrans > 0 ? mTotalSales / mTotalTrans : 0;
                          const availWeeks = ['Week 1', 'Week 2', 'Week 3', 'Week 4'].filter((w) =>
                            mRows.some((r) => r.Week === w)
                          );
                          const summaryTbl = buildGrabSummaryTable(
                            grabProcessed.rows,
                            grabProcessed.merchantCol,
                            grabProcessed.netSalesCol,
                            grabBranch,
                            targetM
                          );
                          const formatted = formatSummaryTableForDisplay(summaryTbl, ['Branch', 'Merchant']);
                          const cleanM = targetM.replace(/ /g, '_');

                          return (
                            <div key={targetM} style={{ marginBottom: 24 }}>
                              <h3 className="section-title">
                                {isMultiTable ? `Table ${mIdx + 1}: ` : ''}
                                {targetM} Summary ({grabBranch})
                              </h3>

                              <div className="grid-3">
                                <MetricCard label="Total Net Sales" value={fmtPeso(mTotalSales)} />
                                <MetricCard label="Total Transactions" value={mTotalTrans.toLocaleString()} />
                                <MetricCard label="Avg / Trans" value={fmtPeso(mAvg)} />
                              </div>

                              {availWeeks.length > 0 && (
                                <>
                                  <div className="sub-heading">{targetM} Weekly Breakdown</div>
                                  <div
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: `repeat(${availWeeks.length}, minmax(0, 1fr))`,
                                      gap: 10,
                                    }}
                                  >
                                    {availWeeks.map((w) => {
                                      const wSales = mRows
                                        .filter((r) => r.Week === w)
                                        .reduce((s, r) => s + (Number(r[grabProcessed.netSalesCol]) || 0), 0);
                                      return <MetricCard key={w} label={w} value={fmtPeso(wSales)} />;
                                    })}
                                  </div>
                                </>
                              )}

                              {summaryTbl.rows.length === 0 ? (
                                <AlertBox variant="info">
                                  No transaction records found for {targetM} and branch: <strong>{grabBranch}</strong>
                                </AlertBox>
                              ) : (
                                <>
                                  <DataTableView
                                    columns={formatted.columns}
                                    rows={formatted.rows}
                                    title={`Grab ${targetM} (${grabBranch})`}
                                  />
                                  <div className="sub-heading">Download {targetM} Reports</div>
                                  <div className="grid-2">
                                    <button
                                      type="button"
                                      className="btn btn-full"
                                      onClick={() => {
                                        const csv = toCsvString(formatted.columns, formatted.rows);
                                        downloadText(
                                          csv,
                                          `Grab_Summary_${cleanM}_${grabBranch.replace(/ /g, '_')}.csv`,
                                          'text/csv;charset=utf-8'
                                        );
                                      }}
                                    >
                                      <Download size={14} /> CSV ({targetM})
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-full"
                                      onClick={() => {
                                        const html = generateInteractiveHtmlReport({
                                          grabRows: grabProcessed.rows,
                                          pandaRows: null,
                                          gDate: grabProcessed.dateCol,
                                          gMerch: grabProcessed.merchantCol,
                                          gSales: grabProcessed.netSalesCol,
                                          reportMode: 'GRAB',
                                          initialBranch: grabBranch,
                                          initialMonth: targetM,
                                          logos,
                                        });
                                        downloadText(
                                          html,
                                          `Grab_Executive_Report_${cleanM}_${grabBranch.replace(/ /g, '_')}.html`,
                                          'text/html;charset=utf-8'
                                        );
                                      }}
                                    >
                                      <Download size={14} /> Web (.html) ({targetM})
                                    </button>
                                  </div>
                                </>
                              )}
                              {!isSideBySide && <hr className="divider" />}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </>
              )}
            </div>

            <div>
              <h3 className="section-title" style={{ marginTop: 0 }}>Instructions</h3>
              <AlertBox variant="info">
                <strong>Steps:</strong>
                <ol>
                  <li>Export CSV file(s) from Grab (single or multiple months)</li>
                  <li>Upload the file(s) above</li>
                  <li>Use <strong>Filter by Branch</strong> to select branch or <strong>ALL</strong></li>
                  <li>Use <strong>Filter by Month</strong> to view an individual month or <strong>Separate Tables per Month</strong></li>
                  <li>Review and download monthly summary reports</li>
                </ol>
              </AlertBox>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: FOODPANDA CSV ==================== */}
      {activeTab === 'FoodPanda CSV' && (
        <div>
          <div className="platform-header">
            <img src="/images/foodpanda.jpg" alt="FoodPanda" />
            <h2 className="section-title" style={{ margin: 0 }}>Upload FoodPanda CSV File(s)</h2>
          </div>

          <div className="grid-main-side">
            <div>
              <FileDropzone
                label="Choose Panda CSV file(s)"
                hint="Upload exported Panda CSV file(s)"
                accept=".csv"
                multiple
                files={pandaFiles}
                onFilesSelected={handlePandaUpload}
                testId="panda-csv-upload"
              />

              {pandaFiles.length > 0 && (
                <>
                  <AlertBox variant="success">{pandaFiles.length} file(s) uploaded successfully</AlertBox>
                  <div className="grid-3">
                    <MetricCard label="Total Files" value={pandaFiles.length} />
                    <MetricCard
                      label="Total Size"
                      value={`${(pandaFiles.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1)} KB`}
                    />
                    <MetricCard label="Status" value="Ready" />
                  </div>
                </>
              )}

              {pandaProcessed && (
                <>
                  {pandaAvailMonths.length > 0 && (
                    <AlertBox variant="info">
                      <strong>Detected Months in CSV:</strong> {pandaAvailMonths.join(', ')}
                    </AlertBox>
                  )}

                  <div className="grid-2" style={{ marginTop: 12 }}>
                    <div className="field">
                      <label htmlFor="panda-branch-filter">Filter by Branch</label>
                      <select
                        id="panda-branch-filter"
                        className="select"
                        value={pandaBranch}
                        onChange={(e) => setPandaBranch(e.target.value)}
                      >
                        {pandaBranchOptions.map((b) => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="panda-month-filter">Filter by Month / View Mode</label>
                      <select
                        id="panda-month-filter"
                        className="select"
                        value={effectivePandaMonth}
                        onChange={(e) => setPandaMonth(e.target.value)}
                      >
                        {pandaMonthOptions.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <hr className="divider" />
                  <h3 className="section-title">Raw Data Preview</h3>
                  <DataTableView
                    columns={pandaProcessed.columns}
                    rows={pandaProcessed.rows}
                    title="FoodPanda Raw Data"
                  />

                  <hr className="divider" />

                  {pandaAvailMonths.length > 1 && (
                    <>
                      <h3 className="section-title">All-in-One Multi-Month Web Report</h3>
                      <AlertBox variant="info">
                        <strong>Multi-Month Detected ({pandaAvailMonths.join(', ')})</strong>: You can download all months in <strong>1 single HTML file</strong>. Inside the file, you can view all months together on 1 screen or filter by individual month!
                      </AlertBox>
                      <button
                        type="button"
                        className="btn btn-primary btn-full"
                        onClick={() => {
                          const html = generateInteractiveHtmlReport({
                            grabRows: null,
                            pandaRows: pandaProcessed.rows,
                            pDate: pandaProcessed.dateCol,
                            pOutlet: pandaProcessed.outletCol,
                            pSales: pandaProcessed.salesCol,
                            pOrders: pandaProcessed.ordersCol,
                            reportMode: 'PANDA',
                            initialBranch: pandaBranch,
                            initialMonth: 'ALL',
                            logos,
                          });
                          downloadText(
                            html,
                            `FoodPanda_All_Months_Executive_Report_${pandaBranch.replace(/ /g, '_')}.html`,
                            'text/html;charset=utf-8'
                          );
                        }}
                      >
                        <Download size={16} /> Download All Months in 1 HTML File ({pandaAvailMonths.join(' & ')})
                      </button>
                      <hr className="divider" />
                    </>
                  )}

                  {(() => {
                    const monthsToRender =
                      effectivePandaMonth === 'All Months (Separate Tables per Month)'
                        ? pandaAvailMonths
                        : [effectivePandaMonth];
                    const isMultiTable = effectivePandaMonth === 'All Months (Separate Tables per Month)';
                    const isSideBySide = monthsToRender.length === 2;
                    const filteredRows =
                      pandaBranch !== 'ALL'
                        ? pandaProcessed.rows.filter((r) => r.Branch === pandaBranch)
                        : pandaProcessed.rows;

                    return (
                      <div className={isSideBySide ? 'grid-2' : undefined}>
                        {monthsToRender.map((targetM, mIdx) => {
                          const mRows =
                            targetM !== 'ALL' && targetM !== 'All Months (Separate Tables per Month)'
                              ? filteredRows.filter((r) => r.Month_Year === targetM)
                              : filteredRows;
                          const mTotalSales = mRows.reduce(
                            (s, r) => s + (Number(r[pandaProcessed.salesCol]) || 0),
                            0
                          );
                          const mTotalOrders = mRows.reduce(
                            (s, r) => s + (Number(r[pandaProcessed.ordersCol]) || 0),
                            0
                          );
                          const mAvg = mTotalOrders > 0 ? mTotalSales / mTotalOrders : 0;
                          const availWeeks = ['Week 1', 'Week 2', 'Week 3', 'Week 4'].filter((w) =>
                            mRows.some((r) => r.Week === w)
                          );
                          const summaryTbl = buildPandaSummaryTable(
                            pandaProcessed.rows,
                            pandaProcessed.outletCol,
                            pandaProcessed.salesCol,
                            pandaProcessed.ordersCol,
                            pandaBranch,
                            targetM
                          );
                          const formatted = formatSummaryTableForDisplay(summaryTbl, ['Branch', 'Outlet Name']);
                          const cleanM = targetM.replace(/ /g, '_');

                          return (
                            <div key={targetM} style={{ marginBottom: 24 }}>
                              <h3 className="section-title">
                                {isMultiTable ? `Table ${mIdx + 1}: ` : ''}
                                {targetM} Summary ({pandaBranch})
                              </h3>

                              <div className="grid-3">
                                <MetricCard label="Total Net Sales" value={fmtPeso(mTotalSales)} />
                                <MetricCard label="Total Orders" value={Math.trunc(mTotalOrders).toLocaleString()} />
                                <MetricCard label="Avg / Order" value={fmtPeso(mAvg)} />
                              </div>

                              {availWeeks.length > 0 && (
                                <>
                                  <div className="sub-heading">{targetM} Weekly Breakdown</div>
                                  <div
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: `repeat(${availWeeks.length}, minmax(0, 1fr))`,
                                      gap: 10,
                                    }}
                                  >
                                    {availWeeks.map((w) => {
                                      const wSales = mRows
                                        .filter((r) => r.Week === w)
                                        .reduce((s, r) => s + (Number(r[pandaProcessed.salesCol]) || 0), 0);
                                      return <MetricCard key={w} label={w} value={fmtPeso(wSales)} />;
                                    })}
                                  </div>
                                </>
                              )}

                              {summaryTbl.rows.length === 0 ? (
                                <AlertBox variant="info">
                                  No order records found for {targetM} and branch: <strong>{pandaBranch}</strong>
                                </AlertBox>
                              ) : (
                                <>
                                  <DataTableView
                                    columns={formatted.columns}
                                    rows={formatted.rows}
                                    title={`FoodPanda ${targetM} (${pandaBranch})`}
                                  />
                                  <div className="sub-heading">Download {targetM} Reports</div>
                                  <div className="grid-2">
                                    <button
                                      type="button"
                                      className="btn btn-full"
                                      onClick={() => {
                                        const csv = toCsvString(formatted.columns, formatted.rows);
                                        downloadText(
                                          csv,
                                          `FoodPanda_Summary_${cleanM}_${pandaBranch.replace(/ /g, '_')}.csv`,
                                          'text/csv;charset=utf-8'
                                        );
                                      }}
                                    >
                                      <Download size={14} /> CSV ({targetM})
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-full"
                                      onClick={() => {
                                        const html = generateInteractiveHtmlReport({
                                          grabRows: null,
                                          pandaRows: pandaProcessed.rows,
                                          pDate: pandaProcessed.dateCol,
                                          pOutlet: pandaProcessed.outletCol,
                                          pSales: pandaProcessed.salesCol,
                                          pOrders: pandaProcessed.ordersCol,
                                          reportMode: 'PANDA',
                                          initialBranch: pandaBranch,
                                          initialMonth: targetM,
                                          logos,
                                        });
                                        downloadText(
                                          html,
                                          `FoodPanda_Executive_Report_${cleanM}_${pandaBranch.replace(/ /g, '_')}.html`,
                                          'text/html;charset=utf-8'
                                        );
                                      }}
                                    >
                                      <Download size={14} /> Web (.html) ({targetM})
                                    </button>
                                  </div>
                                </>
                              )}
                              {!isSideBySide && <hr className="divider" />}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </>
              )}
            </div>

            <div>
              <h3 className="section-title" style={{ marginTop: 0 }}>Instructions</h3>
              <AlertBox variant="info">
                <strong>Steps:</strong>
                <ol>
                  <li>Export CSV file(s) from FoodPanda (single or multiple months)</li>
                  <li>Upload the file(s) above</li>
                  <li>Use <strong>Filter by Branch</strong> to select branch or <strong>ALL</strong></li>
                  <li>Use <strong>Filter by Month</strong> to view an individual month or <strong>Separate Tables per Month</strong></li>
                  <li>Review and download monthly summary reports</li>
                </ol>
              </AlertBox>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: COMBINED GRAB / PANDA ==================== */}
      {activeTab === 'Grab/Panda CSV' && (
        <div>
          <div className="platform-header">
            <img src="/images/grab.jpg" alt="Grab" />
            <h2 className="section-title" style={{ margin: 0 }}>Grab &amp; FoodPanda Combined Summary Download</h2>
          </div>
          <p className="page-subtitle">
            Upload Grab and/or FoodPanda CSV files directly below to generate and download consolidated side-by-side reports.
          </p>

          <div className="grid-2">
            <FileDropzone
              label="Upload Grab CSV File(s)"
              hint="Upload exported Grab CSV file(s)"
              accept=".csv"
              multiple
              files={combGrabFiles}
              onFilesSelected={handleCombGrabUpload}
              testId="combined-grab-upload"
            />
            <FileDropzone
              label="Upload FoodPanda CSV File(s)"
              hint="Upload exported FoodPanda CSV file(s)"
              accept=".csv"
              multiple
              files={combPandaFiles}
              onFilesSelected={handleCombPandaUpload}
              testId="combined-panda-upload"
            />
          </div>

          <hr className="divider" />
          <h3 className="section-title">Active Upload Status</h3>
          <div className="grid-2">
            {activeCombGrabFiles.length > 0 ? (
              <AlertBox variant="success">
                <strong>Grab CSV</strong>: {activeCombGrabFiles.length} file(s) active
              </AlertBox>
            ) : (
              <AlertBox variant="info"><strong>Grab CSV</strong>: No file uploaded</AlertBox>
            )}
            {activeCombPandaFiles.length > 0 ? (
              <AlertBox variant="success">
                <strong>FoodPanda CSV</strong>: {activeCombPandaFiles.length} file(s) active
              </AlertBox>
            ) : (
              <AlertBox variant="info"><strong>FoodPanda CSV</strong>: No file uploaded</AlertBox>
            )}
          </div>

          <hr className="divider" />

          {activeCombGrabFiles.length === 0 && activeCombPandaFiles.length === 0 ? (
            <AlertBox variant="info">
              Please upload at least one CSV file (Grab or FoodPanda) above to view preview and download reports.
            </AlertBox>
          ) : (
            <>
              {combAvailMonths.length > 0 && (
                <AlertBox variant="info">
                  <strong>Detected Months across CSVs:</strong> {combAvailMonths.join(', ')}
                </AlertBox>
              )}

              <div className="grid-2" style={{ marginTop: 12 }}>
                <div className="field">
                  <label htmlFor="comb-branch-filter">Filter by Branch</label>
                  <select
                    id="comb-branch-filter"
                    className="select"
                    value={combBranch}
                    onChange={(e) => setCombBranch(e.target.value)}
                  >
                    {combBranchOptions.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="comb-month-filter">Filter by Month / View Mode</label>
                  <select
                    id="comb-month-filter"
                    className="select"
                    value={effectiveCombMonth}
                    onChange={(e) => setCombMonth(e.target.value)}
                  >
                    {combMonthOptions.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
              </div>

              <hr className="divider" />

              {combAvailMonths.length > 1 && (
                <>
                  <h3 className="section-title">All-in-One Multi-Month Side-by-Side Web Report</h3>
                  <AlertBox variant="info">
                    <strong>Multi-Month Detected ({combAvailMonths.join(', ')})</strong>: You can download all months in <strong>1 single HTML file</strong>. Inside the file, you can view all months side-by-side on 1 screen or filter by individual month!
                  </AlertBox>
                  <button
                    type="button"
                    className="btn btn-primary btn-full"
                    onClick={() => {
                      const html = generateInteractiveHtmlReport({
                        grabRows: combGrabProcessed?.rows ?? [],
                        pandaRows: combPandaProcessed?.rows ?? [],
                        gDate: combGrabProcessed?.dateCol ?? 'Date',
                        pDate: combPandaProcessed?.dateCol ?? 'Date',
                        gMerch: combGrabProcessed?.merchantCol ?? 'Merchant',
                        pOutlet: combPandaProcessed?.outletCol ?? 'Outlet Name',
                        gSales: combGrabProcessed?.netSalesCol ?? 'Net Sales',
                        pSales: combPandaProcessed?.salesCol ?? 'Net Sales',
                        pOrders: combPandaProcessed?.ordersCol ?? 'Orders',
                        reportMode: 'COMBINED',
                        initialBranch: combBranch,
                        initialMonth: 'ALL',
                        logos,
                      });
                      downloadText(
                        html,
                        `CloudKitchen_All_Months_Executive_Report_${combBranch.replace(/ /g, '_')}.html`,
                        'text/html;charset=utf-8'
                      );
                    }}
                  >
                    <Download size={16} /> Download All Months in 1 HTML File ({combAvailMonths.join(' & ')})
                  </button>
                  <hr className="divider" />
                </>
              )}

              {(effectiveCombMonth === 'All Months (Separate Tables per Month)'
                ? combAvailMonths
                : [effectiveCombMonth]
              ).map((targetM, cIdx) => {
                const isMulti = effectiveCombMonth === 'All Months (Separate Tables per Month)';
                const grabTbl = buildGrabSummaryTable(
                  combGrabProcessed?.rows,
                  combGrabProcessed?.merchantCol ?? 'Merchant',
                  combGrabProcessed?.netSalesCol ?? 'Net Sales',
                  combBranch,
                  targetM
                );
                const pandaTbl = buildPandaSummaryTable(
                  combPandaProcessed?.rows,
                  combPandaProcessed?.outletCol ?? 'Outlet Name',
                  combPandaProcessed?.salesCol ?? 'Net Sales',
                  combPandaProcessed?.ordersCol ?? 'Orders',
                  combBranch,
                  targetM
                );
                const cleanM = targetM.replace(/ /g, '_');

                return (
                  <div key={targetM} style={{ marginBottom: 24 }}>
                    <h3 className="section-title">
                      {isMulti ? `Table ${cIdx + 1}: ` : ''}
                      {targetM} Side-by-Side Full-Screen Preview ({combBranch})
                    </h3>
                    <AlertBox variant="info">
                      <strong>Full Screen Tip</strong>: Click the <strong>Full Screen</strong> button at the top-right of the combined table below to view tables across your full screen!
                    </AlertBox>

                    <SideBySidePreviewTable
                      grabTbl={grabTbl}
                      pandaTbl={pandaTbl}
                      title={`${targetM} Side-by-Side (${combBranch})`}
                    />

                    <div className="sub-heading">
                      Download {targetM} Reports (Single Sheet &amp; Executive Web Page)
                    </div>
                    <div className="grid-3">
                      <button
                        type="button"
                        className="btn btn-full"
                        onClick={async () => {
                          const xlsxBytes = await generateSingleSheetExcelBytes(
                            grabTbl,
                            pandaTbl,
                            `${targetM.slice(0, 25)} Summary`
                          );
                          downloadUint8Array(
                            xlsxBytes,
                            `Grab_Panda_SideBySide_${cleanM}_${combBranch.replace(/ /g, '_')}.xlsx`,
                            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                          );
                        }}
                      >
                        <Download size={14} /> Download Excel Summary ({targetM})
                      </button>
                      <button
                        type="button"
                        className="btn btn-full"
                        onClick={() => {
                          const csv = generateCombinedCsvText(grabTbl, pandaTbl, combBranch);
                          downloadText(
                            csv,
                            `Grab_Panda_SideBySide_${cleanM}_${combBranch.replace(/ /g, '_')}.csv`,
                            'text/csv;charset=utf-8'
                          );
                        }}
                      >
                        <Download size={14} /> Download CSV Summary ({targetM})
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-full"
                        onClick={() => {
                          const html = generateInteractiveHtmlReport({
                            grabRows: combGrabProcessed?.rows ?? [],
                            pandaRows: combPandaProcessed?.rows ?? [],
                            gDate: combGrabProcessed?.dateCol ?? 'Date',
                            pDate: combPandaProcessed?.dateCol ?? 'Date',
                            gMerch: combGrabProcessed?.merchantCol ?? 'Merchant',
                            pOutlet: combPandaProcessed?.outletCol ?? 'Outlet Name',
                            gSales: combGrabProcessed?.netSalesCol ?? 'Net Sales',
                            pSales: combPandaProcessed?.salesCol ?? 'Net Sales',
                            pOrders: combPandaProcessed?.ordersCol ?? 'Orders',
                            reportMode: 'COMBINED',
                            initialBranch: combBranch,
                            initialMonth: targetM,
                            logos,
                          });
                          downloadText(
                            html,
                            `CloudKitchen_Executive_Report_${cleanM}_${combBranch.replace(/ /g, '_')}.html`,
                            'text/html;charset=utf-8'
                          );
                        }}
                      >
                        <Download size={14} /> Download Web Report (.html) ({targetM})
                      </button>
                    </div>
                    <hr className="divider" />
                  </div>
                );
              })}
            </>
          )}
        </div>
      )}
    </div>
  );
}
