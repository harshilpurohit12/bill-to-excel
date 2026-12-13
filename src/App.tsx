import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BillData,
  EMPTY_BILL,
  PreparedImageResult,
  SavedBill,
  generateSampleGstBillFile,
  normalizeBill,
  prepareBillImage,
  validateBill,
} from './lib/gst';

type ActiveTab = 'capture' | 'ledger' | 'kit';

interface KitFile {
  name: string;
  content: string;
}

const STORAGE_KEY = 'bill_se_excel_ledger_v1';

function formatInr(val: number | null): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function toInputValue(val: number | null): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '';
  return String(val);
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('capture');
  const [bills, setBills] = useState<SavedBill[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [preparedImage, setPreparedImage] = useState<PreparedImageResult | null>(null);
  const [billForm, setBillForm] = useState<BillData>(EMPTY_BILL);
  const [isPreparingImage, setIsPreparingImage] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [extractMeta, setExtractMeta] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [confirmWarnings, setConfirmWarnings] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [kitFiles, setKitFiles] = useState<KitFile[]>([]);
  const [selectedKitFile, setSelectedKitFile] = useState<string>('core.py');
  const [copiedFile, setCopiedFile] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(bills));
    } catch {
      // Ignore storage quota errors
    }
  }, [bills]);

  useEffect(() => {
    if (activeTab === 'kit' && kitFiles.length === 0) {
      fetch('/api/kit')
        .then((res) => res.json())
        .then((data: { files?: KitFile[] }) => {
          if (Array.isArray(data.files)) {
            setKitFiles(data.files);
            if (data.files.length > 0) {
              setSelectedKitFile(data.files[0].name);
            }
          }
        })
        .catch(() => {
          // Keep empty state cleanly
        });
    }
  }, [activeTab, kitFiles.length]);

  const validation = useMemo(() => validateBill(billForm, bills), [billForm, bills]);

  const filteredBills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bills;
    return bills.filter(
      (b) =>
        (b.supplier_name ?? '').toLowerCase().includes(q) ||
        (b.gstin ?? '').toLowerCase().includes(q) ||
        (b.invoice_no ?? '').toLowerCase().includes(q) ||
        (b.invoice_date ?? '').toLowerCase().includes(q)
    );
  }, [bills, searchQuery]);

  const ledgerTotals = useMemo(() => {
    return filteredBills.reduce(
      (acc, b) => {
        acc.taxable += b.taxable_amount ?? 0;
        acc.gst += (b.cgst ?? 0) + (b.sgst ?? 0) + (b.igst ?? 0);
        acc.total += b.total ?? 0;
        return acc;
      },
      { taxable: 0, gst: 0, total: 0 }
    );
  }, [filteredBills]);

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    setExtractError(null);
    setSaveFeedback(null);
    setIsPreparingImage(true);
    try {
      const prepared = await prepareBillImage(file, 2000);
      setPreparedImage(prepared);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Unable to read selected image.');
    } finally {
      setIsPreparingImage(false);
    }
  }

  async function handleLoadSampleBill() {
    const file = await generateSampleGstBillFile();
    await handleFileSelected(file);
  }

  async function handleDownloadSampleBill() {
    const file = await generateSampleGstBillFile();
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleExtract() {
    if (!preparedImage) return;
    setIsExtracting(true);
    setExtractError(null);
    setSaveFeedback(null);
    setConfirmWarnings(false);
    try {
      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: preparedImage.base64,
          mimeType: preparedImage.mimeType,
        }),
      });
      const data = (await res.json()) as {
        bill?: BillData;
        provider?: string;
        model?: string;
        error?: string;
      };
      if (!res.ok || !data.bill) {
        throw new Error(data.error || 'Extraction failed.');
      }
      setBillForm(normalizeBill(data.bill));
      setExtractMeta(
        data.provider && data.model ? `${data.provider} · ${data.model}` : 'Vision AI'
      );
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Extraction failed.');
    } finally {
      setIsExtracting(false);
    }
  }

  function updateTextField(key: 'supplier_name' | 'gstin' | 'invoice_no' | 'invoice_date', val: string) {
    setSaveFeedback(null);
    setBillForm((prev) => ({
      ...prev,
      [key]: val === '' ? null : val,
    }));
  }

  function updateNumberField(
    key: 'taxable_amount' | 'cgst' | 'sgst' | 'igst' | 'other_charges' | 'round_off' | 'total',
    raw: string
  ) {
    setSaveFeedback(null);
    const trimmed = raw.trim();
    if (trimmed === '') {
      setBillForm((prev) => ({ ...prev, [key]: null }));
      return;
    }
    const num = Number(trimmed);
    if (!Number.isNaN(num)) {
      setBillForm((prev) => ({ ...prev, [key]: num }));
    }
  }

  function handleSaveBill(e: React.FormEvent) {
    e.preventDefault();
    setSaveFeedback(null);
    if (!validation.isValid) return;
    if (validation.warnings.length > 0 && !confirmWarnings) return;

    const normalized = normalizeBill(billForm);
    const newRecord: SavedBill = {
      ...normalized,
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      warningsConfirmed: validation.warnings.length > 0,
      warnings: validation.warnings,
      createdAt: new Date().toISOString(),
    };

    setBills((prev) => [newRecord, ...prev]);
    setSaveFeedback(`Saved invoice ${normalized.invoice_no ?? ''} to ledger.`);
    setConfirmWarnings(false);
  }

  function handleClearWorkspace() {
    setPreparedImage(null);
    setBillForm(EMPTY_BILL);
    setExtractMeta(null);
    setExtractError(null);
    setSaveFeedback(null);
    setConfirmWarnings(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  function handleDeleteBill(id: string) {
    setBills((prev) => prev.filter((b) => b.id !== id));
  }

  async function handleExportExcel() {
    if (bills.length === 0) return;
    setIsExporting(true);
    try {
      const res = await fetch('/api/export-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bills }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || 'Excel export failed.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gst_bills_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setIsExporting(false);
    }
  }

  function handleDownloadKitFile(file: KitFile) {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name.split('/').pop() || file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCopyKitFile(file: KitFile) {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopiedFile(file.name);
      setTimeout(() => setCopiedFile(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  const activeKitFile = kitFiles.find((f) => f.name === selectedKitFile) ?? kitFiles[0];
  const saveDisabled =
    !validation.isValid || (validation.warnings.length > 0 && !confirmWarnings);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar: strict 3-zone contract */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#capture"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('capture');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Bill se Excel
          </a>

          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('capture')}
              className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'capture'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Capture & Verify
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'ledger'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Saved Ledger ({bills.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('kit')}
              className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'kit'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Chromebook Kit
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={bills.length === 0 || isExporting}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              <span>Export Excel</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-6 py-8">
        {activeTab === 'capture' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  GST Bill Verification Workspace
                </h1>
                <p className="text-sm text-slate-500 mt-1">
                  Upload a JPG or PNG Indian GST bill. Images are EXIF-corrected and scaled to 2000px max before extraction.
                </p>
              </div>
              <div className="text-xs text-slate-500 flex items-center gap-2 whitespace-nowrap shrink-0">
                <span>English / Hindi / Marathi</span>
                <span aria-hidden="true">·</span>
                <span>Null on unreadable</span>
                <span aria-hidden="true">·</span>
                <span>Formula-safe export</span>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Image Upload & Normalized Preview */}
              <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">
                    1. Bill Photo
                  </h2>
                  {preparedImage && (
                    <button
                      type="button"
                      onClick={handleClearWorkspace}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                  className="hidden"
                  onChange={(e) => handleFileSelected(e.target.files?.[0])}
                />

                {!preparedImage ? (
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full min-h-[260px] border border-dashed border-slate-300 rounded-lg bg-slate-50/70 hover:bg-slate-100/70 transition-colors flex flex-col items-center justify-center px-6 py-10 text-center cursor-pointer"
                    >
                      {isPreparingImage ? (
                        <Loader2 className="w-6 h-6 text-slate-600 animate-spin mb-3" />
                      ) : (
                        <Upload className="w-6 h-6 text-slate-600 mb-3" />
                      )}
                      <span className="text-sm font-semibold text-slate-900">
                        {isPreparingImage ? 'Normalizing photo...' : 'Choose JPG or PNG bill photo'}
                      </span>
                      <span className="text-xs text-slate-500 mt-1 max-w-xs">
                        EXIF orientation is automatically straightened and resized to at most 2000px.
                      </span>
                    </button>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleLoadSampleBill}
                        className="flex-1 px-3 py-2 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Try Sample GST Bill
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadSampleBill}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Sample JPG</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-100">
                      <img
                        src={preparedImage.dataUrl}
                        alt="Normalized GST bill preview"
                        className="w-full max-h-[420px] object-contain mx-auto"
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-mono-tabular">
                        {preparedImage.width} × {preparedImage.height} px
                      </span>
                      <span>
                        Original {preparedImage.originalWidth} × {preparedImage.originalHeight} px · JPEG
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleExtract}
                        disabled={isExtracting}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {isExtracting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Extracting fields...</span>
                          </>
                        ) : (
                          <span>Extract Bill Data</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Replace
                      </button>
                    </div>
                  </div>
                )}

                {extractError && (
                  <div className="p-3.5 rounded-lg border border-red-200 bg-red-50/70 text-xs text-red-800 flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{extractError}</span>
                  </div>
                )}
              </section>

              {/* Right Column: Editable Verification Form + GST Checks */}
              <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-sm font-semibold text-slate-900">
                    2. Verify & Edit Extracted Fields
                  </h2>
                  {extractMeta && (
                    <span className="text-xs text-slate-500 font-mono-tabular">
                      Extracted via {extractMeta}
                    </span>
                  )}
                </div>

                <form onSubmit={handleSaveBill} className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-600 mb-1.5">
                        Supplier Name *
                      </label>
                      <input
                        type="text"
                        value={billForm.supplier_name ?? ''}
                        onChange={(e) => updateTextField('supplier_name', e.target.value)}
                        placeholder="Seller business name"
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1.5">
                        Seller GSTIN *
                      </label>
                      <input
                        type="text"
                        value={billForm.gstin ?? ''}
                        onChange={(e) => updateTextField('gstin', e.target.value.toUpperCase())}
                        placeholder="27AABCU9603R1ZM"
                        maxLength={15}
                        className="w-full px-3 py-2 text-sm font-mono-tabular uppercase bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1.5">
                        Invoice Number *
                      </label>
                      <input
                        type="text"
                        value={billForm.invoice_no ?? ''}
                        onChange={(e) => updateTextField('invoice_no', e.target.value)}
                        placeholder="INV-2026-001"
                        className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1.5">
                        Invoice Date (YYYY-MM-DD) *
                      </label>
                      <input
                        type="text"
                        value={billForm.invoice_date ?? ''}
                        onChange={(e) => updateTextField('invoice_date', e.target.value)}
                        placeholder="2026-03-31"
                        className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1.5">
                        Total Amount (₹) *
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={toInputValue(billForm.total)}
                        onChange={(e) => updateNumberField('total', e.target.value)}
                        placeholder="0.00"
                        className="w-full px-3 py-2 text-sm font-mono-tabular text-right bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                      />
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-xs font-semibold text-slate-700">
                        Tax & Charge Breakdown
                      </span>
                      <span className="text-xs text-slate-500">
                        Leave blank (null) if missing or unreadable
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          Taxable Amount
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={toInputValue(billForm.taxable_amount)}
                          onChange={(e) => updateNumberField('taxable_amount', e.target.value)}
                          placeholder="null"
                          className="w-full px-3 py-2 text-sm font-mono-tabular text-right bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          CGST
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={toInputValue(billForm.cgst)}
                          onChange={(e) => updateNumberField('cgst', e.target.value)}
                          placeholder="null"
                          className="w-full px-3 py-2 text-sm font-mono-tabular text-right bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          SGST
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={toInputValue(billForm.sgst)}
                          onChange={(e) => updateNumberField('sgst', e.target.value)}
                          placeholder="null"
                          className="w-full px-3 py-2 text-sm font-mono-tabular text-right bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          IGST
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={toInputValue(billForm.igst)}
                          onChange={(e) => updateNumberField('igst', e.target.value)}
                          placeholder="null"
                          className="w-full px-3 py-2 text-sm font-mono-tabular text-right bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          Other Charges (+/-)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={toInputValue(billForm.other_charges)}
                          onChange={(e) => updateNumberField('other_charges', e.target.value)}
                          placeholder="null"
                          className="w-full px-3 py-2 text-sm font-mono-tabular text-right bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          Round Off (+/-)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={toInputValue(billForm.round_off)}
                          onChange={(e) => updateNumberField('round_off', e.target.value)}
                          placeholder="null"
                          className="w-full px-3 py-2 text-sm font-mono-tabular text-right bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Validation Messages */}
                  <div className="space-y-3 pt-2">
                    {validation.errors.length > 0 && (
                      <div className="p-3.5 rounded-lg border border-red-200 bg-red-50/70 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-red-900">
                          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                          <span>Blocking Errors ({validation.errors.length})</span>
                        </div>
                        <ul className="text-xs text-red-800 space-y-1 pl-6 list-disc">
                          {validation.errors.map((err, idx) => (
                            <li key={idx}>{err}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {validation.warnings.length > 0 && (
                      <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/70 space-y-2.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>GST Warnings ({validation.warnings.length}) — Confirmation Required</span>
                        </div>
                        <ul className="text-xs text-amber-800 space-y-1 pl-6 list-disc">
                          {validation.warnings.map((warn, idx) => (
                            <li key={idx}>{warn}</li>
                          ))}
                        </ul>
                        <label className="flex items-center gap-2 pt-1 text-xs font-medium text-amber-950 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={confirmWarnings}
                            onChange={(e) => setConfirmWarnings(e.target.checked)}
                            className="rounded border-amber-400 text-slate-900 focus:ring-slate-900"
                          />
                          <span>I reviewed these warnings and confirm saving this bill</span>
                        </label>
                      </div>
                    )}

                    {validation.isValid && validation.warnings.length === 0 && (
                      <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50/60 flex items-center gap-2 text-xs font-medium text-emerald-900">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>All GST validation checks passed (total matched within ₹1.00).</span>
                      </div>
                    )}

                    {saveFeedback && (
                      <div className="p-3 rounded-lg border border-slate-200 bg-slate-100 flex items-center justify-between text-xs font-medium text-slate-900">
                        <span>{saveFeedback}</span>
                        <button
                          type="button"
                          onClick={() => setActiveTab('ledger')}
                          className="underline hover:text-slate-700 cursor-pointer"
                        >
                          View Saved Ledger
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={saveDisabled}
                      className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      Save Bill to Ledger
                    </button>
                  </div>
                </form>
              </section>
            </div>
          </div>
        )}

        {activeTab === 'ledger' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  Saved GST Bills
                </h1>
                <p className="text-sm text-slate-500 mt-1">
                  Duplicate GSTIN + invoice number + date combinations are blocked. Exported Excel files neutralize formula characters.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search supplier, GSTIN, invoice..."
                    className="pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg w-64 focus:outline-none focus:border-slate-900"
                  />
                </div>
              </div>
            </div>

            {bills.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-900">
                  No verified bills saved yet
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Upload a GST bill photo on the Capture & Verify tab to extract, verify, and save your first invoice.
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('capture')}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Log First Bill
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-2.5 px-4">Supplier</th>
                        <th className="py-2.5 px-3">GSTIN</th>
                        <th className="py-2.5 px-3">Invoice No</th>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3 text-right">Taxable</th>
                        <th className="py-2.5 px-3 text-right">CGST</th>
                        <th className="py-2.5 px-3 text-right">SGST</th>
                        <th className="py-2.5 px-3 text-right">IGST</th>
                        <th className="py-2.5 px-3 text-right">Other</th>
                        <th className="py-2.5 px-3 text-right">Round Off</th>
                        <th className="py-2.5 px-4 text-right">Total</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredBills.map((bill) => (
                        <tr key={bill.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-4 font-medium text-slate-900 max-w-[200px] truncate">
                            {bill.supplier_name ?? '—'}
                            {bill.warningsConfirmed && (
                              <span className="block text-[11px] font-normal text-amber-700">
                                Warning confirmed
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-slate-700 whitespace-nowrap">
                            {bill.gstin ?? '—'}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-slate-700 whitespace-nowrap">
                            {bill.invoice_no ?? '—'}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-slate-600 whitespace-nowrap">
                            {bill.invoice_date ?? '—'}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-right text-slate-700">
                            {formatInr(bill.taxable_amount)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-right text-slate-700">
                            {formatInr(bill.cgst)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-right text-slate-700">
                            {formatInr(bill.sgst)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-right text-slate-700">
                            {formatInr(bill.igst)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-right text-slate-700">
                            {formatInr(bill.other_charges)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-right text-slate-700">
                            {formatInr(bill.round_off)}
                          </td>
                          <td className="py-2.5 px-4 font-mono-tabular text-right font-semibold text-slate-900">
                            {formatInr(bill.total)}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteBill(bill.id)}
                              title="Delete bill"
                              className="p-1.5 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 bg-slate-50/90 text-xs font-semibold text-slate-900">
                        <td colSpan={4} className="py-3 px-4">
                          Totals ({filteredBills.length} bills)
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular">
                          ₹{formatInr(ledgerTotals.taxable)}
                        </td>
                        <td colSpan={3} className="py-3 px-3 text-right font-mono-tabular">
                          Tax: ₹{formatInr(ledgerTotals.gst)}
                        </td>
                        <td colSpan={2} />
                        <td className="py-3 px-4 text-right font-mono-tabular">
                          ₹{formatInr(ledgerTotals.total)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'kit' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Python & Streamlit Chromebook Kit
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Ready-to-run deliverables for Chromebook Linux (Crostini): <span className="font-mono-tabular">core.py</span>, <span className="font-mono-tabular">app.py</span>, <span className="font-mono-tabular">requirements.txt</span>, <span className="font-mono-tabular">README.md</span>, and mocked API tests.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {kitFiles.map((file) => (
                    <button
                      key={file.name}
                      type="button"
                      onClick={() => setSelectedKitFile(file.name)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md font-mono-tabular transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        selectedKitFile === file.name
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-200/70'
                      }`}
                    >
                      {file.name}
                    </button>
                  ))}
                </div>

                {activeKitFile && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopyKitFile(activeKitFile)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      {copiedFile === activeKitFile.name ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadKitFile(activeKitFile)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>
                  </div>
                )}
              </div>

              <pre className="p-5 text-xs font-mono-tabular text-slate-800 overflow-x-auto max-h-[540px] leading-relaxed bg-white">
                {activeKitFile ? activeKitFile.content : 'Loading Python & Streamlit kit files...'}
              </pre>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
