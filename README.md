# Cloud Kitchen Admin Tool

![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?style=for-the-badge&logo=python&logoColor=white)
![Streamlit](https://img.shields.io/badge/Streamlit-1.61%2B-FF4B4B?style=for-the-badge&logo=streamlit&logoColor=white)
![Pandas](https://img.shields.io/badge/Pandas-3.0%2B-150458?style=for-the-badge&logo=pandas&logoColor=white)
![OpenPyXL](https://img.shields.io/badge/OpenPyXL-Excel%20Export-217346?style=for-the-badge&logo=microsoftexcel&logoColor=white)
![Pillow](https://img.shields.io/badge/Pillow-Image%20Pipeline-3776AB?style=for-the-badge)

An all-in-one **operations, sales analytics, and menu asset management suite** built for multi-branch cloud kitchens operating across **GrabFood** and **Foodpanda**.

Designed to eliminate hours of repetitive spreadsheet reconciliation and manual menu-photo preparation, this Streamlit web application consolidates weekly financial reporting, branch mapping, menu onboarding, and batch image processing into a single workspace.

---

## Problem & Solution

Managing a multi-brand, multi-branch cloud kitchen involves handling inconsistent CSV exports from delivery platforms (different date formats, encodings, column names, and store naming variations) alongside hundreds of dish images that must meet strict platform resolution, file-size, and naming standards.

**Cloud Kitchen Admin Tool** automates both workflows end-to-end:
- **Financial & Sales Reporting:** Normalizes raw GrabFood and Foodpanda CSVs, maps stores to branches using a smart lookup engine, generates weekly/monthly pivot summaries, and exports formatted **Excel workbooks**, **CSVs**, and **standalone interactive HTML reports**.
- **Menu & Media Operations:** Maps raw menu sheets into platform upload templates, downloads dish photos from URLs, converts/compresses 25+ image formats (including HEIC/AVIF/WebP/JFIF), standardizes images to `540×540` px, and batch-extracts or renames dish filenames.

---

## Key Features

### 1. Multi-Platform Sales Report Generator (`createReport.py`)
- **GrabFood, Foodpanda & Combined Modes:** Process single or multiple CSV exports independently or side-by-side in a unified view.
- **Intelligent Date Parsing:** Automatically detects order/transaction date columns and disambiguates `DD/MM/YYYY`, `MM/DD/YYYY`, and ISO timestamps without manual formatting.
- **Smart Store-to-Branch Mapping:** Normalizes Unicode/BOM/dash artifacts and performs multi-tier matching (exact lookup → substring match → location keyword fallback) via `mapping/mapping proj.csv`.
- **Multi-Format Exports:**
  - Styled single-sheet **Excel (`.xlsx`)** workbooks with auto-fitted column widths
  - Consolidated **CSV** summaries
  - **Standalone Interactive HTML Reports** with embedded Base64 branding for sharing with stakeholders

### 2. CSV Explorer & Branch Lookup (`viewCsvData.py`)
- Auto-detects merchant/outlet and net sales/payout columns from arbitrary CSV exports.
- Runs live VLOOKUP-style branch mapping against Grab and Foodpanda outlet registries for quick auditing and data validation.

### 3. Menu Onboarding & Asset Packaging (`addNewMenu.py`)
- Maps uploaded menu CSVs onto standardized platform upload templates using normalized header matching and alias dictionaries.
- Automatically downloads linked dish photos, normalizes EXIF orientation and color profiles, saves optimized PNGs, and packages the template + images into a ready-to-upload **ZIP archive**.

### 4. Batch Image Processing Toolkit
- **Bulk Image Downloader (`imageDownloader.py`):** Auto-detects item name and photo URL columns from CSVs, sanitizes filenames for Windows/OS safety, converts downloads to optimized PNGs, and bundles them into a ZIP.
- **Universal Image Converter & Compressor (`imageConverter.py`):** Converts across 25+ formats (`PNG`, `JPG`, `JFIF`, `WEBP`, `HEIC`, `HEIF`, `AVIF`, `GIF`, `TIFF`, `BMP`, `PSD`, etc.) with EXIF auto-orientation, CMYK/alpha normalization, and target file-size compression.
- **Exact Pixel Resizer — 540×540 (`imagePixelConverter.py`):** Standardizes menu imagery to exact delivery-platform pixel dimensions (`540×540` default or custom) with canvas padding, background color selection, and Lanczos resampling.
- **Dish Filename Extractor & Batch Renamer (`imageRenamer.py`):** Extracts clean dish names from image filenames (exportable to TXT/CSV/Excel or 1-click copy) and batch-switches portion variants (`- Solo` ↔ `- Sharing`, custom suffix, or no suffix).

---

## Architecture Overview

```mermaid
flowchart LR
    A[Raw Grab / Foodpanda CSVs] --> B[Normalization & Date Disambiguation]
    M[mapping proj.csv] --> B
    B --> C[Weekly & Monthly Pivot Engine]
    C --> D1[Styled Excel .xlsx]
    C --> D2[Interactive HTML Report]
    C --> D3[Combined CSV]

    E[Menu CSVs & Raw Dish Photos] --> F[Image & Menu Pipeline]
    F --> G1[URL Downloader + ZIP Packager]
    F --> G2[Format Converter & Compressor]
    F --> G3[540x540 Pixel Standardizer]
    F --> G4[Filename Extractor & Batch Renamer]
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Language** | Python 3.10+ |
| **Web UI Framework** | Streamlit (multi-page sidebar architecture + custom CSS styling) |
| **Data Processing** | Pandas, OpenPyXL, Unicode/Regex normalization |
| **Image Pipeline** | Pillow (`PIL`), `pillow-heif` (HEIC/HEIF/AVIF support), Requests |
| **Packaging & Desktop Launch** | Windows `.bat` launcher, PowerShell shortcut helper |

---

## Project Structure

```text
Cloud-Kitchen-Admin-Tool/
├── app.py                      # Main Streamlit entry point & sidebar navigation router
├── dashboard.py                # Executive overview dashboard
├── createReport.py             # Grab/Foodpanda CSV parser, pivot engine & Excel/HTML/CSV exporters
├── viewCsvData.py              # CSV viewer with VLOOKUP branch mapping & column auto-detection
├── addNewMenu.py               # Menu template mapper, photo fetcher & ZIP packager
├── imageDownloader.py          # Bulk CSV URL-to-PNG image downloader
├── imageConverter.py           # Multi-format image converter & size-targeted compressor
├── imagePixelConverter.py      # 540x540 px menu image resizer & canvas padder
├── imageRenamer.py             # Dish filename extractor & Solo/Sharing batch renamer
├── style.py                    # Custom Streamlit UI styling
├── mapping/
│   └── mapping proj.csv        # Grab merchant & Foodpanda outlet-to-branch lookup table
├── newmenu/                    # Menu onboarding template workspace
├── urlToImage/                 # Standalone Excel URL-to-PNG utility
├── images/                     # Brand & platform icons
├── .streamlit/                 # Streamlit server configuration
├── requirements.txt            # Python dependencies
└── run_app.bat                 # One-click Windows launcher
```

---

## Quick Start

### 1. Clone the Repository
```bash
git clone https://github.com/notmhyk/Cloud-Kitchen-Admin-Tool.git
cd Cloud-Kitchen-Admin-Tool
```

### 2. Create a Virtual Environment & Install Dependencies
```bash
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
```

### 3. Run the Application
```bash
streamlit run app.py
```
On Windows, you can also double-click **`run_app.bat`** to launch directly using the local virtual environment.

---

## Engineering Highlights
- **Resilient CSV Ingestion:** Handles inconsistent third-party exports (mixed `DD/MM` vs `MM/DD` dates, UTF-8 BOMs, non-breaking spaces, special Unicode dashes, and varying header names) without breaking downstream pivots.
- **Zero-Install Report Sharing:** Embeds charts/tables and Base64 assets into a single self-contained HTML file so non-technical managers can inspect monthly and branch-level performance in any browser.
- **Production-Safe Image Normalization:** Automatically corrects mobile EXIF rotations, converts CMYK/paletted/transparent sources cleanly, and supports modern iPhone `HEIC`/`HEIF` and `AVIF` uploads out of the box.
