import * as XLSX from 'xlsx';
import { CategoryDef, PriorityLevel, SubTask, Task, TaskStatus } from '../types';
import { toIsoDateString } from './thaiDate';

export interface ParsedExcelTaskRow {
  rowNumber: number;
  selected: boolean;
  isValid: boolean;
  errors: string[];
  warnings: string[];
  task: Omit<Task, 'id' | 'createdAt'>;
}

export interface ParsedWorkbookData {
  fileName: string;
  sheetNames: string[];
  defaultSheet: string;
  workbook: XLSX.WorkBook;
}

const MAX_SUBTASKS_PER_TASK = 8;

/**
 * Generates and triggers download of the official WorkFlow Excel Template (.xlsx)
 */
export function downloadExcelTaskTemplate(categories: CategoryDef[]): void {
  const today = new Date();
  const addDays = (days: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + days);
    return toIsoDateString(d);
  };

  const defaultCat1 = categories[0]?.name || 'การตลาด & แคมเปญ';
  const defaultCat2 = categories[1]?.name || 'การเงิน & งบประมาณ';
  const defaultCat3 = categories[2]?.name || 'ประชุม & กลยุทธ์';

  const templateHeaders = [
    'ชื่องาน *',
    'วันที่ (YYYY-MM-DD) *',
    'เวลาเริ่ม (HH:mm)',
    'เวลาสิ้นสุด (HH:mm)',
    'หมวดหมู่',
    'ความสำคัญ',
    'สถานะ',
    'แผนก / ผู้เกี่ยวข้อง',
    'รายละเอียด',
    'ประมาณการชั่วโมง',
    'แจ้งเตือนล่วงหน้า (นาที)',
    'แชร์ให้เพื่อน (ใช่/ไม่ใช่)',
    'ขั้นตอนย่อย (คั่นด้วย ;)',
  ];

  const sampleRows = [
    [
      'ประชุมสรุปแผนงานรายสัปดาห์',
      addDays(1),
      '09:30',
      '11:00',
      defaultCat3,
      'สูง',
      'รอดำเนินการ',
      'ทีมบริหารโครงการ',
      'ทบทวนความคืบหน้าโครงการประจำสัปดาห์และจัดลำดับความสำคัญ',
      1.5,
      30,
      'ใช่',
      'เตรียมสไลด์อัปเดต; สรุปประเด็นติดขัด; จดบันทึกรายงานประชุม',
    ],
    [
      'ตรวจสอบงบประมาณแคมเปญประจำเดือน',
      addDays(2),
      '13:30',
      '15:00',
      defaultCat2,
      'ด่วนมาก',
      'กำลังทำ',
      'ฝ่ายการเงิน',
      'ตรวจเช็กยอดเบิกจ่ายและเอกสารใบเสนอราคาให้ครบถ้วน',
      2,
      60,
      'ไม่ใช่',
      'รวบรวมใบแจ้งหนี้; เทียบยอดกับงบที่อนุมัติ',
    ],
    [
      'วางแผนคอนเทนต์โซเชียลมีเดีย',
      addDays(3),
      '10:00',
      '12:00',
      defaultCat1,
      'ปานกลาง',
      'รอดำเนินการ',
      'ทีมการตลาด',
      'กำหนดหัวข้อโพสต์และตารางเผยแพร่ประจำสัปดาห์หน้า',
      2,
      15,
      'ใช่',
      '',
    ],
  ];

  const wsTasks = XLSX.utils.aoa_to_sheet([templateHeaders, ...sampleRows]);
  wsTasks['!cols'] = [
    { wch: 32 }, // ชื่องาน
    { wch: 20 }, // วันที่
    { wch: 16 }, // เวลาเริ่ม
    { wch: 16 }, // เวลาสิ้นสุด
    { wch: 22 }, // หมวดหมู่
    { wch: 14 }, // ความสำคัญ
    { wch: 16 }, // สถานะ
    { wch: 22 }, // แผนก
    { wch: 40 }, // รายละเอียด
    { wch: 18 }, // ประมาณการชั่วโมง
    { wch: 22 }, // แจ้งเตือน
    { wch: 22 }, // แชร์ให้เพื่อน
    { wch: 42 }, // ขั้นตอนย่อย
  ];

  const categoryNamesList = categories.map((c) => c.name).join(', ');
  const guideRows = [
    ['คอลัมน์', 'จำเป็นหรือไม่', 'รูปแบบ / ค่าที่รองรับ', 'ตัวอย่าง'],
    ['ชื่องาน *', 'จำเป็น', 'ข้อความความยาว 1 - 300 ตัวอักษร', 'ประชุมสรุปแผนงานรายสัปดาห์'],
    [
      'วันที่ (YYYY-MM-DD) *',
      'จำเป็น',
      'YYYY-MM-DD หรือ DD/MM/YYYY (รองรับทั้ง ค.ศ. และ พ.ศ. เช่น 05/12/2569) หรือ Date ใน Excel',
      addDays(1),
    ],
    ['เวลาเริ่ม (HH:mm)', 'ไม่จำเป็น', 'รูปแบบ 24 ชั่วโมง เช่น 09:00 หรือ 13:30', '09:30'],
    ['เวลาสิ้นสุด (HH:mm)', 'ไม่จำเป็น', 'รูปแบบ 24 ชั่วโมง (ควรมากกว่าเวลาเริ่ม)', '11:00'],
    [
      'หมวดหมู่',
      'ไม่จำเป็น',
      `ชื่อหมวดหมู่ในระบบ (${categoryNamesList || 'ทั่วไป'}) หรือตั้งชื่อใหม่ได้`,
      defaultCat1,
    ],
    [
      'ความสำคัญ',
      'ไม่จำเป็น',
      'ด่วนมาก (urgent), สูง (high), ปานกลาง (medium), ต่ำ (low) — ค่าเริ่มต้น: ปานกลาง',
      'สูง',
    ],
    [
      'สถานะ',
      'ไม่จำเป็น',
      'รอดำเนินการ (todo), กำลังทำ (in_progress), รอผู้อื่น (waiting), เสร็จสิ้น (done) — ค่าเริ่มต้น: รอดำเนินการ',
      'รอดำเนินการ',
    ],
    ['แผนก / ผู้เกี่ยวข้อง', 'ไม่จำเป็น', 'ข้อความไม่เกิน 100 ตัวอักษร', 'ฝ่ายการเงิน'],
    ['รายละเอียด', 'ไม่จำเป็น', 'ข้อความไม่เกิน 3,000 ตัวอักษร', 'สรุปรายงานประจำสัปดาห์'],
    ['ประมาณการชั่วโมง', 'ไม่จำเป็น', 'ตัวเลข 0 - 1000 (รองรับทศนิยม เช่น 1.5)', '1.5'],
    ['แจ้งเตือนล่วงหน้า (นาที)', 'ไม่จำเป็น', 'จำนวนเต็ม 0 - 43200 นาที (เช่น 15, 30, 60, 1440)', '30'],
    ['แชร์ให้เพื่อน (ใช่/ไม่ใช่)', 'ไม่จำเป็น', 'ใช่ / ไม่ใช่ (หรือ yes/no, true/false) — ค่าเริ่มต้น: ไม่ใช่ (ส่วนตัว)', 'ไม่ใช่'],
    [
      'ขั้นตอนย่อย (คั่นด้วย ;)',
      'ไม่จำเป็น',
      'ระบุหลายขั้นตอนคั่นด้วยเครื่องหมาย ; (รองรับสูงสุด 8 ขั้นตอนต่อ 1 งาน)',
      'เตรียมข้อมูล; ส่งตรวจทาน',
    ],
  ];

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [
    { wch: 26 },
    { wch: 15 },
    { wch: 62 },
    { wch: 30 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsTasks, 'ตารางงาน_Tasks');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'คู่มือการใช้งาน_Guide');

  XLSX.writeFile(wb, `WorkFlow_Schedule_Template.xlsx`);
}

