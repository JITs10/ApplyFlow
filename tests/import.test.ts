import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_IMPORT_ROWS,
  buildImportPreviewRows,
  makeDuplicateKey,
  normalizeApplicationStatus,
  normalizeGoogleSheetCsvUrl,
  normalizeImportDate,
  parseSpreadsheetCsv,
} from '../src/lib/import/csv.ts'
import { CSV_HEADERS, generateApplicationsCsv } from '../src/lib/export/csv.ts'

test('Google Sheet URL normalization & validation', async (t) => {
  await t.test('converts standard /edit URL into CSV export URL', () => {
    const res = normalizeGoogleSheetCsvUrl(
      'https://docs.google.com/spreadsheets/d/1YO2TcQ0eCHOkEcW35wXfedfcxu-a6j5bCQGeD3sMy7E/edit?usp=sharing'
    )
    assert.equal(res.ok, true)
    if (res.ok) {
      assert.equal(
        res.exportUrl,
        'https://docs.google.com/spreadsheets/d/1YO2TcQ0eCHOkEcW35wXfedfcxu-a6j5bCQGeD3sMy7E/export?format=csv'
      )
    }
  })

  await t.test('preserves gid from query param or URL hash', () => {
    const queryRes = normalizeGoogleSheetCsvUrl(
      'https://docs.google.com/spreadsheets/d/abc123_XYZ/edit?gid=456789#gid=456789'
    )
    assert.equal(queryRes.ok, true)
    if (queryRes.ok) {
      assert.equal(
        queryRes.exportUrl,
        'https://docs.google.com/spreadsheets/d/abc123_XYZ/export?format=csv&gid=456789'
      )
    }

    const hashRes = normalizeGoogleSheetCsvUrl(
      'https://docs.google.com/spreadsheets/d/abc123_XYZ/edit#gid=998877'
    )
    assert.equal(hashRes.ok, true)
    if (hashRes.ok) {
      assert.equal(
        hashRes.exportUrl,
        'https://docs.google.com/spreadsheets/d/abc123_XYZ/export?format=csv&gid=998877'
      )
    }
  })

  await t.test('rejects non-HTTPS, private hosts, and non-Google domains', () => {
    assert.equal(
      normalizeGoogleSheetCsvUrl('http://docs.google.com/spreadsheets/d/abc/edit').ok,
      false
    )
    assert.equal(
      normalizeGoogleSheetCsvUrl('https://localhost/spreadsheets/d/abc/edit').ok,
      false
    )
    assert.equal(
      normalizeGoogleSheetCsvUrl('https://evil.example.com/spreadsheets/d/abc/edit').ok,
      false
    )
    assert.equal(
      normalizeGoogleSheetCsvUrl('https://docs.google.com/document/d/abc/edit').ok,
      false
    )
  })
})

test('Messy spreadsheet parsing & preview generation', async (t) => {
  await t.test('detects header row below banners, maps Role/Date/Platform, and skips Total rows', () => {
    const messyCsv = [
      'Job Application Tracker 2026,,,,',
      'Curated public tracker,,,,',
      ',,,,',
      'Summary Stats,Total: 2,,,',
      ',,,,',
      ',,,,',
      ',,,,',
      ',,,,',
      ',,,,',
      ',,,,',
      'S.No,Date,Platform,Company,Role',
      '1,15/03/2026,LinkedIn,Vercel,Frontend Engineer',
      '2,2026-03-20,Wellfound,Stripe,Backend Engineer',
      'Total Applications,2,,,',
    ].join('\n')

    const parsed = parseSpreadsheetCsv(messyCsv)
    assert.equal(parsed.ok, true)
    if (!parsed.ok) return

    assert.equal(parsed.headerRowIndex, 10)
    assert.equal(parsed.rawRows.length, 2)
    assert.equal(parsed.suggestedMapping.applicationDate, 1)
    assert.equal(parsed.suggestedMapping.platform, 2)
    assert.equal(parsed.suggestedMapping.company, 3)
    assert.equal(parsed.suggestedMapping.jobTitle, 4)

    const existing = new Set([makeDuplicateKey('stripe', 'backend engineer')])
    const preview = buildImportPreviewRows(parsed.rawRows, parsed.suggestedMapping, existing, true)

    assert.equal(preview.length, 2)
    assert.equal(preview[0].company, 'Vercel')
    assert.equal(preview[0].jobTitle, 'Frontend Engineer')
    assert.equal(preview[0].platform, 'LinkedIn')
    assert.equal(preview[0].applicationDate, '2026-03-15')
    assert.equal(preview[0].status, 'APPLIED')
    assert.equal(preview[0].currency, 'INR')
    assert.equal(preview[0].duplicateReason, null)
    assert.equal(preview[0].included, true)

    assert.equal(preview[1].company, 'Stripe')
    assert.equal(preview[1].duplicateReason, 'existing')
    assert.equal(preview[1].included, false)
  })

  await t.test('flags in-file duplicates and validation errors accurately', () => {
    const csv = [
      'Company,Job Title,Job Posting URL,Status',
      'Linear,Product Engineer,https://linear.app/jobs,Interview',
      'linear,product engineer,https://linear.app/jobs,Applied',
      ',Missing Company,not-a-url,OA',
    ].join('\n')

    const parsed = parseSpreadsheetCsv(csv)
    assert.equal(parsed.ok, true)
    if (!parsed.ok) return

    const preview = buildImportPreviewRows(parsed.rawRows, parsed.suggestedMapping, new Set(), true)
    assert.equal(preview.length, 3)
    assert.equal(preview[0].status, 'INTERVIEW')
    assert.equal(preview[0].included, true)
    assert.equal(preview[1].duplicateReason, 'in_file')
    assert.equal(preview[1].included, false)
    assert.equal(preview[2].error, 'Company name is required')
    assert.equal(preview[2].included, false)
  })

  await t.test('enforces the 200-row import cap cleanly', () => {
    const lines = ['Company,Role,Platform']
    for (let i = 1; i <= MAX_IMPORT_ROWS + 25; i++) {
      lines.push(`Company ${i},Engineer ${i},LinkedIn`)
    }

    const parsed = parseSpreadsheetCsv(lines.join('\n'))
    assert.equal(parsed.ok, true)
    if (!parsed.ok) return

    assert.equal(parsed.truncated, true)
    assert.equal(parsed.totalRowsBeforeCap, MAX_IMPORT_ROWS + 25)
    assert.equal(parsed.rawRows.length, MAX_IMPORT_ROWS)
  })

  await t.test('normalizes dates and statuses consistently', () => {
    assert.equal(normalizeImportDate('2026-04-09'), '2026-04-09')
    assert.equal(normalizeImportDate('25/12/2025'), '2025-12-25')
    assert.equal(normalizeApplicationStatus('OA'), 'ASSESSMENT')
    assert.equal(normalizeApplicationStatus(''), 'APPLIED')
    assert.equal(normalizeApplicationStatus('Offered'), 'OFFER')
  })
})

test('CSV export includes Platform column', () => {
  assert.equal(CSV_HEADERS.includes('Platform'), true)
  const csv = generateApplicationsCsv([
    {
      company: 'Razorpay',
      jobTitle: 'Backend Developer',
      platform: 'Internshala',
      status: 'APPLIED',
      currency: 'INR',
    },
  ])
  assert.equal(csv.split('\n')[0].includes('Platform'), true)
  assert.equal(csv.includes('"Internshala"'), true)
})
