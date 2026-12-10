'use client'

import { useState, type ChangeEvent } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  FileSpreadsheet,
  Upload,
  Link2,
  Loader2,
  AlertTriangle,
  Trash2,
  ArrowLeft,
  Download,
} from 'lucide-react'
import {
  fetchGoogleSheetCsvAction,
  getExistingApplicationKeysAction,
  importApplicationsAction,
} from '@/actions/import-applications'
import {
  buildImportPreviewRows,
  makeDuplicateKey,
  MAX_IMPORT_BYTES,
  parseSpreadsheetCsv,
  validatePreviewRow,
  VALID_STATUSES,
  type ColumnMapping,
  type ImportFieldKey,
  type ImportPreviewRow,
  type ImportStatus,
  type ParsedSpreadsheetResult,
} from '@/lib/import/csv'
import { GUEST_RESTRICTION_ERROR, showGuestSignInWarning } from '@/lib/guest-warning'

interface ImportApplicationsDialogProps {
  triggerVariant?: 'default' | 'outline' | 'secondary'
  triggerSize?: 'default' | 'sm'
  triggerLabel?: string
}

const MAPPABLE_COLUMNS: Array<{ key: ImportFieldKey; label: string; required?: boolean }> = [
  { key: 'company', label: 'Company', required: true },
  { key: 'jobTitle', label: 'Role / Job Title', required: true },
  { key: 'platform', label: 'Platform' },
  { key: 'applicationDate', label: 'Applied Date' },
  { key: 'status', label: 'Status' },
  { key: 'jobUrl', label: 'Job Posting URL' },
  { key: 'location', label: 'Location' },
  { key: 'generalNotes', label: 'Notes' },
]

function recomputePreviewFlags(
  rows: ImportPreviewRow[],
  existingKeys: Set<string>,
  skipDuplicates: boolean
): ImportPreviewRow[] {
  const seenInFile = new Set<string>()
  return rows.map((row) => {
    let duplicateReason: 'existing' | 'in_file' | null = null
    if (row.company.trim() && row.jobTitle.trim()) {
      const key = makeDuplicateKey(row.company, row.jobTitle)
      if (existingKeys.has(key)) {
        duplicateReason = 'existing'
      } else if (seenInFile.has(key)) {
        duplicateReason = 'in_file'
      } else {
        seenInFile.add(key)
      }
    }

    const error = validatePreviewRow(row)
    const included = error ? false : skipDuplicates && duplicateReason ? false : row.included

    return {
      ...row,
      duplicateReason,
      error,
      included,
    }
  })
}