/**
 * Reads an uploaded Excel/CSV buffer into a workbook descriptor
 */
export function readExcelWorkbook(buffer: ArrayBuffer, fileName: string): ParsedWorkbookData {
  const workbook = XLSX.read(buffer, {
    type: 'array',
    cellDates: false,
    raw: true,
  });

  const sheetNames = workbook.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error('ไม่พบชีตข้อมูลในไฟล์ที่อัปโหลด');
  }

  // Prefer non-guide sheet as default
  const preferredSheet =
    sheetNames.find((name) => !name.toLowerCase().includes('guide') && !name.includes('คู่มือ')) ||
    sheetNames[0];

  return {
    fileName,
    sheetNames,
    defaultSheet: preferredSheet,
    workbook,
  };
}

function normalizeHeader(h: string): string {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/\*+/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/[\s_\-/]+/g, '');
}

type CanonicalField =
  | 'title'
  | 'dueDate'
  | 'startTime'
  | 'endTime'
  | 'category'
  | 'priority'
  | 'status'
  | 'department'
  | 'description'
  | 'estimatedHours'
  | 'reminderMinutesBefore'
  | 'isSharedWithFriends'
  | 'subtasks';

const HEADER_ALIASES: Record<string, CanonicalField> = {
  // Title
  'ชื่องาน': 'title',
  'ชื่องานกิจกรรม': 'title',
  'หัวข้องาน': 'title',
  'รายการงาน': 'title',
  'กิจกรรม': 'title',
  'title': 'title',
  'task': 'title',
  'taskname': 'title',
  'name': 'title',
  'subject': 'title',
  // DueDate
  'วันที่': 'dueDate',
  'กำหนดส่ง': 'dueDate',
  'วันที่กำหนดส่ง': 'dueDate',
  'วันครบกำหนด': 'dueDate',
  'duedate': 'dueDate',
  'date': 'dueDate',
  'deadline': 'dueDate',
  // Start time
  'เวลาเริ่ม': 'startTime',
  'เวลาเริ่มต้น': 'startTime',
  'เริ่ม': 'startTime',
  'starttime': 'startTime',
  'start': 'startTime',
  // End time
  'เวลาสิ้นสุด': 'endTime',
  'เวลาเลิก': 'endTime',
  'สิ้นสุด': 'endTime',
  'endtime': 'endTime',
  'end': 'endTime',
  // Category
  'หมวดหมู่': 'category',
  'หมวดหมู่งาน': 'category',
  'ประเภท': 'category',
  'ประเภทงาน': 'category',
  'category': 'category',
  // Priority
  'ความสำคัญ': 'priority',
  'ระดับความสำคัญ': 'priority',
  'ความเร่งด่วน': 'priority',
  'priority': 'priority',
  // Status
  'สถานะ': 'status',
  'สถานะงาน': 'status',
  'status': 'status',
  // Department
  'แผนก': 'department',
  'แผนกผู้เกี่ยวข้อง': 'department',
  'ฝ่าย': 'department',
  'ผู้เกี่ยวข้อง': 'department',
  'department': 'department',
  // Description
  'รายละเอียด': 'description',
  'รายละเอียดเพิ่มเติม': 'description',
  'คำอธิบาย': 'description',
  'หมายเหตุ': 'description',
  'โน้ต': 'description',
  'description': 'description',
  'notes': 'description',
  'note': 'description',
  // Estimated Hours
  'ประมาณการชั่วโมง': 'estimatedHours',
  'ชั่วโมงประมาณการ': 'estimatedHours',
  'ชั่วโมง': 'estimatedHours',
  'เวลาที่ใช้': 'estimatedHours',
  'estimatedhours': 'estimatedHours',
  'hours': 'estimatedHours',
  // Reminder
  'แจ้งเตือนล่วงหน้า': 'reminderMinutesBefore',
  'แจ้งเตือน': 'reminderMinutesBefore',
  'เตือนล่วงหน้า': 'reminderMinutesBefore',
  'reminderminutesbefore': 'reminderMinutesBefore',
  'reminder': 'reminderMinutesBefore',
  // Shared
  'แชร์ให้เพื่อน': 'isSharedWithFriends',
  'แชร์ปฏิทิน': 'isSharedWithFriends',
  'แชร์': 'isSharedWithFriends',
  'issharedwithfriends': 'isSharedWithFriends',
  'shared': 'isSharedWithFriends',
  // Subtasks
  'ขั้นตอนย่อย': 'subtasks',
  'รายการย่อย': 'subtasks',
  'subtasks': 'subtasks',
  'checklist': 'subtasks',
};

