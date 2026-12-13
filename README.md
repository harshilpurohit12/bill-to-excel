# Bill se Excel (Indian GST Bill -> Excel)

Python + Streamlit tool that extracts Indian GST bill data from JPG/PNG photos, verifies GST rules, prevents duplicates in SQLite, and exports a formula-safe Excel workbook (`.xlsx`).

Built to run cleanly in **Chromebook Linux (Crostini)** as well as standard Linux/macOS/Windows environments.

## Setup on Chromebook Linux

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Set either `GEMINI_API_KEY` (preferred when set) or `ANTHROPIC_API_KEY`:

```bash
export GEMINI_API_KEY="your-gemini-key"
# Optional model override:
export GEMINI_MODEL="gemini-2.5-flash"

# Or fallback to Anthropic Claude when GEMINI_API_KEY is unset:
export ANTHROPIC_API_KEY="your-anthropic-key"
export ANTHROPIC_MODEL="claude-sonnet-4-20250514"
```

## Run the App

```bash
streamlit run app.py
```

## Run Tests (with fake/mocked API responses)

```bash
pytest -v
```

## Safety & GST Validation Rules

- **Image normalization**: Fixes EXIF rotation and downscales images so the longest edge is `<= 2000px`.
- **No guessing**: Unreadable or missing values stay `null` (`None`).
- **Prompt-injection defense**: Bill text is treated strictly as untrusted data, never instructions.
- **GST checks**:
  - Required: `supplier_name`, `gstin`, `invoice_no`, `invoice_date` (`YYYY-MM-DD`), `total`.
  - Valid 15-character Indian GSTIN format.
  - Duplicate check on `(gstin, invoice_no, invoice_date)`.
  - Warnings when `taxable_amount + cgst + sgst + igst + other_charges + round_off` differs from `total` by more than `₹1.00`, when `cgst != sgst`, or when `igst` appears alongside `cgst`/`sgst`.
  - Warnings require explicit user confirmation before saving to SQLite.
- **Excel formula safety**: Any text beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` is escaped with a leading `'` and forced to string cell type so Excel never evaluates bill text as a formula.
