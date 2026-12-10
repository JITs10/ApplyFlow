'use server'

import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { isGuestUser } from '@/lib/guest'
import { GUEST_RESTRICTION_ERROR } from '@/lib/guest-warning'
import { isPrivateOrRestrictedHost } from '@/lib/security/ssrf'
import { applicationSchema } from '@/lib/validation/application'
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  makeDuplicateKey,
  normalizeGoogleSheetCsvUrl,
  type ImportStatus,
  type ImportWorkMode,
} from '@/lib/import/csv'

export interface ImportSubmitRow {
  company: string
  jobTitle: string
  platform?: string
  status: ImportStatus
  applicationDate?: string
  jobUrl?: string
  location?: string
  workMode?: ImportWorkMode | ''
  salaryMin?: string
  salaryMax?: string
  currency?: string
  nextFollowUpAt?: string
  contactName?: string
  contactEmail?: string
  generalNotes?: string
}

export async function fetchGoogleSheetCsvAction(rawUrl: string): Promise<
  | { success: true; csvText: string }
  | { success: false; error: string }
> {
  await requireUser()

  const normalized = normalizeGoogleSheetCsvUrl(rawUrl)
  if (!normalized.ok) {
    return { success: false, error: normalized.error }
  }

  const parsedExportUrl = new URL(normalized.exportUrl)
  if (isPrivateOrRestrictedHost(parsedExportUrl.hostname)) {
    return { success: false, error: 'Blocked internal or restricted host.' }
  }

  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 6000)

    const response = await fetch(normalized.exportUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'ApplyFlow-Importer/1.0',
      },
      cache: 'no-store',
    })

    clearTimeout(timeoutId)

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        return {
          success: false,
          error: 'This Google Sheet is private. Set sharing to "Anyone with the link can view" and retry.',
        }
      }
      return {
        success: false,
        error: `Google Sheets returned HTTP ${response.status}. Make sure the link is public.`,
      }
    }

    const contentType = response.headers.get('content-type') || ''
    const csvText = await response.text()

    if (new TextEncoder().encode(csvText).length > MAX_IMPORT_BYTES) {
      return {
        success: false,
        error: 'The Google Sheet tab exceeds the 1 MB import limit.',
      }
    }

    if (
      contentType.includes('text/html') ||
      /^\s*<!doctype html/i.test(csvText) ||
      /^\s*<html/i.test(csvText)
    ) {
      return {
        success: false,
        error:
          'Google returned a sign-in page instead of CSV data. Set Sheet access to "Anyone with the link can view".',
      }
    }

    return { success: true, csvText }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { success: false, error: 'Timed out fetching the Google Sheet (6s limit).' }
    }
    return { success: false, error: 'Failed to download the Google Sheet. Check the URL and network access.' }
  }
}

export async function getExistingApplicationKeysAction(): Promise<string[]> {
  const user = await requireUser()
  if (isGuestUser(user.email)) {
    return []
  }

  try {
    const existing = await db.application.findMany({
      where: { userId: user.id },
      select: { company: true, jobTitle: true },
    })
    return existing.map((item) => makeDuplicateKey(item.company, item.jobTitle))
  } catch (err) {
    console.warn('getExistingApplicationKeysAction DB query failed or DB offline:', err)
    return []
  }
}

export async function importApplicationsAction(input: {
  rows: ImportSubmitRow[]
  skipDuplicates: boolean
}): Promise<
  | {
      success: true
      importedCount: number
      skippedDuplicatesCount: number
      invalidCount: number
    }
  | { success: false; error: string; message?: string }
> {
  const user = await requireUser()

  if (isGuestUser(user.email)) {
    return {
      success: false,
      error: GUEST_RESTRICTION_ERROR,
    }
  }

  const rows = Array.isArray(input.rows) ? input.rows : []
  if (rows.length === 0) {
    return { success: false, error: 'No applications selected for import.' }
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    return {
      success: false,
      error: `Imports are capped at ${MAX_IMPORT_ROWS} applications per batch.`,
    }
  }

  const existingKeys = new Set<string>()
  if (input.skipDuplicates) {
    const existing = await db.application.findMany({
      where: { userId: user.id },
      select: { company: true, jobTitle: true },
    })
    for (const item of existing) {
      existingKeys.add(makeDuplicateKey(item.company, item.jobTitle))
    }
  }

  const records: Array<{
    userId: string
    company: string
    jobTitle: string
    platform: string | null
    status: ImportStatus
    applicationDate: Date | null
    jobUrl: string | null
    location: string | null
    workMode: ImportWorkMode | null
    salaryMin: number | null
    salaryMax: number | null
    currency: string
    nextFollowUpAt: Date | null
    contactName: string | null
    contactEmail: string | null
    generalNotes: string | null
  }> = []

  let skippedDuplicatesCount = 0
  let invalidCount = 0
  const batchKeys = new Set<string>()

  for (const row of rows) {
    const parsed = applicationSchema.safeParse({
      company: row.company,
      jobTitle: row.jobTitle,
      platform: row.platform || undefined,
      status: row.status || 'APPLIED',
      applicationDate: row.applicationDate || undefined,
      jobUrl: row.jobUrl || '',
      location: row.location || undefined,
      workMode: row.workMode || undefined,
      salaryMin: row.salaryMin ? Number(row.salaryMin) : undefined,
      salaryMax: row.salaryMax ? Number(row.salaryMax) : undefined,
      currency: row.currency?.trim() || 'INR',
      nextFollowUpAt: row.nextFollowUpAt || undefined,
      contactName: row.contactName || undefined,
      contactEmail: row.contactEmail || '',
      generalNotes: row.generalNotes || undefined,
    })

    if (!parsed.success) {
      invalidCount++
      continue
    }

    const v = parsed.data
    const dupKey = makeDuplicateKey(v.company, v.jobTitle)

    if (input.skipDuplicates && (existingKeys.has(dupKey) || batchKeys.has(dupKey))) {
      skippedDuplicatesCount++
      continue
    }
    batchKeys.add(dupKey)

    records.push({
      userId: user.id,
      company: v.company,
      jobTitle: v.jobTitle,
      platform: v.platform || null,
      status: v.status,
      applicationDate: v.applicationDate ? new Date(v.applicationDate) : null,
      jobUrl: v.jobUrl || null,
      location: v.location || null,
      workMode: v.workMode || null,
      salaryMin: v.salaryMin ?? null,
      salaryMax: v.salaryMax ?? null,
      currency: v.currency || 'INR',
      nextFollowUpAt: v.nextFollowUpAt ? new Date(v.nextFollowUpAt) : null,
      contactName: v.contactName || null,
      contactEmail: v.contactEmail || null,
      generalNotes: v.generalNotes || null,
    })
  }

  if (records.length === 0) {
    return {
      success: false,
      error:
        skippedDuplicatesCount > 0
          ? `All ${skippedDuplicatesCount} row(s) matched existing applications and were skipped.`
          : 'No valid rows remained to import.',
    }
  }

  await db.application.createMany({
    data: records,
  })

  revalidatePath('/applications')
  revalidatePath('/dashboard')
  revalidatePath('/kanban')

  return {
    success: true,
    importedCount: records.length,
    skippedDuplicatesCount,
    invalidCount,
  }
}