function parseExcelDateValue(raw: unknown): { dateStr: string | null; error?: string } {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { dateStr: null, error: 'กรุณาระบุวันที่' };
  }

  // Excel serial number (days since 1899-12-30)
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const y = parsed.y >= 2400 ? parsed.y - 543 : parsed.y;
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return { dateStr: `${y}-${m}-${d}` };
    }
    return { dateStr: null, error: `รูปแบบตัวเลขวันที่ไม่ถูกต้อง (${raw})` };
  }

  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return { dateStr: toIsoDateString(raw) };
  }

  const text = String(raw).trim();

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    let year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    if (year >= 2400) year -= 543;
    if (isValidCalendarDate(year, month, day)) {
      return {
        dateStr: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
    return { dateStr: null, error: `วันที่ไม่ถูกต้อง (${text})` };
  }

  // DD/MM/YYYY or DD-MM-YYYY (supporting Thai BE 25xx)
  const dmyMatch = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    let year = parseInt(dmyMatch[3], 10);
    if (year >= 2400) year -= 543;
    if (isValidCalendarDate(year, month, day)) {
      return {
        dateStr: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
    return { dateStr: null, error: `วันที่ไม่ถูกต้อง (${text})` };
  }

  // Fallback JS Date parse for ISO strings with timestamps
  const dt = new Date(text);
  if (!isNaN(dt.getTime())) {
    return { dateStr: toIsoDateString(dt) };
  }

  return { dateStr: null, error: `ไม่สามารถแปลงวันที่ "${text}" (ใช้รูปแบบ YYYY-MM-DD หรือ DD/MM/YYYY)` };
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1970 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

function parseExcelTimeValue(raw: unknown): { timeStr?: string; error?: string } {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { timeStr: undefined };
  }

  // Excel fractional time (0.0 to < 1.0 or serial date+time)
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const fraction = raw >= 1 ? raw % 1 : raw;
    if (fraction >= 0 && fraction < 1) {
      const totalMinutes = Math.round(fraction * 24 * 60) % (24 * 60);
      const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
      const mm = String(totalMinutes % 60).padStart(2, '0');
      return { timeStr: `${hh}:${mm}` };
    }
    return { error: `รูปแบบเวลาไม่ถูกต้อง (${raw})` };
  }

  const text = String(raw).trim().replace(/\s*น\.?$/, '');
  const match = text.match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?$/);
  if (match) {
    const hh = parseInt(match[1], 10);
    const mm = parseInt(match[2], 10);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return { timeStr: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
    }
  }

  return { error: `รูปแบบเวลา "${text}" ไม่ถูกต้อง (ควรเป็น HH:mm เช่น 09:30)` };
}