export function ImportApplicationsDialog({
  triggerVariant = 'outline',
  triggerSize = 'default',
  triggerLabel = 'Import CSV / Sheet',
}: ImportApplicationsDialogProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [sourceMode, setSourceMode] = useState<'csv' | 'sheet'>('csv')
  const [sheetUrl, setSheetUrl] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [isImporting, setIsImporting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const [parsedSheet, setParsedSheet] = useState<ParsedSpreadsheetResult | null>(null)
  const [mapping, setMapping] = useState<ColumnMapping>({})
  const [existingKeys, setExistingKeys] = useState<Set<string>>(new Set())
  const [skipDuplicates, setSkipDuplicates] = useState(true)
  const [previewRows, setPreviewRows] = useState<ImportPreviewRow[]>([])

  const resetDialogState = () => {
    setErrorMessage(null)
    setParsedSheet(null)
    setMapping({})
    setPreviewRows([])
    setIsLoading(false)
    setIsImporting(false)
  }

  const submitImportRows = async (
    rowsToImport: ImportPreviewRow[],
    shouldSkipDuplicates: boolean
  ) => {
    if (rowsToImport.length === 0) {
      toast.error('Select at least one valid row to import.')
      return
    }

    setIsImporting(true)
    try {
      const result = await importApplicationsAction({
        rows: rowsToImport.map((r) => ({
          company: r.company,
          jobTitle: r.jobTitle,
          platform: r.platform || undefined,
          status: r.status,
          applicationDate: r.applicationDate || undefined,
          jobUrl: r.jobUrl || undefined,
          location: r.location || undefined,
          workMode: r.workMode || undefined,
          salaryMin: r.salaryMin || undefined,
          salaryMax: r.salaryMax || undefined,
          currency: r.currency || 'INR',
          nextFollowUpAt: r.nextFollowUpAt || undefined,
          contactName: r.contactName || undefined,
          contactEmail: r.contactEmail || undefined,
          generalNotes: r.generalNotes || undefined,
        })),
        skipDuplicates: shouldSkipDuplicates,
      })

      if (!result.success) {
        if (result.error === GUEST_RESTRICTION_ERROR) {
          showGuestSignInWarning(result.message)
        } else {
          setErrorMessage(result.error)
          toast.error(result.error)
        }
        return
      }

      const skippedMsg =
        result.skippedDuplicatesCount > 0
          ? ` (${result.skippedDuplicatesCount} duplicate${result.skippedDuplicatesCount === 1 ? '' : 's'} skipped)`
          : ''
      toast.success(`Imported ${result.importedCount} application${result.importedCount === 1 ? '' : 's'}${skippedMsg}.`)
      setOpen(false)
      resetDialogState()
      router.refresh()
    } catch {
      toast.error('Import failed unexpectedly. Please try again.')
    } finally {
      setIsImporting(false)
    }
  }

  const processCsvText = async (csvText: string) => {
    const parsed = parseSpreadsheetCsv(csvText)
    if (!parsed.ok) {
      setErrorMessage(parsed.error)
      return
    }

    let keysSet = new Set<string>()
    try {
      const keys = await getExistingApplicationKeysAction()
      keysSet = new Set(keys)
    } catch {
      // Non-fatal fallback: server-side duplicate check still runs on submit
    }

    setExistingKeys(keysSet)
    setParsedSheet(parsed)
    setMapping(parsed.suggestedMapping)
    setPreviewRows(
      buildImportPreviewRows(parsed.rawRows, parsed.suggestedMapping, keysSet, skipDuplicates)
    )
    setErrorMessage(null)
  }

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    if (file.size > MAX_IMPORT_BYTES) {
      setErrorMessage('CSV file exceeds the 1 MB maximum size limit.')
      return
    }

    setIsLoading(true)
    setErrorMessage(null)
    try {
      const text = await file.text()
      await processCsvText(text)
    } catch {
      setErrorMessage('Could not read the selected file.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleFetchGoogleSheet = async () => {
    if (!sheetUrl.trim()) {
      setErrorMessage('Paste a public Google Sheet URL first.')
      return
    }
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const res = await fetchGoogleSheetCsvAction(sheetUrl)
      if (!res.success) {
        setErrorMessage(res.error)
        return
      }
      await processCsvText(res.csvText)
    } catch {
      setErrorMessage('Failed to fetch Google Sheet.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleDownloadSampleCsv = () => {
    const sample = [
      'Company,Role,Platform,Applied Date,Status,Location,Job URL,Notes',
      'Vercel,Frontend Engineer,LinkedIn,2026-04-01,APPLIED,Remote,https://vercel.com/careers,Referred via alumni',
      'Stripe,Software Engineer,Wellfound,2026-04-03,INTERVIEW,Bengaluru,https://stripe.com/jobs,Phone screen completed',
    ].join('\n')
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'applyflow-import-sample.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  const handleMappingChange = (field: ImportFieldKey, value: string) => {
    if (!parsedSheet) return
    const nextMapping: ColumnMapping = { ...mapping }
    if (value === '') {
      delete nextMapping[field]
    } else {
      nextMapping[field] = Number(value)
    }
    setMapping(nextMapping)
    setErrorMessage(null)
    setPreviewRows(
      buildImportPreviewRows(parsedSheet.rawRows, nextMapping, existingKeys, skipDuplicates)
    )
  }

  const handleSkipDuplicatesToggle = (checked: boolean) => {
    setSkipDuplicates(checked)
    setPreviewRows((prev) =>
      prev.map((row) => {
        if (row.duplicateReason && !row.error) {
          return { ...row, included: !checked }
        }
        return row
      })
    )
  }

  const handleUpdateRow = (
    rowId: string,
    patch: Partial<Pick<ImportPreviewRow, 'company' | 'jobTitle' | 'platform' | 'applicationDate' | 'status' | 'included'>>
  ) => {
    setPreviewRows((prev) => {
      const updated = prev.map((row) => {
        if (row.rowId !== rowId) return row
        const merged = { ...row, ...patch }
        // Auto-include when user fixes a row field unless explicitly toggled off
        if (patch.included === undefined && !validatePreviewRow(merged)) {
          merged.included = true
        }
        return merged
      })
      return recomputePreviewFlags(updated, existingKeys, skipDuplicates)
    })
  }

  const handleDeleteRow = (rowId: string) => {
    setPreviewRows((prev) =>
      recomputePreviewFlags(
        prev.filter((r) => r.rowId !== rowId),
        existingKeys,
        skipDuplicates
      )
    )
  }

  const selectedRows = previewRows.filter((r) => r.included && !r.error)
  const directEligibleRows = previewRows.filter(
    (r) => !r.error && !(skipDuplicates && r.duplicateReason)
  )
  const validRows = previewRows.filter((r) => !r.error)
  const allValidSelected = validRows.length > 0 && validRows.every((r) => r.included)
  const duplicateCount = previewRows.filter((r) => r.duplicateReason !== null).length
  const invalidCount = previewRows.filter((r) => r.error !== null).length

  const handleToggleAllRows = (checked: boolean) => {
    setPreviewRows((prev) =>
      prev.map((row) => (row.error ? row : { ...row, included: checked }))
    )
  }

  const handleConfirmImport = async () => {
    await submitImportRows(selectedRows, skipDuplicates)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) resetDialogState()
      }}
    >
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size={triggerSize} className="gap-2">
          <FileSpreadsheet className="h-4 w-4" />
          {triggerLabel}
        </Button>
      </DialogTrigger>

      <DialogContent
        className={
          parsedSheet
            ? 'max-w-5xl max-h-[90vh] flex flex-col overflow-hidden'
            : 'max-w-xl'
        }
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-primary" />
            {parsedSheet ? 'Review & Map Applications' : 'Import Job Applications'}
          </DialogTitle>
          <DialogDescription>
            {parsedSheet
              ? 'Verify column mapping, fix or edit any rows inline, and confirm what to save.'
              : 'Upload a CSV spreadsheet or paste a public Google Sheet link (up to 200 rows per import).'}
          </DialogDescription>
        </DialogHeader>

        {!parsedSheet ? (
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-muted">
              <button
                type="button"
                onClick={() => {
                  setSourceMode('csv')
                  setErrorMessage(null)
                }}
                className={`flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition-colors ${
                  sourceMode === 'csv'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Upload className="h-4 w-4" />
                Upload CSV File
              </button>
              <button
                type="button"
                onClick={() => {
                  setSourceMode('sheet')
                  setErrorMessage(null)
                }}
                className={`flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition-colors ${
                  sourceMode === 'sheet'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Link2 className="h-4 w-4" />
                Google Sheet URL
              </button>
            </div>

            {sourceMode === 'csv' ? (
              <div className="space-y-3 rounded-lg border border-dashed p-5 text-center">
                <Upload className="h-8 w-8 mx-auto text-muted-foreground" />
                <div className="space-y-1">
                  <Label htmlFor="csv-upload" className="text-sm font-medium cursor-pointer text-primary hover:underline">
                    Choose a .csv file (max 1 MB)
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Works with messy spreadsheets, LinkedIn trackers, or previous ApplyFlow exports.
                  </p>
                </div>
                <Input
                  id="csv-upload"
                  type="file"
                  accept=".csv,text/csv"
                  disabled={isLoading}
                  onChange={handleFileChange}
                  className="max-w-xs mx-auto cursor-pointer"
                />
                <div className="pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleDownloadSampleCsv}
                    className="gap-1.5 text-xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download sample CSV
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border p-4">
                <div className="space-y-1.5">
                  <Label htmlFor="google-sheet-url">Public Google Sheet Link</Label>
                  <div className="flex gap-2">
                    <Input
                      id="google-sheet-url"
                      type="url"
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      value={sheetUrl}
                      onChange={(e) => setSheetUrl(e.target.value)}
                      disabled={isLoading}
                    />
                    <Button type="button" onClick={handleFetchGoogleSheet} disabled={isLoading}>
                      {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Fetch Sheet'}
                    </Button>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Set sharing to <strong>&quot;Anyone with the link can view&quot;</strong>. Include{' '}
                  <code>#gid=...</code> in the URL if you want to import a specific tab.
                </p>
              </div>
            )}

            {isLoading && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Reading and analyzing columns...
              </div>
            )}

            {errorMessage && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetDialogState}
                className="gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Change Source
              </Button>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="secondary">{selectedRows.length} ready to import</Badge>
                {duplicateCount > 0 && (
                  <Badge variant="outline" className="border-amber-500/40 text-amber-600 dark:text-amber-400">
                    {duplicateCount} duplicate{duplicateCount === 1 ? '' : 's'}
                  </Badge>
                )}
                {invalidCount > 0 && (
                  <Badge variant="destructive">
                    {invalidCount} need{invalidCount === 1 ? 's' : ''} fix
                  </Badge>
                )}
                <label className="flex items-center gap-1.5 ml-2 cursor-pointer select-none text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => handleSkipDuplicatesToggle(e.target.checked)}
                    className="rounded border-input"
                  />
                  Skip duplicates
                </label>
              </div>
            </div>

            {errorMessage && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {parsedSheet.truncated && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Loaded the first {parsedSheet.rawRows.length} rows out of {parsedSheet.totalRowsBeforeCap} (200-row batch cap).
              </div>
            )}

            {/* Column Mapping Grid */}
            <div className="rounded-md border bg-muted/30 p-3">
              <p className="text-xs font-medium text-muted-foreground mb-2">
                Column Mapping (detected header row #{parsedSheet.headerRowIndex + 1})
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {MAPPABLE_COLUMNS.map((col) => (
                  <div key={col.key} className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground block">
                      {col.label}
                      {col.required && <span className="text-destructive"> *</span>}
                    </label>
                    <select
                      value={mapping[col.key] !== undefined ? String(mapping[col.key]) : ''}
                      onChange={(e) => handleMappingChange(col.key, e.target.value)}
                      className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="">— Ignore —</option>
                      {parsedSheet.headers.map((header, idx) => (
                        <option key={`${header}-${idx}`} value={String(idx)}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            {/* Editable Preview Table */}
            <div className="flex-1 min-h-0 overflow-auto rounded-md border">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur border-b text-left text-muted-foreground">
                  <tr>
                    <th className="p-2 w-8 text-center">
                      <input
                        type="checkbox"
                        checked={allValidSelected}
                        disabled={validRows.length === 0}
                        onChange={(e) => handleToggleAllRows(e.target.checked)}
                        title="Select or unselect all valid rows"
                      />
                    </th>
                    <th className="p-2 min-w-[140px]">Company *</th>
                    <th className="p-2 min-w-[160px]">Role / Job Title *</th>
                    <th className="p-2 min-w-[110px]">Platform</th>
                    <th className="p-2 min-w-[125px]">Applied Date</th>
                    <th className="p-2 min-w-[115px]">Status</th>
                    <th className="p-2 min-w-[120px]">Check</th>
                    <th className="p-2 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {previewRows.map((row) => (
                    <tr
                      key={row.rowId}
                      className={
                        row.error
                          ? 'bg-destructive/5'
                          : !row.included
                            ? 'opacity-60 bg-muted/20'
                            : ''
                      }
                    >
                      <td className="p-2 text-center">
                        <input
                          type="checkbox"
                          checked={row.included}
                          disabled={Boolean(row.error)}
                          onChange={(e) => handleUpdateRow(row.rowId, { included: e.target.checked })}
                        />
                      </td>
                      <td className="p-1.5">
                        <Input
                          value={row.company}
                          onChange={(e) => handleUpdateRow(row.rowId, { company: e.target.value })}
                          className="h-7 text-xs px-2"
                          placeholder="Company"
                        />
                      </td>
                      <td className="p-1.5">
                        <Input
                          value={row.jobTitle}
                          onChange={(e) => handleUpdateRow(row.rowId, { jobTitle: e.target.value })}
                          className="h-7 text-xs px-2"
                          placeholder="Job Title"
                        />
                      </td>
                      <td className="p-1.5">
                        <Input
                          value={row.platform}
                          onChange={(e) => handleUpdateRow(row.rowId, { platform: e.target.value })}
                          className="h-7 text-xs px-2"
                          placeholder="LinkedIn..."
                        />
                      </td>
                      <td className="p-1.5">
                        <Input
                          type="date"
                          value={row.applicationDate}
                          onChange={(e) => handleUpdateRow(row.rowId, { applicationDate: e.target.value })}
                          className="h-7 text-xs px-2"
                        />
                      </td>
                      <td className="p-1.5">
                        <select
                          value={row.status}
                          onChange={(e) =>
                            handleUpdateRow(row.rowId, { status: e.target.value as ImportStatus })
                          }
                          className="h-7 w-full rounded-md border border-input bg-background px-1.5 text-xs"
                        >
                          {VALID_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        {row.error ? (
                          <span className="text-destructive font-medium">{row.error}</span>
                        ) : row.duplicateReason === 'existing' ? (
                          <span className="text-amber-600 dark:text-amber-400">Already in tracker</span>
                        ) : row.duplicateReason === 'in_file' ? (
                          <span className="text-amber-600 dark:text-amber-400">Duplicate in file</span>
                        ) : (
                          <span className="text-emerald-600 dark:text-emerald-400">Ready</span>
                        )}
                      </td>
                      <td className="p-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(row.rowId)}
                          className="text-muted-foreground hover:text-destructive p-1"
                          title="Remove row"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <DialogFooter className="pt-2 flex-wrap gap-2 sm:justify-between">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => submitImportRows(directEligibleRows, skipDuplicates)}
                  disabled={isImporting || directEligibleRows.length === 0}
                  title="Save all valid rows immediately without manually selecting rows"
                  className="gap-2"
                >
                  {isImporting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Upload without selection ({directEligibleRows.length})
                </Button>
                <Button
                  type="button"
                  onClick={handleConfirmImport}
                  disabled={isImporting || selectedRows.length === 0}
                  className="gap-2"
                >
                  {isImporting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Import Selected ({selectedRows.length})
                </Button>
              </div>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
