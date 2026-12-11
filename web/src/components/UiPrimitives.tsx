import React, { useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Maximize2, Upload, X } from 'lucide-react';

export function MetricCard({
  label,
  value,
  delta,
}: {
  label: string;
  value: string | number;
  delta?: string;
}) {
  return (
    <div className="metric-card">
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      {delta && <div className="metric-delta">{delta}</div>}
    </div>
  );
}

export function AlertBox({
  variant = 'info',
  children,
}: {
  variant?: 'info' | 'success' | 'warning' | 'error';
  children: React.ReactNode;
}) {
  return <div className={`alert alert-${variant}`}>{children}</div>;
}

export function FileDropzone({
  label,
  hint,
  accept,
  multiple = false,
  files = [],
  onFilesSelected,
  testId,
}: {
  label: string;
  hint?: string;
  accept?: string;
  multiple?: boolean;
  files?: File[];
  onFilesSelected: (files: File[]) => void;
  testId?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragover, setDragover] = useState(false);

  const handleList = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const arr = Array.from(list);
    onFilesSelected(multiple ? arr : [arr[0]]);
  };

  return (
    <div className="field">
      <label>{label}</label>
      <div
        className={`dropzone ${dragover ? 'dragover' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragover(true);
        }}
        onDragLeave={() => setDragover(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragover(false);
          handleList(e.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          style={{ display: 'none' }}
          data-testid={testId}
          onChange={(e) => {
            handleList(e.target.files);
            e.target.value = '';
          }}
        />
        <Upload size={22} style={{ marginBottom: 6, opacity: 0.8 }} />
        <div className="dropzone-title">Drag and drop file{multiple ? 's' : ''} here, or click to browse</div>
        {hint && <div className="dropzone-hint">{hint}</div>}
        {files.length > 0 && (
          <div className="file-chips" onClick={(e) => e.stopPropagation()}>
            {files.map((f, idx) => (
              <span className="file-chip" key={`${f.name}-${idx}`}>
                {f.name} ({(f.size / 1024).toFixed(1)} KB)
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value * 100)));
  return (
    <div className="progress-wrap">
      {label && <div className="progress-label">{label} ({pct}%)</div>}
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Expander({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="expander">
      <button type="button" className="expander-header" onClick={() => setOpen((v) => !v)}>
        <span>{title}</span>
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>
      {open && <div className="expander-body">{children}</div>}
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: string[];
  active: string;
  onChange: (tab: string) => void;
}) {
  return (
    <div className="tabs-bar" role="tablist">
      {tabs.map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          aria-selected={active === t}
          className={`tab-btn ${active === t ? 'active' : ''}`}
          onClick={() => onChange(t)}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

export function DataTableView({
  columns,
  rows,
  title,
  maxDisplayRows = 500,
  groupedHeaders,
}: {
  columns: string[];
  rows: Record<string, unknown>[];
  title?: string;
  maxDisplayRows?: number;
  groupedHeaders?: Array<{ label: string; colSpan: number; color?: string }>;
}) {
  const [fullscreen, setFullscreen] = useState(false);
  const shown = rows.slice(0, maxDisplayRows);

  const renderTable = () => (
    <table className="data-table">
      <thead>
        {groupedHeaders && (
          <tr>
            {groupedHeaders.map((g, idx) => (
              <th
                key={idx}
                colSpan={g.colSpan}
                style={{
                  textAlign: 'center',
                  background: g.color || '#1f2636',
                  color: '#fff',
                }}
              >
                {g.label}
              </th>
            ))}
          </tr>
        )}
        <tr>
          {columns.map((c, idx) => (
            <th key={`${c}-${idx}`}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {shown.length === 0 ? (
          <tr>
            <td colSpan={Math.max(columns.length, 1)} style={{ textAlign: 'center', color: '#9ca3af', padding: 20 }}>
              No rows to display
            </td>
          </tr>
        ) : (
          shown.map((r, rIdx) => {
            const isTotal = r.Branch === 'Overall Total' || r['__isTotal'] === true;
            return (
              <tr key={rIdx} className={isTotal ? 'total-row' : undefined}>
                {columns.map((c, cIdx) => (
                  <td key={`${c}-${cIdx}`}>{String(r[c] ?? '')}</td>
                ))}
              </tr>
            );
          })
        )}
      </tbody>
    </table>
  );

  return (
    <>
      <div className="table-card">
        <div className="table-toolbar">
          <span>
            {title ? `${title} — ` : ''}
            Showing {shown.length.toLocaleString()} of {rows.length.toLocaleString()} row(s)
          </span>
          <button
            type="button"
            className="btn"
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={() => setFullscreen(true)}
            title="Full Screen View"
          >
            <Maximize2 size={13} /> Full Screen
          </button>
        </div>
        <div className="table-scroll">{renderTable()}</div>
      </div>

      {fullscreen && (
        <div className="modal-overlay" onClick={() => setFullscreen(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>{title || 'Data Table Full Screen'} ({rows.length.toLocaleString()} rows)</strong>
              <button type="button" className="btn" onClick={() => setFullscreen(false)}>
                <X size={15} /> Close
              </button>
            </div>
            <div className="modal-body">{renderTable()}</div>
          </div>
        </div>
      )}
    </>
  );
}
