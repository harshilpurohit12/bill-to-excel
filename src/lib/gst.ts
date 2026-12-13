export interface BillData {
  supplier_name: string | null;
  gstin: string | null;
  invoice_no: string | null;
  invoice_date: string | null;
  taxable_amount: number | null;
  cgst: number | null;
  sgst: number | null;
  igst: number | null;
  other_charges: number | null;
  round_off: number | null;
  total: number | null;
}

export interface SavedBill extends BillData {
  id: string;
  warningsConfirmed: boolean;
  warnings: string[];
  createdAt: string;
}

export interface ValidationResult {
  errors: string[];
  warnings: string[];
  isValid: boolean;
}

export const EMPTY_BILL: BillData = {
  supplier_name: null,
  gstin: null,
  invoice_no: null,
  invoice_date: null,
  taxable_amount: null,
  cgst: null,
  sgst: null,
  igst: null,
  other_charges: null,
  round_off: null,
  total: null,
};

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const VALID_STATE_CODES = new Set<string>([
  ...Array.from({ length: 38 }, (_, i) => String(i + 1).padStart(2, '0')),
  '97',
  '99',
]);

export function isValidGstin(gstin: string | null): boolean {
  if (!gstin) return false;
  const normalized = gstin.replace(/\s+/g, '').toUpperCase();
  if (!GSTIN_REGEX.test(normalized)) return false;
  return VALID_STATE_CODES.has(normalized.slice(0, 2));
}

export function isValidIsoDate(dateStr: string | null): boolean {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return false;
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function normalizeBill(bill: BillData): BillData {
  const cleanStr = (val: string | null): string | null => {
    if (val === null || val === undefined) return null;
    const trimmed = val.trim();
    if (!trimmed || ['null', 'none', 'n/a', 'na', 'unreadable'].includes(trimmed.toLowerCase())) {
      return null;
    }
    return trimmed;
  };

  const cleanNum = (val: number | null): number | null => {
    if (val === null || val === undefined || Number.isNaN(val)) return null;
    return Math.round(val * 100) / 100;
  };

  const gstinRaw = cleanStr(bill.gstin);

  return {
    supplier_name: cleanStr(bill.supplier_name),
    gstin: gstinRaw ? gstinRaw.replace(/\s+/g, '').toUpperCase() : null,
    invoice_no: cleanStr(bill.invoice_no),
    invoice_date: cleanStr(bill.invoice_date),
    taxable_amount: cleanNum(bill.taxable_amount),
    cgst: cleanNum(bill.cgst),
    sgst: cleanNum(bill.sgst),
    igst: cleanNum(bill.igst),
    other_charges: cleanNum(bill.other_charges),
    round_off: cleanNum(bill.round_off),
    total: cleanNum(bill.total),
  };
}

export function findDuplicateBill(bill: BillData, existingBills: SavedBill[]): SavedBill | undefined {
  if (!bill.gstin || !bill.invoice_no || !bill.invoice_date) return undefined;
  const normGstin = bill.gstin.replace(/\s+/g, '').toUpperCase();
  const normInv = bill.invoice_no.trim().toUpperCase();
  const normDate = bill.invoice_date.trim();

  return existingBills.find(
    (b) =>
      (b.gstin ?? '').replace(/\s+/g, '').toUpperCase() === normGstin &&
      (b.invoice_no ?? '').trim().toUpperCase() === normInv &&
      (b.invoice_date ?? '').trim() === normDate
  );
}

export function validateBill(bill: BillData, existingBills: SavedBill[] = []): ValidationResult {
  const normalized = normalizeBill(bill);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!normalized.supplier_name) errors.push('Supplier name is required.');
  if (!normalized.gstin) errors.push('Seller GSTIN is required.');
  if (!normalized.invoice_no) errors.push('Invoice number is required.');
  if (!normalized.invoice_date) errors.push('Invoice date is required.');
  if (normalized.total === null) errors.push('Total amount is required.');

  if (normalized.gstin && !isValidGstin(normalized.gstin)) {
    errors.push(`Invalid GSTIN format "${normalized.gstin}". Expected 15-character Indian GSTIN.`);
  }

  if (normalized.invoice_date && !isValidIsoDate(normalized.invoice_date)) {
    errors.push(`Invalid invoice date "${normalized.invoice_date}". Expected YYYY-MM-DD.`);
  }

  if (errors.length === 0) {
    const dup = findDuplicateBill(normalized, existingBills);
    if (dup) {
      errors.push(
        `Duplicate bill detected: ${dup.gstin} / ${dup.invoice_no} / ${dup.invoice_date} is already saved.`
      );
    }
  }

  const cgst = normalized.cgst ?? 0;
  const sgst = normalized.sgst ?? 0;
  const igst = normalized.igst ?? 0;

  if (
    cgst < 0 ||
    sgst < 0 ||
    igst < 0 ||
    (normalized.taxable_amount !== null && normalized.taxable_amount < 0)
  ) {
    warnings.push('Taxable amount and GST tax fields should not be negative.');
  }

  if ((cgst > 0 || sgst > 0) && Math.abs(cgst - sgst) > 0.01) {
    warnings.push(`CGST (₹${cgst.toFixed(2)}) and SGST (₹${sgst.toFixed(2)}) should be equal.`);
  }

  if (igst > 0 && (cgst > 0 || sgst > 0)) {
    warnings.push('IGST cannot be combined with CGST or SGST on the same invoice.');
  }

  if (normalized.total !== null) {
    if (normalized.taxable_amount === null) {
      warnings.push('Taxable amount is missing, so GST total math could not be verified.');
    } else {
      const expected =
        normalized.taxable_amount +
        cgst +
        sgst +
        igst +
        (normalized.other_charges ?? 0) +
        (normalized.round_off ?? 0);
      const diff = Math.abs(expected - normalized.total);
      if (diff > 1.0) {
        warnings.push(
          `Total mismatch: taxable + taxes + other charges + round off = ₹${expected.toFixed(
            2
          )}, but total is ₹${normalized.total.toFixed(2)} (difference ₹${diff.toFixed(2)} > ₹1.00).`
        );
      }
    }
  }

  return {
    errors,
    warnings,
    isValid: errors.length === 0,
  };
}

