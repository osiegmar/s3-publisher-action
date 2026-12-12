import { jest } from '@jest/globals'

const mockSetOutput = jest.fn()
const mockNotice = jest.fn()
const mockWarning = jest.fn()
const mockSummaryWrite = jest.fn<() => Promise<unknown>>()
const mockAddHeading = jest.fn().mockReturnThis()
const mockAddRaw = jest.fn().mockReturnThis()
const mockAddTable = jest.fn().mockReturnThis()

jest.unstable_mockModule('@actions/core', () => ({
  setOutput: mockSetOutput,
  notice: mockNotice,
  warning: mockWarning,
  summary: {
    addHeading: mockAddHeading,
    addRaw: mockAddRaw,
    addTable: mockAddTable,
    write: mockSummaryWrite
  }
}))

const { setOutputs, notifyDryRun, writeSummary } =
  await import('../src/report.js')
type SyncResult = import('../src/report.js').SyncResult

const result: SyncResult = {
  bucket: 'my-bucket',
  prefix: 'docs/',
  dryRun: false,
  newCount: 2,
  newBytes: 2048,
  modifiedCount: 1,
  modifiedBytes: 100,
  deletedCount: 0,
  orphanedKeptCount: 0,
  unchangedCount: 5,
  elapsedMs: 1500
}

beforeEach(() => {
  jest.clearAllMocks()
  mockSummaryWrite.mockResolvedValue(undefined)
})

describe('setOutputs', () => {
  it('should report counts and changed', () => {
    setOutputs(result)

    expect(mockSetOutput).toHaveBeenCalledWith('changed', true)
    expect(mockSetOutput).toHaveBeenCalledWith('new-count', 2)
    expect(mockSetOutput).toHaveBeenCalledWith('modified-count', 1)
    expect(mockSetOutput).toHaveBeenCalledWith('deleted-count', 0)
  })

  it('should report unchanged when nothing was synced', () => {
    setOutputs({ ...result, newCount: 0, modifiedCount: 0 })

    expect(mockSetOutput).toHaveBeenCalledWith('changed', false)
  })

  it('should never report changed in a dry run', () => {
    setOutputs({ ...result, dryRun: true })

    expect(mockSetOutput).toHaveBeenCalledWith('changed', false)
    expect(mockSetOutput).toHaveBeenCalledWith('new-count', 2)
  })
})

describe('notifyDryRun', () => {
  it('should add a notice in a dry run', () => {
    notifyDryRun({ ...result, dryRun: true })

    expect(mockNotice).toHaveBeenCalledWith(
      'Dry run – no changes were made to s3://my-bucket/docs/',
      { title: 'S3 Publisher' }
    )
  })

  it('should stay silent otherwise', () => {
    notifyDryRun(result)

    expect(mockNotice).not.toHaveBeenCalled()
  })
})

describe('writeSummary', () => {
  it('should write a table of the sync result', async () => {
    await writeSummary(result)

    expect(mockAddHeading).toHaveBeenCalledWith('S3 Publisher', 2)
    const rows = mockAddTable.mock.calls[0][0] as unknown[][]
    expect(rows.slice(1)).toEqual([
      ['New', '2', '2.0 KiB'],
      ['Modified', '1', '100 B'],
      ['Deleted', '0', '–'],
      ['Unchanged', '5', '–']
    ])
    expect(mockAddRaw).toHaveBeenCalledWith(
      '<p>Destination: <code>s3://my-bucket/docs/</code> · Duration: 1.5s</p>'
    )
    expect(mockSummaryWrite).toHaveBeenCalled()
    expect(mockWarning).not.toHaveBeenCalled()
  })

  it('should mark a dry run and kept orphans', async () => {
    await writeSummary({ ...result, dryRun: true, orphanedKeptCount: 3 })

    expect(mockAddHeading).toHaveBeenCalledWith('S3 Publisher (dry run)', 2)
    expect(mockAddRaw).toHaveBeenCalledWith(
      '<p><strong>Dry run – no changes were made.</strong></p>'
    )
    const rows = mockAddTable.mock.calls[0][0] as unknown[][]
    expect(rows[3]).toEqual([
      'Deleted',
      "3 orphaned (kept, 'delete-orphaned' disabled)",
      '–'
    ])
  })

  it('should escape the destination', async () => {
    await writeSummary({ ...result, prefix: 'a&b<c>/' })

    expect(mockAddRaw).toHaveBeenCalledWith(
      '<p>Destination: <code>s3://my-bucket/a&amp;b&lt;c&gt;/</code> ·' +
        ' Duration: 1.5s</p>'
    )
  })

  it('should only warn when the summary cannot be written', async () => {
    mockSummaryWrite.mockRejectedValue(new Error('no GITHUB_STEP_SUMMARY'))

    await writeSummary(result)

    expect(mockWarning).toHaveBeenCalledWith(
      'Could not write job summary: no GITHUB_STEP_SUMMARY'
    )
  })

  it('should stringify non-Error failures', async () => {
    mockSummaryWrite.mockRejectedValue('boom')

    await writeSummary(result)

    expect(mockWarning).toHaveBeenCalledWith(
      'Could not write job summary: boom'
    )
  })
})
