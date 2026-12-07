'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import type { ApplicationStatus, WorkMode } from '@prisma/client'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/applications/StatusBadge'
import { deleteApplications } from '@/actions/applications'
import { GUEST_RESTRICTION_ERROR, showGuestSignInWarning } from '@/lib/guest-warning'
import { formatDate } from '@/lib/utils'
import { ChevronRight, Loader2, Trash2 } from 'lucide-react'

export interface ApplicationListItem {
  id: string
  company: string
  jobTitle: string
  platform: string | null
  status: ApplicationStatus
  applicationDate: string | null
  location: string | null
  workMode: WorkMode | null
  nextFollowUpAt: string | null
}

interface ApplicationsTableProps {
  applications: ApplicationListItem[]
}

export function ApplicationsTable({ applications }: ApplicationsTableProps) {
  const router = useRouter()
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const visibleIds = applications.map((a) => a.id)
  const visibleSelectedCount = visibleIds.filter((id) => selectedIds.includes(id)).length
  const allVisibleSelected = visibleIds.length > 0 && visibleSelectedCount === visibleIds.length

  const toggleAllVisible = (checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])))
    } else {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)))
    }
  }

  const toggleRow = (id: string, checked: boolean) => {
    setSelectedIds((prev) =>
      checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((item) => item !== id)
    )
  }

  const handleConfirmDelete = async () => {
    if (!pendingDeleteIds || pendingDeleteIds.length === 0) return

    setIsDeleting(true)
    try {
      const res = await deleteApplications(pendingDeleteIds)
      if (!res?.success) {
        if (res?.error === GUEST_RESTRICTION_ERROR) {
          showGuestSignInWarning(res.message)
        } else {
          toast.error(res?.error || 'Failed to delete applications')
        }
        return
      }

      const deletedSet = new Set(pendingDeleteIds)
      setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)))
      const count = res.deletedCount ?? pendingDeleteIds.length
      toast.success(`Deleted ${count} application${count === 1 ? '' : 's'}.`)
      setPendingDeleteIds(null)
      router.refresh()
    } catch {
      toast.error('Failed to delete applications')
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <>
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/50 px-4 py-2.5 text-xs">
          <span className="font-medium text-foreground">
            {selectedIds.length} application{selectedIds.length === 1 ? '' : 's'} selected
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedIds([])}
              className="h-8 text-xs"
            >
              Clear
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setPendingDeleteIds(selectedIds)}
              className="h-8 gap-1.5 text-xs"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Selected ({selectedIds.length})
            </Button>
          </div>
        </div>
      )}

      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 text-center">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={(e) => toggleAllVisible(e.target.checked)}
                  aria-label="Select all applications on this page"
                  title="Select all on this page"
                  className="cursor-pointer rounded border-input"
                />
              </TableHead>
              <TableHead>Company &amp; Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden md:table-cell">Applied Date</TableHead>
              <TableHead className="hidden lg:table-cell">Location</TableHead>
              <TableHead className="hidden sm:table-cell">Next Follow-up</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {applications.map((app) => {
              const isSelected = selectedIds.includes(app.id)
              return (
                <TableRow
                  key={app.id}
                  data-state={isSelected ? 'selected' : undefined}
                >
                  <TableCell className="text-center">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={(e) => toggleRow(app.id, e.target.checked)}
                      aria-label={`Select ${app.company} ${app.jobTitle}`}
                      className="cursor-pointer rounded border-input"
                    />
                  </TableCell>
                  <TableCell>
                    <Link
                      href={`/applications/${app.id}`}
                      className="font-medium hover:underline flex items-center gap-2.5"
                    >
                      <span className="w-6 h-6 rounded bg-muted border font-mono font-bold text-[10px] flex items-center justify-center shrink-0">
                        {app.company.charAt(0).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <span className="font-semibold text-foreground block truncate">{app.company}</span>
                        <span className="text-xs text-muted-foreground block truncate">
                          {app.jobTitle}
                          {app.platform ? ` • ${app.platform}` : ''}
                        </span>
                      </div>
                    </Link>
                  </TableCell>

                  <TableCell>
                    <StatusBadge status={app.status} />
                  </TableCell>

                  <TableCell className="hidden md:table-cell text-muted-foreground text-xs font-mono">
                    {formatDate(app.applicationDate)}
                  </TableCell>

                  <TableCell className="hidden lg:table-cell text-muted-foreground text-xs">
                    {app.location || '—'}
                    {app.workMode && ` (${app.workMode})`}
                  </TableCell>

                  <TableCell className="hidden sm:table-cell text-muted-foreground text-xs font-mono">
                    {formatDate(app.nextFollowUpAt)}
                  </TableCell>

                  <TableCell className="text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => setPendingDeleteIds([app.id])}
                        aria-label={`Delete ${app.company} ${app.jobTitle}`}
                        title="Delete application"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="sm" asChild>
                        <Link href={`/applications/${app.id}`}>
                          <span className="sr-only sm:not-sr-only sm:mr-1">View</span>
                          <ChevronRight className="h-4 w-4" />
                        </Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <Dialog
        open={Boolean(pendingDeleteIds && pendingDeleteIds.length > 0)}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setPendingDeleteIds(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Delete {pendingDeleteIds?.length === 1 ? 'Application' : `${pendingDeleteIds?.length ?? 0} Applications`}
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete{' '}
              {pendingDeleteIds?.length === 1
                ? 'this application'
                : `these ${pendingDeleteIds?.length ?? 0} selected applications`}
              ? This will permanently remove them along with any linked interviews and follow-ups.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPendingDeleteIds(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmDelete}
              disabled={isDeleting}
              className="gap-2"
            >
              {isDeleting && <Loader2 className="h-4 w-4 animate-spin" />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
