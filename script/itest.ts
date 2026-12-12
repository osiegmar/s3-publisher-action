// Integration test helper for the test-action job in ci.yml, run against an
// S3-compatible server (RustFS). The action itself runs as a workflow step;
// this script only prepares the bucket and checks what the action left there.
//
//   node script/itest.ts prepare <site-dir>   create bucket, orphan and files
//   node script/itest.ts verify untouched     state after the dry run
//   node script/itest.ts verify synced        state after the real run
import {
  CreateBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'
import { mkdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'

const BUCKET = 'itest'
const PREFIX = 'site/'
const ORPHAN = `${PREFIX}orphan.txt`
// big.bin is above the action's 16 MiB part size, so its upload and the ETag
// comparison on the next run go through the multipart code path.
const SITE_FILES: Record<string, () => string | Buffer> = {
  'index.html': () => '<!doctype html><link rel="stylesheet" href="css/a.css">',
  'css/a.css': () => 'body { color: green }',
  'js/app.js': () => 'console.log(1)',
  'big.bin': () => randomBytes(20 * 1024 * 1024)
}
const SITE_KEYS = Object.keys(SITE_FILES)
  .map((k) => PREFIX + k)
  .sort()

const client = new S3Client({})

async function waitForServer(): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await client.send(new CreateBucketCommand({ Bucket: BUCKET }))
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
}

async function prepare(siteDir: string): Promise<void> {
  for (const [file, content] of Object.entries(SITE_FILES)) {
    mkdirSync(dirname(join(siteDir, file)), { recursive: true })
    writeFileSync(join(siteDir, file), content())
  }
  await waitForServer()
  await client.send(
    new PutObjectCommand({ Bucket: BUCKET, Key: ORPHAN, Body: 'orphan' })
  )
}

async function listKeys(): Promise<string[]> {
  const response = await client.send(
    new ListObjectsV2Command({ Bucket: BUCKET, Prefix: PREFIX })
  )
  return (response.Contents ?? []).map((o) => o.Key ?? '').sort()
}

function assertEqual(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`)
  console.log(`ok: ${what} = ${a}`)
}

async function verify(state: string): Promise<void> {
  const keys = await listKeys()
  if (state === 'untouched') {
    assertEqual(keys, [ORPHAN], 'keys after dry run')
    return
  }
  if (state !== 'synced') throw new Error(`Unknown state: ${state}`)

  assertEqual(keys, SITE_KEYS, 'keys after sync')

  const html = await client.send(
    new HeadObjectCommand({ Bucket: BUCKET, Key: `${PREFIX}index.html` })
  )
  assertEqual(html.CacheControl, 'no-cache', 'index.html Cache-Control')
  assertEqual(
    html.ContentType,
    'text/html; charset=utf-8',
    'index.html Content-Type'
  )

  const css = await client.send(
    new HeadObjectCommand({ Bucket: BUCKET, Key: `${PREFIX}css/a.css` })
  )
  assertEqual(
    css.CacheControl,
    'public, max-age=31536000, immutable',
    'a.css Cache-Control'
  )
  assertEqual(css.ContentType, 'text/css; charset=utf-8', 'a.css Content-Type')
}

const [command, arg] = process.argv.slice(2)
if (command === 'prepare') await prepare(arg)
else if (command === 'verify') await verify(arg)
else throw new Error(`Unknown command: ${command}`)
