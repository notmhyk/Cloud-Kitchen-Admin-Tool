"""Download image URLs from an Excel sheet and save them as PNG files.

Usage:
  python url_to_png.py [excel-file] [output-dir]

Example:
  python url_to_png.py urlToPng.xlsx images
  python url_to_png.py

When run without arguments, it uses:
  urlToPng.xlsx
  images/

Requirements:
  pip install pandas requests pillow
"""

from __future__ import annotations

import os
import re
import sys
from io import BytesIO
from pathlib import Path

import pandas as pd
import requests
from PIL import Image

INVALID_FILENAME_CHARS = r"<>:\\|\?\*/"
INVALID_FILENAME_PATTERN = re.compile(r'[<>:"/\\|?*]')


def sanitize_filename(name: str) -> str:
    trimmed = name.strip().rstrip(". ")
    sanitized = INVALID_FILENAME_PATTERN.sub("_", trimmed)
    return sanitized or "untitled"


def find_columns(columns: pd.Index) -> tuple[str, str]:
    normalized = [str(col).strip().lower() for col in columns]
    name_col = None
    photo_col = None

    for col, lower in zip(columns, normalized):
        if lower in {"itemname", "item name", "item_name", "name", "title"}:
            name_col = str(col)
        if lower in {"url", "photo1", "photo 1", "image", "image url", "photo"}:
            photo_col = str(col)
            break

    if name_col is None or photo_col is None:
        if len(columns) >= 2:
            print("Warning: couldn't detect headers, using the first two columns as Itemname and URL.")
            return str(columns[0]), str(columns[1])

    if name_col is None:
        raise ValueError("Could not find the Itemname column. Use header 'Itemname'.")
    if photo_col is None:
        raise ValueError("Could not find the URL column. Use header 'URL'.")

    return name_col, photo_col


def load_sheet(excel_path: Path) -> pd.DataFrame:
    if excel_path.suffix.lower() in {".xls", ".xlsx", ".xlsm", ".xlsb"}:
        df = pd.read_excel(excel_path)
    elif excel_path.suffix.lower() == ".csv":
        df = pd.read_csv(excel_path)
    else:
        df = pd.read_excel(excel_path)

    if df.empty:
        raise ValueError(f"The file '{excel_path}' contains no rows.")
    return df


def download_image(url: str) -> bytes:
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    }
    response = requests.get(url, headers=headers, timeout=30)
    response.raise_for_status()
    return response.content


def save_png(image_bytes: bytes, output_path: Path) -> None:
    try:
        with Image.open(BytesIO(image_bytes)) as img:
            if img.mode in {"RGBA", "RGB", "P", "L"}:
                png_image = img.convert("RGBA")
            else:
                png_image = img.convert("RGBA")
            png_image.save(output_path, format="PNG")
    except Exception as exc:
        raise RuntimeError(f"Unable to decode image data: {exc}") from exc


def ensure_unique_path(base_path: Path) -> Path:
    if not base_path.exists():
        return base_path

    stem = base_path.stem
    suffix = base_path.suffix
    counter = 1

    while True:
        candidate = base_path.with_name(f"{stem}_{counter}{suffix}")
        if not candidate.exists():
            return candidate
        counter += 1


def main() -> int:
    if len(sys.argv) == 1:
        excel_path = Path("urlToPng.xlsx")
        output_dir = Path("images")
    elif len(sys.argv) == 2:
        excel_path = Path(sys.argv[1])
        output_dir = Path("images")
    elif len(sys.argv) == 3:
        excel_path = Path(sys.argv[1])
        output_dir = Path(sys.argv[2])
    else:
        print(__doc__)
        return 1

    output_dir.mkdir(parents=True, exist_ok=True)

    if not excel_path.exists():
        print(f"Excel file not found: {excel_path}")
        return 1

    df = load_sheet(excel_path)
    name_col, photo_col = find_columns(df.columns)

    saved_col = "Saved Filename"
    if saved_col not in df.columns:
        df.insert(2, saved_col, "")
    else:
        df[saved_col] = ""

    total = 0
    downloaded = 0
    errors = 0

    seen_names: dict[str, int] = {}

    for index, row in df.iterrows():
        total += 1
        item_name = str(row.get(name_col, "")).strip()
        photo_url = str(row.get(photo_col, "")).strip()

        if not item_name:
            print(f"Row {index + 1}: missing item name, skipping.")
            errors += 1
            continue
        if not photo_url or photo_url.lower() in {"nan", "none", ""}:
            print(f"Row {index + 1}: no photo URL for '{item_name}', skipping.")
            errors += 1
            continue

        filename = sanitize_filename(item_name)
        if filename in seen_names:
            seen_names[filename] += 1
            filename = f"{filename}_{seen_names[filename]}"
        else:
            seen_names[filename] = 1

        output_path = output_dir / f"{filename}.png"
        output_path = ensure_unique_path(output_path)

        try:
            image_bytes = download_image(photo_url)
            save_png(image_bytes, output_path)
            print(f"Saved: {output_path}")
            df.at[index, saved_col] = output_path.name
            downloaded += 1
        except Exception as exc:
            print(f"Row {index + 1}: failed to save '{item_name}' from {photo_url} -> {exc}")
            df.at[index, saved_col] = ""
            errors += 1

    print("\nSummary:")
    print(f"  rows processed: {total}")
    print(f"  saved images:   {downloaded}")
    print(f"  errors:         {errors}")
    print(f"  output folder:  {output_dir.resolve()}")

    df.to_excel(excel_path, index=False)
    print(f"Updated Excel file: {excel_path.resolve()}")

    return 0 if downloaded > 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