export interface PreparedImageResult {
  base64: string;
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
}

/**
 * Browser-side EXIF-aware orientation correction + proportional resize to max 2000px.
 * Uses createImageBitmap({ imageOrientation: 'from-image' }) when supported so EXIF rotation
 * is normalized cleanly into upright JPEG pixels before Vision AI extraction.
 */
export async function prepareBillImage(file: File, maxEdge = 2000): Promise<PreparedImageResult> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bitmap = null;
  }

  let origW = 0;
  let origH = 0;
  let drawSource: CanvasImageSource;

  if (bitmap) {
    origW = bitmap.width;
    origH = bitmap.height;
    drawSource = bitmap;
  } else {
    const imgUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode image file.'));
        el.src = imgUrl;
      });
      origW = img.naturalWidth;
      origH = img.naturalHeight;
      drawSource = img;
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  }

  const longest = Math.max(origW, origH);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  const targetW = Math.max(1, Math.round(origW * scale));
  const targetH = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (bitmap) bitmap.close();
    throw new Error('Could not acquire 2D canvas context.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(drawSource, 0, 0, targetW, targetH);

  if (bitmap) bitmap.close();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  const base64 = dataUrl.split(',')[1] ?? '';

  return {
    base64,
    dataUrl,
    mimeType: 'image/jpeg',
    width: targetW,
    height: targetH,
    originalWidth: origW,
    originalHeight: origH,
  };
}

