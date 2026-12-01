import React, { useState, useRef, useMemo } from 'react';
import {
  X,
  FileSpreadsheet,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Calendar,
  CheckSquare,
  Trash2,
} from 'lucide-react';
import { useWorkFlow } from '../../context/WorkFlowContext';
import { useAuth } from '../../context/AuthContext';
import {
  downloadExcelTaskTemplate,
  parseSheetToTasks,
  ParsedExcelTaskRow,
  ParsedWorkbookData,
  readExcelWorkbook,
} from '../../utils/excelTasks';
import { formatThaiDateShort } from '../../utils/thaiDate';
import { CategoryDef } from '../../types';

const AUTO_CATEGORY_PALETTES = [
  { color: '#7C3AED', bgColor: '#E9E1FF', borderColor: '#C4B5FD' },
  { color: '#059669', bgColor: '#DDF3E7', borderColor: '#A7F3D0' },
  { color: '#D97706', bgColor: '#FFF0D9', borderColor: '#FDE68A' },
  { color: '#DB2777', bgColor: '#FCE3EF', borderColor: '#FBCFE8' },
  { color: '#2563EB', bgColor: '#EFF6FF', borderColor: '#BFDBFE' },
];

const PRIORITY_LABELS: Record<string, string> = {
  urgent: 'ด่วนมาก',
  high: 'สูง',
  medium: 'ปานกลาง',
  low: 'ต่ำ',
};

const STATUS_LABELS: Record<string, string> = {
  todo: 'รอดำเนินการ',
  in_progress: 'กำลังทำ',
  waiting: 'รอผู้อื่น',
  done: 'เสร็จสิ้น',
};