function parsePriority(raw: unknown): { value: PriorityLevel; warning?: string } {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { value: 'medium' };
  }
  const text = String(raw).trim().toLowerCase();
  if (text.includes('ด่วนมาก') || text === 'urgent' || text === 'critical' || text === 'p0') {
    return { value: 'urgent' };
  }
  if (text.includes('สูง') || text === 'high' || text === 'p1') {
    return { value: 'high' };
  }
  if (text.includes('ปานกลาง') || text.includes('กลาง') || text === 'medium' || text === 'normal' || text === 'p2') {
    return { value: 'medium' };
  }
  if (text.includes('ต่ำ') || text === 'low' || text === 'p3') {
    return { value: 'low' };
  }
  return {
    value: 'medium',
    warning: `ไม่รู้จักค่าความสำคัญ "${raw}" ใช้ค่าเริ่มต้น "ปานกลาง"`,
  };
}

function parseStatus(raw: unknown): { value: TaskStatus; warning?: string } {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { value: 'todo' };
  }
  const text = String(raw).trim().toLowerCase();
  if (text.includes('เสร็จ') || text === 'done' || text === 'completed' || text === 'complete') {
    return { value: 'done' };
  }
  if (text.includes('กำลัง') || text === 'in_progress' || text === 'in progress' || text === 'doing') {
    return { value: 'in_progress' };
  }
  if (text.includes('รอผู้') || text.includes('ตรวจ') || text === 'waiting' || text === 'pending review') {
    return { value: 'waiting' };
  }
  if (text.includes('รอ') || text === 'todo' || text === 'to do' || text === 'open') {
    return { value: 'todo' };
  }
  return {
    value: 'todo',
    warning: `ไม่รู้จักสถานะ "${raw}" ใช้ค่าเริ่มต้น "รอดำเนินการ"`,
  };
}

