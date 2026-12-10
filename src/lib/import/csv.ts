import Papa from 'papaparse'

export const MAX_IMPORT_ROWS = 200
export const MAX_IMPORT_BYTES = 1024 * 1024 // 1 MB

export const VALID_STATUSES = [
  'WISHLIST',
  'APPLIED',
  'ASSESSMENT',
  'INTERVIEW',
  'OFFER',
  'REJECTED',
  'WITHDRAWN',
] as const

export type ImportStatus = (typeof VALID_STATUSES)[number]

export const VALID_WORK_MODES = ['ONSITE', 'HYBRID', 'REMOTE'] as const
export type ImportWorkMode = (typeof VALID_WORK_MODES)[number]

export type ImportFieldKey =
  | 'company'
  | 'jobTitle'
  | 'platform'
  | 'status'
  | 'applicationDate'
  | 'jobUrl'
  | 'location'
  | 'workMode'
  | 'salaryMin'
  | 'salaryMax'
  | 'currency'
  | 'nextFollowUpAt'
  | 'contactName'
  | 'contactEmail'
  | 'generalNotes'

export type ColumnMapping = Partial<Record<ImportFieldKey, number>>

export interface ImportableFieldMeta {
  key: ImportFieldKey
  label: string
  required?: boolean
}

export const IMPORTABLE_FIELDS: ImportableFieldMeta[] = [
  { key: 'company', label: 'Company', required: true },
  { key: 'jobTitle', label: 'Role / Job Title', required: true },
  { key: 'platform', label: 'Platform' },
  { key: 'applicationDate', label: 'Applied Date' },
  { key: 'status', label: 'Status' },
  { key: 'jobUrl', label: 'Job Posting URL' },
  { key: 'location', label: 'Location' },
  { key: 'workMode', label: 'Work Mode' },
  { key: 'salaryMin', label: 'Min Salary' },
  { key: 'salaryMax', label: 'Max Salary' },
  { key: 'currency', label: 'Currency' },
  { key: 'nextFollowUpAt', label: 'Next Follow-up' },
  { key: 'contactName', label: 'Contact Name' },
  { key: 'contactEmail', label: 'Contact Email' },
  { key: 'generalNotes', label: 'Notes' },
]

const FIELD_ALIASES: Record<ImportFieldKey, string[]> = {
  company: ['company', 'company name', 'organization', 'employer', 'org', 'firm'],
  jobTitle: ['job title', 'role', 'position', 'title', 'designation', 'job role', 'profile', 'opening'],
  platform: ['platform', 'source', 'portal', 'applied via', 'channel', 'job board', 'site', 'medium'],
  applicationDate: ['application date', 'applied date', 'date applied', 'date', 'applied on'],
  status: ['status', 'stage', 'state', 'application status', 'current status', 'progress'],
  jobUrl: ['job posting url', 'job url', 'url', 'link', 'posting url', 'apply link', 'job link', 'jd link'],
  location: ['location', 'city', 'office', 'place'],
  workMode: ['work mode', 'mode', 'work type', 'arrangement'],
  salaryMin: ['min salary', 'salary min', 'minimum salary', 'ctc min', 'min ctc'],
  salaryMax: ['max salary', 'salary max', 'maximum salary', 'ctc max', 'salary', 'ctc', 'compensation', 'package'],
  currency: ['currency', 'curr'],
  nextFollowUpAt: ['next follow-up date', 'follow-up date', 'followup date', 'next followup', 'follow up'],
  contactName: ['contact name', 'recruiter', 'recruiter name', 'hr name', 'contact'],
  contactEmail: ['contact email', 'recruiter email', 'hr email', 'email'],
  generalNotes: ['notes', 'general notes', 'comments', 'remarks', 'feedback', 'details'],
}

export interface ParsedSpreadsheetResult {
  ok: true
  headers: string[]
  headerRowIndex: number
  rawRows: string[][]
  suggestedMapping: ColumnMapping
  truncated: boolean
  totalRowsBeforeCap: number
}

export interface ParsedSpreadsheetError {
  ok: false
  error: string
}

export interface ImportPreviewRow {
  rowId: string
  sourceRowNumber: number
  company: string
  jobTitle: string
  platform: string
  status: ImportStatus
  applicationDate: string
  jobUrl: string
  location: string
  workMode: ImportWorkMode | ''
  salaryMin: string
  salaryMax: string
  currency: string
  nextFollowUpAt: string
  contactName: string
  contactEmail: string
  generalNotes: string
  duplicateReason: 'existing' | 'in_file' | null
  error: string | null
  included: boolean
}

