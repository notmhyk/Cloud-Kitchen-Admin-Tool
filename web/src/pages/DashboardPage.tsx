import React from 'react';
import { AlertBox, MetricCard } from '../components/UiPrimitives';

export function DashboardPage() {
  return (
    <div>
      <h1 className="page-title">CloudKitchen Admin Tool Dashboard</h1>
      <p className="page-subtitle">
        Welcome to <strong>CloudKitchen Admin Tool</strong> — your central hub for Grab and FoodPanda sales analytics and report generation.
      </p>

      <hr className="divider" />

      <h2 className="section-title">Quick Overview</h2>
      <div className="grid-4">
        <MetricCard label="Supported Platforms" value="2" delta="Grab & FoodPanda" />
        <MetricCard label="Report Types" value="Weekly Pivots" delta="Sales & Orders" />
        <MetricCard label="Data Processing" value="Automated" delta="Instant Parsing" />
        <MetricCard label="System Status" value="Active" delta="Ready" />
      </div>

      <hr className="divider" />

      <h2 className="section-title">Key Features</h2>
      <div className="grid-3">
        <div>
          <img src="/images/grab.jpg" alt="Grab" width={42} style={{ borderRadius: 6, marginBottom: 6 }} />
          <AlertBox variant="info">
            <h3>Grab CSV Reports</h3>
            <ul>
              <li><strong>Automatic Date Detection</strong>: Flexibly parses timestamps.</li>
              <li><strong>Merchant Aggregation</strong>: Instant weekly totals for sales &amp; orders.</li>
              <li><strong>Raw Data Preview</strong>: Inspect original CSV data easily.</li>
            </ul>
          </AlertBox>
        </div>

        <div>
          <img src="/images/foodpanda.jpg" alt="FoodPanda" width={42} style={{ borderRadius: 6, marginBottom: 6 }} />
          <AlertBox variant="success">
            <h3>FoodPanda CSV Reports</h3>
            <ul>
              <li><strong>Outlet Breakdown</strong>: Groups sales and order counts per outlet.</li>
              <li><strong>Smart Column Detection</strong>: Auto-detects net sales &amp; order numbers.</li>
              <li><strong>Structured Pivot Tables</strong>: Detailed metrics sorted by total sales.</li>
            </ul>
          </AlertBox>
        </div>

        <div>
          <div style={{ height: 48 }} />
          <AlertBox variant="warning">
            <h3>Image Extractor &amp; Renamer</h3>
            <ul>
              <li><strong>Filename Extractor</strong>: Instant extraction of exact dish names without format extensions.</li>
              <li><strong>1-Click Copy &amp; Multi-Export</strong>: Download as TXT, CSV, Excel, or copy directly.</li>
              <li><strong>Suffix Switcher</strong>: Quickly change <code>- Sharing</code> ↔ <code>- Solo</code> &amp; batch rename.</li>
            </ul>
          </AlertBox>
        </div>
      </div>

      <hr className="divider" />

      <h3 className="section-title">Ready to create a report?</h3>
      <p className="page-subtitle">
        Select <strong>Create Report</strong> from the sidebar navigation menu to upload your CSV file and generate reports.
      </p>
    </div>
  );
}