function parseBooleanShare(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1;
  const text = String(raw || '').trim().toLowerCase();
  return ['ใช่', 'แชร์', 'true', 'yes', 'y', '1', 'share', 'shared'].includes(text);
}

function parseSubtasksCell(raw: unknown): { subtasks: SubTask[]; warning?: string } {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { subtasks: [] };
  }
  const parts = String(raw)
    .split(/[;\n|]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  let warning: string | undefined;
  if (parts.length > MAX_SUBTASKS_PER_TASK) {
    warning = `พบขั้นตอนย่อย ${parts.length} ข้อ ระบบจำกัดสูงสุด ${MAX_SUBTASKS_PER_TASK} ข้อต่อ 1 งานตามกฎความปลอดภัย`;
  }

  const ts = Date.now();
  const subtasks: SubTask[] = parts.slice(0, MAX_SUBTASKS_PER_TASK).map((stTitle, i) => ({
    id: `st-${ts}-${i}-${Math.random().toString(36).slice(2, 6)}`,
    title: stTitle.slice(0, 300),
    completed: false,
  }));

  return { subtasks, warning };
}

/**
 * Parses a specific worksheet into validated WorkFlow Task previews
 */
export function parseSheetToTasks(
  workbook: XLSX.WorkBook,
  sheetName: string,
  defaultCategory: string
): { rows: ParsedExcelTaskRow[]; unrecognizedHeaders: string[] } {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) {
    throw new Error(`ไม่พบชีต "${sheetName}"`);
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (matrix.length === 0) {
    return { rows: [], unrecognizedHeaders: [] };
  }

  const headerRow = (matrix[0] || []).map((cell) => String(cell ?? '').trim());
  const colIndexMap = new Map<CanonicalField, number>();
  const unrecognizedHeaders: string[] = [];

  headerRow.forEach((rawHeader, idx) => {
    if (!rawHeader) return;
    const normalized = normalizeHeader(rawHeader);
    const canonical = HEADER_ALIASES[normalized];
    if (canonical && !colIndexMap.has(canonical)) {
      colIndexMap.set(canonical, idx);
    } else if (!canonical) {
      unrecognizedHeaders.push(rawHeader);
    }
  });

  const rows: ParsedExcelTaskRow[] = [];

  for (let rIdx = 1; rIdx < matrix.length; rIdx++) {
    const rawRow = matrix[rIdx] || [];
    const hasAnyValue = rawRow.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== '');
    if (!hasAnyValue) continue;

    const getCell = (field: CanonicalField): unknown => {
      const idx = colIndexMap.get(field);
      return idx !== undefined ? rawRow[idx] : undefined;
    };

    const errors: string[] = [];
    const warnings: string[] = [];

    // 1. Title
    const rawTitle = String(getCell('title') ?? '').trim();
    let title = rawTitle;
    if (!title) {
      errors.push('ไม่มีชื่องาน');
    } else if (title.length > 300) {
      warnings.push('ชื่องานยาวเกิน 300 ตัวอักษร ถูกตัดให้พอดีอัตโนมัติ');
      title = title.slice(0, 300);
    }

    // 2. DueDate
    const parsedDate = parseExcelDateValue(getCell('dueDate'));
    if (!parsedDate.dateStr) {
      errors.push(parsedDate.error || 'วันที่ไม่ถูกต้อง');
    }
    const dueDate = parsedDate.dateStr || toIsoDateString(new Date());

    // 3. Start & End Time
    const parsedStart = parseExcelTimeValue(getCell('startTime'));
    const parsedEnd = parseExcelTimeValue(getCell('endTime'));
    if (parsedStart.error) errors.push(parsedStart.error);
    if (parsedEnd.error) errors.push(parsedEnd.error);

    let startTime = parsedStart.timeStr;
    let endTime = parsedEnd.timeStr;

    if (startTime && !endTime) {
      // Auto compute +1h endTime cleanly
      const [h, m] = startTime.split(':').map(Number);
      const endTotal = Math.min(23 * 60 + 59, h * 60 + m + 60);
      endTime = `${String(Math.floor(endTotal / 60)).padStart(2, '0')}:${String(endTotal % 60).padStart(2, '0')}`;
    } else if (startTime && endTime && endTime <= startTime) {
      warnings.push(`เวลาสิ้นสุด (${endTime}) น้อยกว่าหรือเท่ากับเวลาเริ่ม (${startTime})`);
    }

    // 4. Category
    const rawCategory = String(getCell('category') ?? '').trim();
    const category = (rawCategory || defaultCategory || 'ทั่วไป').slice(0, 100);

    // 5. Priority & Status
    const parsedPriority = parsePriority(getCell('priority'));
    if (parsedPriority.warning) warnings.push(parsedPriority.warning);

    const parsedStatus = parseStatus(getCell('status'));
    if (parsedStatus.warning) warnings.push(parsedStatus.warning);

    // 6. Department & Description
    const rawDept = String(getCell('department') ?? '').trim();
    const department = rawDept ? rawDept.slice(0, 100) : undefined;

    const rawDesc = String(getCell('description') ?? '').trim();
    let description: string | undefined;
    if (rawDesc) {
      if (rawDesc.length > 3000) {
        warnings.push('รายละเอียดเกิน 3,000 ตัวอักษร ถูกตัดให้พอดีอัตโนมัติ');
      }
      description = rawDesc.slice(0, 3000);
    }

    // 7. Estimated Hours (0..1000)
    const rawEst = getCell('estimatedHours');
    let estimatedHours: number | undefined;
    if (rawEst !== undefined && String(rawEst).trim() !== '') {
      const num = Number(rawEst);
      if (Number.isFinite(num) && num >= 0 && num <= 1000) {
        estimatedHours = Math.round(num * 100) / 100;
      } else {
        errors.push(`ประมาณการชั่วโมงไม่ถูกต้อง (${rawEst}) ต้องเป็นตัวเลข 0 - 1000`);
      }
    }

    // 8. Reminder Minutes Before (int 0..43200)
    const rawRem = getCell('reminderMinutesBefore');
    let reminderMinutesBefore: number | undefined;
    if (rawRem !== undefined && String(rawRem).trim() !== '') {
      const num = Number(rawRem);
      if (Number.isInteger(num) && num >= 0 && num <= 43200) {
        reminderMinutesBefore = num;
      } else {
        errors.push(`เวลาแจ้งเตือนล่วงหน้าไม่ถูกต้อง (${rawRem}) ต้องเป็นจำนวนเต็ม 0 - 43200 นาที`);
      }
    }

    // 9. Sharing (default private: false)
    const isSharedWithFriends = parseBooleanShare(getCell('isSharedWithFriends'));

    // 10. Subtasks
    const parsedSubtasks = parseSubtasksCell(getCell('subtasks'));
    if (parsedSubtasks.warning) warnings.push(parsedSubtasks.warning);

    const isValid = errors.length === 0;

    rows.push({
      rowNumber: rIdx + 1,
      selected: isValid,
      isValid,
      errors,
      warnings,
      task: {
        title,
        dueDate,
        startTime,
        endTime,
        category,
        priority: parsedPriority.value,
        status: parsedStatus.value,
        department,
        description,
        estimatedHours,
        reminderMinutesBefore,
        isSharedWithFriends,
        canFriendsEdit: false,
        subtasks: parsedSubtasks.subtasks,
        completedAt: parsedStatus.value === 'done' ? new Date().toISOString() : undefined,
      },
    });
  }

  return { rows, unrecognizedHeaders };
}