export type GoogleSheetUrlResult =
  | { ok: true; exportUrl: string; sheetId: string; gid: string | null }
  | { ok: false; error: string }

export function normalizeGoogleSheetCsvUrl(rawUrl: string): GoogleSheetUrlResult {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return { ok: false, error: 'Please enter a Google Sheet URL.' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: 'Please enter a valid Google Sheet URL.' }
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Google Sheet URL must use HTTPS.' }
  }

  if (parsed.hostname.toLowerCase() !== 'docs.google.com') {
    return { ok: false, error: 'Only public docs.google.com/spreadsheets links are supported.' }
  }

  const pathMatch = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9-_]+)(?:\/|$)/)
  if (!pathMatch) {
    return { ok: false, error: 'Could not find a Google Sheet ID in that URL.' }
  }

  const sheetId = pathMatch[1]
  let gid: string | null = parsed.searchParams.get('gid')
  if (!gid && parsed.hash) {
    const hashMatch = parsed.hash.match(/gid=(\d+)/)
    if (hashMatch) {
      gid = hashMatch[1]
    }
  }
  if (gid && !/^\d+$/.test(gid)) {
    gid = null
  }

  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${gid ? `&gid=${gid}` : ''}`
  return { ok: true, exportUrl, sheetId, gid }
}

function normalizeHeaderText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function suggestColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {}
  const usedCols = new Set<number>()
  const normalizedHeaders = headers.map(normalizeHeaderText)

  // Pass 1: exact alias matches take precedence so specific headers win before substring matches
  for (const field of IMPORTABLE_FIELDS) {
    const aliases = FIELD_ALIASES[field.key]
    for (let col = 0; col < normalizedHeaders.length; col++) {
      if (usedCols.has(col)) continue
      if (aliases.includes(normalizedHeaders[col])) {
        mapping[field.key] = col
        usedCols.add(col)
        break
      }
    }
  }

  // Pass 2: contains / partial matches for remaining unmapped fields
  for (const field of IMPORTABLE_FIELDS) {
    if (mapping[field.key] !== undefined) continue
    const aliases = FIELD_ALIASES[field.key]
    for (let col = 0; col < normalizedHeaders.length; col++) {
      if (usedCols.has(col)) continue
      const h = normalizedHeaders[col]
      if (!h) continue
      const matched = aliases.some((alias) => alias.length >= 4 && (h.includes(alias) || alias.includes(h)))
      if (matched) {
        mapping[field.key] = col
        usedCols.add(col)
        break
      }
    }
  }

  return mapping
}

function isSummaryOrFooterRow(row: string[], headers: string[]): boolean {
  const nonEmpty = row.map((c) => c.trim()).filter(Boolean)
  if (nonEmpty.length === 0) return true

  const firstFewJoined = nonEmpty.slice(0, 3).join(' ').toLowerCase()
  if (/^(grand\s+)?total(\s+applications?)?(:|$)/i.test(nonEmpty[0])) {
    return true
  }
  if (/^total\s+applications?\b/i.test(firstFewJoined)) {
    return true
  }

  // Skip exact repeated header rows mid-sheet
  const normalizedHeaders = headers.map(normalizeHeaderText).filter(Boolean)
  const normalizedRow = row.map(normalizeHeaderText).filter(Boolean)
  if (
    normalizedHeaders.length >= 2 &&
    normalizedRow.length >= 2 &&
    normalizedHeaders.slice(0, 3).join('|') === normalizedRow.slice(0, 3).join('|')
  ) {
    return true
  }

  return false
}

export function parseSpreadsheetCsv(
  csvText: string
): ParsedSpreadsheetResult | ParsedSpreadsheetError {
  const byteLength = new TextEncoder().encode(csvText).length
  if (byteLength > MAX_IMPORT_BYTES) {
    return { ok: false, error: 'Spreadsheet exceeds the 1 MB maximum size limit.' }
  }

  const trimmed = csvText.replace(/^\uFEFF/, '').trim()
  if (!trimmed) {
    return { ok: false, error: 'The spreadsheet is empty.' }
  }

  const parsed = Papa.parse<string[]>(trimmed, {
    skipEmptyLines: false,
  })

  if (!parsed.data || parsed.data.length === 0) {
    return { ok: false, error: 'Could not read any rows from this CSV.' }
  }

  const allRows = parsed.data.map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '')) : []))

  // Score first 25 rows to locate the real header row (handles banner titles in messy sheets)
  let bestRowIndex = 0
  let bestScore = -1
  const scanLimit = Math.min(25, allRows.length)

  for (let i = 0; i < scanLimit; i++) {
    const candidate = allRows[i]
    const nonEmptyCount = candidate.filter((c) => c.trim().length > 0).length
    if (nonEmptyCount < 2) continue

    const mapping = suggestColumnMapping(candidate)
    let score = Object.keys(mapping).length * 10
    if (mapping.company !== undefined) score += 5
    if (mapping.jobTitle !== undefined) score += 5

    if (score > bestScore) {
      bestScore = score
      bestRowIndex = i
    }
  }

  // Fallback to first non-empty row if no strong header match was found
  if (bestScore <= 0) {
    const firstNonEmpty = allRows.findIndex((r) => r.some((c) => c.trim().length > 0))
    bestRowIndex = firstNonEmpty >= 0 ? firstNonEmpty : 0
  }

  const rawHeaderRow = allRows[bestRowIndex] || []
  const maxWidth = Math.max(
    rawHeaderRow.length,
    ...allRows.slice(bestRowIndex + 1, bestRowIndex + 50).map((r) => r.length)
  )

  const headers = Array.from({ length: maxWidth }, (_, idx) => {
    const raw = (rawHeaderRow[idx] ?? '').trim()
    return raw || `Column ${idx + 1}`
  })

  const suggestedMapping = suggestColumnMapping(headers)
  const candidateDataRows = allRows
    .slice(bestRowIndex + 1)
    .filter((row) => !isSummaryOrFooterRow(row, headers))

  if (candidateDataRows.length === 0) {
    return { ok: false, error: 'No application data rows were found below the header row.' }
  }

  const totalRowsBeforeCap = candidateDataRows.length
  const truncated = totalRowsBeforeCap > MAX_IMPORT_ROWS
  const rawRows = candidateDataRows.slice(0, MAX_IMPORT_ROWS)

  return {
    ok: true,
    headers,
    headerRowIndex: bestRowIndex,
    rawRows,
    suggestedMapping,
    truncated,
    totalRowsBeforeCap,
  }
}

export function normalizeApplicationStatus(raw?: string | null): ImportStatus {
  const val = (raw ?? '').trim().toLowerCase()
  if (!val) return 'APPLIED'

  if (['wishlist', 'saved', 'to apply', 'bookmark', 'bookmarked', 'todo'].some((k) => val.includes(k))) {
    return 'WISHLIST'
  }
  if (['assessment', 'oa', 'online test', 'coding test', 'assignment', 'test'].some((k) => val === k || val.includes(k))) {
    return 'ASSESSMENT'
  }
  if (['interview', 'screen', 'round', 'hr call', 'technical'].some((k) => val.includes(k))) {
    return 'INTERVIEW'
  }
  if (['offer', 'offered', 'accepted'].some((k) => val.includes(k))) {
    return 'OFFER'
  }
  if (['reject', 'declined', 'ghosted', 'no response'].some((k) => val.includes(k))) {
    return 'REJECTED'
  }
  if (['withdraw', 'withdrawn', 'cancelled'].some((k) => val.includes(k))) {
    return 'WITHDRAWN'
  }
  if (['applied', 'submitted', 'sent', 'done'].some((k) => val.includes(k))) {
    return 'APPLIED'
  }

  const upper = val.toUpperCase() as ImportStatus
  if ((VALID_STATUSES as readonly string[]).includes(upper)) {
    return upper
  }

  return 'APPLIED'
}

export function normalizeWorkMode(raw?: string | null): ImportWorkMode | '' {
  const val = (raw ?? '').trim().toLowerCase()
  if (!val) return ''
  if (val.includes('remote') || val === 'wfh') return 'REMOTE'
  if (val.includes('hybrid')) return 'HYBRID'
  if (val.includes('onsite') || val.includes('on-site') || val.includes('office')) return 'ONSITE'
  return ''
}

function formatYmd(year: number, month: number, day: number): string {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return ''
  const dt = new Date(Date.UTC(year, month - 1, day))
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return ''
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function normalizeImportDate(raw?: string | null): string {
  const val = (raw ?? '').trim()
  if (!val) return ''

  // ISO YYYY-MM-DD (or leading YYYY-MM-DD)
  const isoMatch = val.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (isoMatch) {
    return formatYmd(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]))
  }

  // DD/MM/YYYY or DD-MM-YYYY or MM/DD/YYYY
  const slashMatch = val.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/)
  if (slashMatch) {
    const a = Number(slashMatch[1])
    const b = Number(slashMatch[2])
    let year = Number(slashMatch[3])
    if (year < 100) year += 2000

    // Prefer DD/MM/YYYY if first component > 12 or looks DD/MM; fallback to MM/DD if second > 12
    if (b > 12 && a <= 12) {
      return formatYmd(year, a, b)
    }
    return formatYmd(year, b, a)
  }

  // Natural month strings like "15 Mar 2026" or "Mar 15, 2026"
  const parsed = new Date(val)
  if (!Number.isNaN(parsed.getTime())) {
    return formatYmd(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate())
  }

  return ''
}

export function parseOptionalNumericString(raw?: string | null): string {
  const cleaned = (raw ?? '').replace(/[,\s₹$€£]/g, '').trim()
  if (!cleaned) return ''
  const num = Number(cleaned)
  if (!Number.isFinite(num) || num < 0) return ''
  return String(num)
}

export function makeDuplicateKey(company: string, jobTitle: string): string {
  return `${company.trim().toLowerCase().replace(/\s+/g, ' ')}::${jobTitle.trim().toLowerCase().replace(/\s+/g, ' ')}`
}

export function validatePreviewRow(row: Pick<
  ImportPreviewRow,
  'company' | 'jobTitle' | 'jobUrl' | 'contactEmail' | 'salaryMin' | 'salaryMax'
>): string | null {
  if (!row.company.trim()) return 'Company name is required'
  if (!row.jobTitle.trim()) return 'Role / job title is required'

  if (row.jobUrl.trim()) {
    try {
      const u = new URL(row.jobUrl.trim())
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return 'Job URL must start with http:// or https://'
      }
    } catch {
      return 'Invalid Job URL'
    }
  }

  if (row.contactEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.contactEmail.trim())) {
    return 'Invalid contact email'
  }

  if (row.salaryMin.trim() && row.salaryMax.trim()) {
    const min = Number(row.salaryMin)
    const max = Number(row.salaryMax)
    if (Number.isFinite(min) && Number.isFinite(max) && min > max) {
      return 'Min salary cannot exceed max salary'
    }
  }

  return null
}

function getCell(row: string[], colIndex?: number): string {
  if (colIndex === undefined || colIndex < 0 || colIndex >= row.length) return ''
  return (row[colIndex] ?? '').trim()
}

export function buildImportPreviewRows(
  rawRows: string[][],
  mapping: ColumnMapping,
  existingKeys: Set<string> = new Set(),
  skipDuplicatesByDefault = true
): ImportPreviewRow[] {
  const seenInFile = new Set<string>()
  const previewRows: ImportPreviewRow[] = []

  rawRows.forEach((rawRow, idx) => {
    const company = getCell(rawRow, mapping.company)
    const jobTitle = getCell(rawRow, mapping.jobTitle)

    // Skip rows where all mapped core fields are blank
    if (!company && !jobTitle && !getCell(rawRow, mapping.platform) && !getCell(rawRow, mapping.jobUrl)) {
      return
    }

    const platform = getCell(rawRow, mapping.platform).slice(0, 60)
    const status = normalizeApplicationStatus(getCell(rawRow, mapping.status))
    const applicationDate = normalizeImportDate(getCell(rawRow, mapping.applicationDate))
    const jobUrl = getCell(rawRow, mapping.jobUrl)
    const location = getCell(rawRow, mapping.location)
    const workMode = normalizeWorkMode(getCell(rawRow, mapping.workMode))
    const salaryMin = parseOptionalNumericString(getCell(rawRow, mapping.salaryMin))
    const salaryMax = parseOptionalNumericString(getCell(rawRow, mapping.salaryMax))
    const currency = getCell(rawRow, mapping.currency) || 'INR'
    const nextFollowUpAt = normalizeImportDate(getCell(rawRow, mapping.nextFollowUpAt))
    const contactName = getCell(rawRow, mapping.contactName)
    const contactEmail = getCell(rawRow, mapping.contactEmail)
    const generalNotes = getCell(rawRow, mapping.generalNotes)

    let duplicateReason: 'existing' | 'in_file' | null = null
    if (company && jobTitle) {
      const key = makeDuplicateKey(company, jobTitle)
      if (existingKeys.has(key)) {
        duplicateReason = 'existing'
      } else if (seenInFile.has(key)) {
        duplicateReason = 'in_file'
      } else {
        seenInFile.add(key)
      }
    }

    const rowBase = {
      rowId: `import-row-${idx}`,
      sourceRowNumber: idx + 1,
      company,
      jobTitle,
      platform,
      status,
      applicationDate,
      jobUrl,
      location,
      workMode,
      salaryMin,
      salaryMax,
      currency,
      nextFollowUpAt,
      contactName,
      contactEmail,
      generalNotes,
      duplicateReason,
    }

    const error = validatePreviewRow(rowBase)
    const included = !error && !(skipDuplicatesByDefault && duplicateReason !== null)

    previewRows.push({
      ...rowBase,
      error,
      included,
    })
  })

  return previewRows
}