export const ExcelImportModal: React.FC = () => {
  const {
    isExcelImportModalOpen,
    closeExcelImportModal,
    categories,
    addCategory,
    addTasksBulk,
    setActiveTab,
  } = useWorkFlow();
  const { currentUser } = useAuth();

  const fileInputRef = useRef<HTMLInputElement>(null);

  const [workbookData, setWorkbookData] = useState<ParsedWorkbookData | null>(null);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [parsedRows, setParsedRows] = useState<ParsedExcelTaskRow[]>([]);
  const [unrecognizedHeaders, setUnrecognizedHeaders] = useState<string[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [autoCreateCategories, setAutoCreateCategories] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    addedCount: number;
    syncedToCloud: boolean;
    syncError?: string;
  } | null>(null);

  const defaultCategory = categories[0]?.name || 'ทั่วไป';

  const summary = useMemo(() => {
    const total = parsedRows.length;
    const valid = parsedRows.filter((r) => r.isValid).length;
    const invalid = total - valid;
    const selected = parsedRows.filter((r) => r.isValid && r.selected).length;
    const withWarnings = parsedRows.filter((r) => r.isValid && r.warnings.length > 0).length;

    const existingNames = new Set(categories.map((c) => c.name));
    const newCategoriesSet = new Set<string>();
    for (const r of parsedRows) {
      if (r.isValid && r.selected && r.task.category && !existingNames.has(r.task.category)) {
        newCategoriesSet.add(r.task.category);
      }
    }

    return {
      total,
      valid,
      invalid,
      selected,
      withWarnings,
      newCategories: Array.from(newCategoriesSet),
    };
  }, [parsedRows, categories]);

  if (!isExcelImportModalOpen) return null;

  const resetState = () => {
    setWorkbookData(null);
    setSelectedSheet('');
    setParsedRows([]);
    setUnrecognizedHeaders([]);
    setParseError(null);
    setImportResult(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    resetState();
    closeExcelImportModal();
  };

  const loadSheetRows = (wbData: ParsedWorkbookData, sheetName: string) => {
    try {
      const { rows, unrecognizedHeaders: unknownCols } = parseSheetToTasks(
        wbData.workbook,
        sheetName,
        defaultCategory
      );
      setParsedRows(rows);
      setUnrecognizedHeaders(unknownCols);
      setParseError(
        rows.length === 0
          ? `ไม่พบแถวข้อมูลงานในชีต "${sheetName}" กรุณาตรวจสอบว่ากรอกข้อมูลใต้หัวตารางแล้ว`
          : null
      );
    } catch (err) {
      setParsedRows([]);
      setParseError(err instanceof Error ? err.message : 'ไม่สามารถอ่านข้อมูลจากชีตที่เลือกได้');
    }
  };

  const processFile = async (file: File) => {
    setParseError(null);
    setImportResult(null);

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      setParseError('รองรับเฉพาะไฟล์ .xlsx, .xls หรือ .csv เท่านั้น');
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const wbData = readExcelWorkbook(buffer, file.name);
      setWorkbookData(wbData);
      setSelectedSheet(wbData.defaultSheet);
      loadSheetRows(wbData, wbData.defaultSheet);
    } catch (err) {
      setWorkbookData(null);
      setParsedRows([]);
      setParseError(err instanceof Error ? err.message : 'ไม่สามารถอ่านไฟล์ Excel ได้');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  const handleSheetChange = (sheetName: string) => {
    setSelectedSheet(sheetName);
    if (workbookData) {
      loadSheetRows(workbookData, sheetName);
    }
  };

  const toggleRowSelection = (rowNumber: number) => {
    setParsedRows((prev) =>
      prev.map((r) => (r.rowNumber === rowNumber && r.isValid ? { ...r, selected: !r.selected } : r))
    );
  };

  const toggleSelectAllValid = () => {
    const allValidSelected = summary.valid > 0 && summary.selected === summary.valid;
    setParsedRows((prev) =>
      prev.map((r) => (r.isValid ? { ...r, selected: !allValidSelected } : r))
    );
  };

  const handleImportConfirm = async () => {
    const tasksToImport = parsedRows
      .filter((r) => r.isValid && r.selected)
      .map((r) => r.task);

    if (tasksToImport.length === 0) return;

    setIsImporting(true);
    try {
      if (autoCreateCategories && summary.newCategories.length > 0) {
        summary.newCategories.forEach((catName, idx) => {
          const palette = AUTO_CATEGORY_PALETTES[idx % AUTO_CATEGORY_PALETTES.length];
          const newCat: CategoryDef = {
            id: `cat-${Date.now()}-${idx}`,
            name: catName,
            color: palette.color,
            bgColor: palette.bgColor,
            borderColor: palette.borderColor,
          };
          addCategory(newCat);
        });
      }

      const result = await addTasksBulk(tasksToImport);
      setImportResult(result);
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white w-full max-w-5xl rounded-2xl shadow-2xl border border-[#E9E5F5] overflow-hidden my-4 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#F0EDF9] flex items-center justify-between bg-[#F8F7FC]/80 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E9E1FF] text-[#6B46C1] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#373145]">
                นำเข้าตารางงานจาก Excel (.xlsx / .csv)
              </h2>
              <p className="text-xs text-[#827A94]">
                ดาวน์โหลดเทมเพลตมาตรฐาน กรอกรายการงานทั้งหมด แล้วอัปโหลดเข้าสู่ระบบได้ในครั้งเดียว
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/50 transition-colors cursor-pointer"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {importResult ? (
            <div className="py-8 px-6 rounded-2xl border border-[#E9E5F5] bg-[#FAF9FD] text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7" />
              </div>

              <div className="space-y-1.5">
                <h3 className="text-lg font-bold text-[#373145] tabular-nums">
                  นำเข้าตารางงานสำเร็จ {importResult.addedCount} รายการ
                </h3>
                <p className="text-xs text-[#676179] max-w-md mx-auto leading-relaxed">
                  {importResult.syncedToCloud
                    ? 'บันทึกงานทั้งหมดลงในปฏิทินและซิงค์ขึ้น Firebase Cloud เรียบร้อยแล้ว'
                    : importResult.syncError
                    ? `บันทึกในเครื่องเรียบร้อย แต่ซิงค์ Cloud ไม่สำเร็จ: ${importResult.syncError}`
                    : currentUser
                    ? 'บันทึกงานทั้งหมดลงในระบบเรียบร้อยแล้ว'
                    : 'บันทึกงานทั้งหมดลงในเครื่องนี้เรียบร้อยแล้ว (เข้าสู่ระบบเพื่อซิงค์ขึ้น Cloud)'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    setActiveTab('calendar');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#9B82D7] hover:bg-[#886ec9] text-white text-xs font-semibold shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Calendar className="w-4 h-4" />
                  <span>ดูในปฏิทินงาน</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    setActiveTab('tasks');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-[#F4F1FB] border border-[#E5E1F2] text-[#6B46C1] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <CheckSquare className="w-4 h-4" />
                  <span>ไปที่รายการงานของฉัน</span>
                </button>
                <button
                  type="button"
                  onClick={resetState}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-[#514B62] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="w-4 h-4" />
                  <span>นำเข้าไฟล์อื่นเพิ่ม</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Step 1: Template Download & File Dropzone */}
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 items-stretch">
                {/* Template Card */}
                <div className="lg:col-span-2 p-4 rounded-xl border border-[#E9E5F5] bg-[#FAF9FD] flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-[#6B46C1]">
                      ขั้นตอนที่ 1 · ดาวน์โหลดเทมเพลต
                    </p>
                    <h3 className="text-sm font-bold text-[#373145]">
                      WorkFlow Schedule Template (.xlsx)
                    </h3>
                    <p className="text-xs text-[#676179] leading-relaxed">
                      ไฟล์เทมเพลตประกอบด้วยคอลัมน์มาตรฐาน พร้อมตัวอย่าง 3 งาน และชีตคู่มือรูปแบบวันที่/เวลา (รองรับทั้ง ค.ศ. และ พ.ศ.)
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => downloadExcelTaskTemplate(categories)}
                    className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-[#F2EDFB] border border-[#D8CCF7] text-[#6B46C1] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    <span>ดาวน์โหลดเทมเพลต Excel</span>
                  </button>
                </div>

                {/* Upload Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`lg:col-span-3 p-5 rounded-xl border-2 border-dashed transition-colors cursor-pointer flex flex-col items-center justify-center text-center gap-2 min-h-[160px] ${
                    isDragging
                      ? 'border-[#7C3AED] bg-[#F3EDFC]'
                      : 'border-[#D5CEEB] bg-white hover:border-[#9B82D7] hover:bg-[#FAF8FE]'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileChange}
                    className="hidden"
                  />

                  <div className="w-11 h-11 rounded-xl bg-[#E9E1FF] text-[#7C3AED] flex items-center justify-center">
                    <Upload className="w-5 h-5" />
                  </div>

                  {workbookData ? (
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-[#373145]">{workbookData.fileName}</p>
                      <p className="text-[11px] text-[#676179]">
                        คลิกหรือลากไฟล์ใหม่มาวางเพื่อเปลี่ยนไฟล์
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-[#373145]">
                        ขั้นตอนที่ 2 · ลากไฟล์ Excel มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์
                      </p>
                      <p className="text-[11px] text-[#827A94]">
                        รองรับไฟล์ .xlsx, .xls และ .csv (สูงสุด 8 ขั้นตอนย่อยต่อ 1 งาน)
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Parse Error Banner */}
              {parseError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Unrecognized Headers Notice */}
              {unrecognizedHeaders.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    คอลัมน์ที่ไม่ถูกนำเข้า ({unrecognizedHeaders.length}): {unrecognizedHeaders.join(', ')}
                  </span>
                </div>
              )}

              {/* Step 2: Sheet Switcher + Preview Grid */}
              {workbookData && parsedRows.length > 0 && (
                <div className="space-y-3">
                  {/* Toolbar */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#F0EDF9]">
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#514B62] tabular-nums">
                      <span>
                        พบทั้งหมด <strong className="text-[#373145]">{summary.total}</strong> แถว
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-emerald-700 font-semibold">
                        พร้อมนำเข้า {summary.valid} แถว
                      </span>
                      {summary.invalid > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-rose-700 font-semibold">
                            มีข้อผิดพลาด {summary.invalid} แถว
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-[#6B46C1] font-semibold">
                        เลือกนำเข้า {summary.selected} รายการ
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {workbookData.sheetNames.length > 1 && (
                        <div className="flex items-center gap-1.5 text-xs">
                          <span className="text-[#676179]">ชีต:</span>
                          <select
                            value={selectedSheet}
                            onChange={(e) => handleSheetChange(e.target.value)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#F8F7FC] border border-[#E5E1F2] text-[#373145] text-xs focus:outline-none focus:border-[#9B82D7]"
                          >
                            {workbookData.sheetNames.map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={resetState}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 text-slate-600 hover:text-rose-700 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>ล้างไฟล์</span>
                      </button>
                    </div>
                  </div>

                  {/* Auto-create new categories checkbox */}
                  {summary.newCategories.length > 0 && (
                    <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#FAF9FD] border border-[#E9E5F5] text-xs text-[#373145] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoCreateCategories}
                        onChange={(e) => setAutoCreateCategories(e.target.checked)}
                        className="rounded text-[#9B82D7] w-4 h-4"
                      />
                      <span>
                        สร้างหมวดหมู่ใหม่อัตโนมัติสำหรับหมวดหมู่ที่ยังไม่มีในระบบ:{' '}
                        <strong>{summary.newCategories.join(', ')}</strong>
                      </span>
                    </label>
                  )}

                  {/* Data Preview Table */}
                  <div className="rounded-xl border border-[#E9E5F5] overflow-hidden bg-white">
                    <div className="overflow-x-auto max-h-[340px]">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#F8F7FC] border-b border-[#E9E5F5] text-[#514B62] font-semibold sticky top-0 z-10">
                          <tr>
                            <th className="py-2.5 px-3 w-10 text-center">
                              <input
                                type="checkbox"
                                checked={summary.valid > 0 && summary.selected === summary.valid}
                                onChange={toggleSelectAllValid}
                                disabled={summary.valid === 0}
                                className="rounded text-[#9B82D7] w-4 h-4 cursor-pointer"
                                title="เลือกทั้งหมดที่ถูกต้อง"
                              />
                            </th>
                            <th className="py-2.5 px-3 w-12 tabular-nums">แถว</th>
                            <th className="py-2.5 px-3 min-w-[200px]">ชื่องาน</th>
                            <th className="py-2.5 px-3 whitespace-nowrap">วันที่</th>
                            <th className="py-2.5 px-3 whitespace-nowrap">เวลา</th>
                            <th className="py-2.5 px-3 whitespace-nowrap">หมวดหมู่</th>
                            <th className="py-2.5 px-3 whitespace-nowrap">ความสำคัญ / สถานะ</th>
                            <th className="py-2.5 px-3 min-w-[180px]">ผลการตรวจสอบ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEBF7]">
                          {parsedRows.map((row) => (
                            <tr
                              key={row.rowNumber}
                              className={`transition-colors ${
                                !row.isValid
                                  ? 'bg-rose-50/40'
                                  : row.selected
                                  ? 'hover:bg-[#FAF8FE]'
                                  : 'opacity-55 bg-slate-50/50'
                              }`}
                            >
                              <td className="py-2.5 px-3 text-center">
                                <input
                                  type="checkbox"
                                  checked={row.isValid && row.selected}
                                  disabled={!row.isValid}
                                  onChange={() => toggleRowSelection(row.rowNumber)}
                                  className="rounded text-[#9B82D7] w-4 h-4 cursor-pointer disabled:cursor-not-allowed"
                                />
                              </td>
                              <td className="py-2.5 px-3 text-[#827A94] font-mono tabular-nums">
                                {row.rowNumber}
                              </td>
                              <td className="py-2.5 px-3">
                                <p className="font-semibold text-[#373145] line-clamp-1">
                                  {row.task.title || <span className="text-rose-600">(ไม่มีชื่องาน)</span>}
                                </p>
                                <p className="text-[11px] text-[#827A94] mt-0.5 tabular-nums">
                                  {row.task.department ? `${row.task.department} · ` : ''}
                                  {row.task.subtasks.length > 0
                                    ? `${row.task.subtasks.length} ขั้นตอนย่อย · `
                                    : ''}
                                  {row.task.isSharedWithFriends ? 'แชร์ให้เพื่อน' : 'ส่วนตัว'}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap tabular-nums text-[#373145]">
                                {row.isValid || !row.errors.some((e) => e.includes('วันที่'))
                                  ? `${formatThaiDateShort(row.task.dueDate)} (${row.task.dueDate})`
                                  : '-'}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap font-mono tabular-nums text-[#514B62]">
                                {row.task.startTime
                                  ? `${row.task.startTime}${row.task.endTime ? `-${row.task.endTime}` : ''}`
                                  : 'ตลอดวัน'}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap text-[#514B62]">
                                {row.task.category}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap text-[#514B62]">
                                {PRIORITY_LABELS[row.task.priority]} · {STATUS_LABELS[row.task.status]}
                              </td>
                              <td className="py-2.5 px-3">
                                {!row.isValid ? (
                                  <div className="flex items-start gap-1.5 text-rose-700 font-medium">
                                    <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                                    <span>{row.errors.join('; ')}</span>
                                  </div>
                                ) : row.warnings.length > 0 ? (
                                  <div className="flex items-start gap-1.5 text-amber-700 font-medium">
                                    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                                    <span>{row.warnings.join('; ')}</span>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1.5 text-emerald-700 font-medium">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>ข้อมูลถูกต้อง</span>
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {!importResult && (
          <div className="px-6 py-4 border-t border-[#F0EDF9] bg-[#FAF9FD] flex items-center justify-between gap-3 shrink-0">
            <p className="text-xs text-[#827A94]">
              {currentUser
                ? 'รายการที่นำเข้าจะถูกซิงค์ไปยังบัญชี Firebase Cloud ของคุณโดยอัตโนมัติ'
                : 'รายการที่นำเข้าจะถูกบันทึกในเบราว์เซอร์นี้ (เข้าสู่ระบบเพื่อซิงค์ขึ้น Cloud)'}
            </p>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isImporting || summary.selected === 0}
                onClick={handleImportConfirm}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-[#9B82D7] hover:bg-[#886ec9] disabled:opacity-45 disabled:cursor-not-allowed rounded-xl shadow-xs shadow-[#9B82D7]/30 transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                {isImporting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>กำลังนำเข้าข้อมูล...</span>
                  </>
                ) : (
                  <>
                    <FileSpreadsheet className="w-4 h-4" />
                    <span className="tabular-nums">
                      นำเข้า {summary.selected} รายการเข้าระบบ
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