export async function generateSampleGstBillFile(): Promise<File> {
  const width = 920;
  const height = 1180;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to create canvas for sample GST bill.');

  // Clean paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Outer invoice border
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, width - 72, height - 72);

  // Header
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('TAX INVOICE', width / 2, 86);

  ctx.font = 'bold 24px sans-serif';
  ctx.fillText('SHREE GANESH TRADERS', width / 2, 128);

  ctx.font = '16px sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText('Shop 14, Kalbadevi Commercial Complex, Mumbai, Maharashtra - 400002', width / 2, 156);
  ctx.font = 'bold 17px monospace';
  ctx.fillStyle = '#0F172A';
  ctx.fillText('GSTIN: 27AABCU9603R1ZM   |   State Code: 27 (Maharashtra)', width / 2, 186);

  // Horizontal divider
  ctx.beginPath();
  ctx.moveTo(36, 210);
  ctx.lineTo(width - 36, 210);
  ctx.stroke();

  // Buyer & Invoice Meta split
  ctx.textAlign = 'left';
  ctx.fillStyle = '#475569';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('BILLED TO (BUYER):', 56, 244);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 17px sans-serif';
  ctx.fillText('Patel Electronics Pvt. Ltd.', 56, 270);
  ctx.font = '15px sans-serif';
  ctx.fillText('Plot 22, MIDC Andheri East, Mumbai - 400093', 56, 294);
  ctx.font = '15px monospace';
  ctx.fillText('Buyer GSTIN: 27AAACP1234F1Z5', 56, 320);

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('INVOICE DETAILS:', 520, 244);
  ctx.fillStyle = '#0F172A';
  ctx.font = '16px monospace';
  ctx.fillText('Invoice No   : SGT/2026/1042', 520, 272);
  ctx.fillText('Invoice Date : 15/03/2026', 520, 300);
  ctx.fillText('Place Supply : Mumbai (27)', 520, 328);

  // Table header
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(36, 360, width - 72, 42);
  ctx.strokeRect(36, 360, width - 72, 42);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 15px sans-serif';
  ctx.fillText('Sr.', 52, 387);
  ctx.fillText('Description of Goods', 100, 387);
  ctx.fillText('HSN', 430, 387);
  ctx.fillText('Qty', 530, 387);
  ctx.textAlign = 'right';
  ctx.fillText('Rate (₹)', 710, 387);
  ctx.fillText('Amount (₹)', 864, 387);

  // Line items
  const items = [
    ['1', 'Finolex Copper Wire Roll (90m)', '8544', '5 Nos', '1,400.00', '7,000.00'],
    ['2', 'Havells 8-Way MCB Distribution Box', '8537', '2 Nos', '1,500.00', '3,000.00'],
  ];
  let y = 442;
  ctx.font = '16px sans-serif';
  for (const row of items) {
    ctx.textAlign = 'left';
    ctx.fillText(row[0], 56, y);
    ctx.fillText(row[1], 100, y);
    ctx.font = '15px monospace';
    ctx.fillText(row[2], 430, y);
    ctx.fillText(row[3], 530, y);
    ctx.textAlign = 'right';
    ctx.fillText(row[4], 710, y);
    ctx.fillText(row[5], 864, y);
    ctx.font = '16px sans-serif';
    y += 48;
  }

  // Divider before totals
  ctx.beginPath();
  ctx.moveTo(36, 620);
  ctx.lineTo(width - 36, 620);
  ctx.stroke();

  // Summary block
  const summaryRows: Array<[string, string, boolean]> = [
    ['Taxable Amount', '10,000.00', false],
    ['Add: CGST @ 9%', '900.00', false],
    ['Add: SGST @ 9%', '900.00', false],
    ['Add: Freight / Other Charges', '250.00', false],
    ['Round Off', '-0.40', false],
    ['Grand Total (INR)', '₹ 12,049.60', true],
  ];

  let sy = 670;
  for (const [label, val, bold] of summaryRows) {
    if (bold) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(460, sy - 30, width - 516, 46);
      ctx.strokeRect(460, sy - 30, width - 516, 46);
    }
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'left';
    ctx.font = bold ? 'bold 19px sans-serif' : '16px sans-serif';
    ctx.fillText(label, 476, sy);
    ctx.textAlign = 'right';
    ctx.font = bold ? 'bold 20px monospace' : '17px monospace';
    ctx.fillText(val, 864, sy);
    sy += 48;
  }

  ctx.textAlign = 'left';
  ctx.font = '14px sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('Amount in Words: Twelve Thousand Forty Nine Rupees and Sixty Paise Only', 56, 985);
  ctx.fillText('For SHREE GANESH TRADERS', 630, 1065);
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('Authorised Signatory', 655, 1110);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to generate sample JPEG.'))),
      'image/jpeg',
      0.92
    );
  });

  return new File([blob], 'sample_indian_gst_bill.jpg', { type: 'image/jpeg' });
}
