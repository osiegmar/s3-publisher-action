import * as core from '@actions/core'
import { formatElapsed, formatSize } from './types.js'

export type SyncResult = {
  bucket: string
  prefix: string
  dryRun: boolean
  newCount: number
  newBytes: number
  modifiedCount: number
  modifiedBytes: number
  deletedCount: number
  orphanedKeptCount: number
  unchangedCount: number
  elapsedMs: number
}

// Counts describe what was (or, in a dry run, would have been) done;
// `changed` reports whether the bucket was actually modified.
export function setOutputs(result: SyncResult): void {
  const changes = result.newCount + result.modifiedCount + result.deletedCount
  core.setOutput('changed', !result.dryRun && changes > 0)
  core.setOutput('new-count', result.newCount)
  core.setOutput('modified-count', result.modifiedCount)
  core.setOutput('deleted-count', result.deletedCount)
}

export function notifyDryRun(result: SyncResult): void {
  if (result.dryRun) {
    core.notice(`Dry run – no changes were made to ${destination(result)}`, {
      title: 'S3 Publisher'
    })
  }
}

// The summary is a convenience: failing to write it (e.g. when run outside
// GitHub Actions) must not fail an otherwise successful sync.
export async function writeSummary(result: SyncResult): Promise<void> {
  const deleted =
    result.orphanedKeptCount > 0
      ? `${result.orphanedKeptCount} orphaned (kept, 'delete-orphaned' disabled)`
      : String(result.deletedCount)

  const summary = core.summary.addHeading(
    `S3 Publisher${result.dryRun ? ' (dry run)' : ''}`,
    2
  )
  if (result.dryRun) {
    summary.addRaw('<p><strong>Dry run – no changes were made.</strong></p>')
  }

  try {
    await summary
      .addTable([
        [
          { data: 'Files', header: true },
          { data: 'Count', header: true },
          { data: 'Size', header: true }
        ],
        ['New', String(result.newCount), formatSize(result.newBytes)],
        [
          'Modified',
          String(result.modifiedCount),
          formatSize(result.modifiedBytes)
        ],
        ['Deleted', deleted, '–'],
        ['Unchanged', String(result.unchangedCount), '–']
      ])
      .addRaw(
        `<p>Destination: <code>${escapeHtml(destination(result))}</code> · ` +
          `Duration: ${formatElapsed(result.elapsedMs)}</p>`
      )
      .write()
  } catch (error) {
    core.warning(
      `Could not write job summary: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

function destination(result: SyncResult): string {
  return `s3://${result.bucket}/${result.prefix}`
}

// Summary content is raw HTML; S3 keys may contain &, < and >.
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
