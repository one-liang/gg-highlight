// Upload through the 上傳檔案 tab: the copy is probed, added, analysed, and removed with the video.
// Several files upload one after another; closing the dialog while they upload asks first, then
// cancels the batch and deletes the copies that were not added.
import fs from 'node:fs'
import path from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { batchRow, chooseInBatch, deleteFromLibrary, FIXTURES_DIR, libraryRow, SAMPLE_EN_MP4, submitBatch, waitForAnalysisDone } from './helpers'

const TITLE = 'sample-en'
const VERTICAL_MP4 = path.join(FIXTURES_DIR, 'vertical.mp4')

const uploadsDir = () => path.join(process.env.GG_E2E_DATA_DIR!, 'uploads')
const listUploads = () => (fs.existsSync(uploadsDir()) ? fs.readdirSync(uploadsDir()).sort() : [])

async function openUploadTab(page: Page) {
  await page.getByRole('button', { name: '加入影片' }).first().click()
  const dialog = page.getByRole('dialog', { name: '加入影片' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('tab', { name: '上傳檔案' }).click()
  return dialog
}

test('uploaded video is analysed and can be removed', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '影片庫', level: 1 })).toBeVisible()
  const dialog = await openUploadTab(page)

  await dialog.locator('input[type="file"]').setInputFiles(SAMPLE_EN_MP4)
  // after the upload the pending list shows the file and its probe result
  const row = batchRow(dialog, 'sample-en.mp4')
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: 60_000 })
  await expect(row).toContainText('1280×720')
  // the Video Date is the file's modification time
  const mtime = fs.statSync(SAMPLE_EN_MP4).mtime
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(mtime).replaceAll('-', '/')
  await expect(row).toContainText(`影片日期 ${day}`)
  // one audio track: nothing to choose
  await expect(row.getByRole('combobox', { name: /分析用音軌/ })).toHaveCount(0)
  await chooseInBatch(dialog, page, 'sample-en.mp4', { language: 'English' })
  await submitBatch(dialog, 1)

  const libRow = await waitForAnalysisDone(page, TITLE)
  await expect(libRow.getByText('上傳', { exact: true })).toBeVisible()
  await expect(libRow.getByTestId('video-date')).toHaveText(`影片日期 ${day}`)

  await libRow.getByRole('link', { name: TITLE, exact: true }).click()
  await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible()
  const transcript = page.locator('section').filter({ has: page.getByRole('heading', { name: '逐字稿' }) })
  await expect(transcript.getByTitle('點一下修改文字').first()).toBeVisible()
  await expect(transcript).toContainText(/hello|welcome|stream/i)

  // the preview of an mp4 upload is the uploaded file itself
  const media = await page.request.get(page.url().replace(/\/videos\/([^/?#]+).*$/, '/api/videos/$1/media'), { headers: { Range: 'bytes=0-99' } })
  expect(media.status()).toBe(206)

  await page.getByRole('link', { name: '影片庫' }).first().click()
  await expect(libraryRow(page, TITLE)).toBeVisible()
  await deleteFromLibrary(page, TITLE)
})

test('several files upload one at a time; closing asks first, then cancels the batch and deletes the copies', async ({ page }) => {
  const before = listUploads()

  await page.goto('/')
  const dialog = await openUploadTab(page)

  // slow the uploads down so the second one is still running when the dialog closes
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 512 * 1024 })
  await dialog.locator('input[type="file"]').setInputFiles([VERTICAL_MP4, SAMPLE_EN_MP4])

  const first = batchRow(dialog, 'vertical.mp4')
  const second = batchRow(dialog, 'sample-en.mp4')
  // one at a time: the first uploads with its own progress bar, the second waits
  await expect(first.getByRole('progressbar')).toBeVisible()
  await expect(first.getByText('已上傳 ')).toBeVisible()
  await expect(second).toContainText('等前面的檔案上傳完')
  await expect(second.getByRole('progressbar')).toHaveCount(0)
  // nothing can be added before every upload is done
  await expect(dialog.getByTestId('add-batch-submit')).toBeDisabled()

  await expect(first).toHaveAttribute('data-status', 'ready', { timeout: 60_000 })
  await expect(second.getByRole('progressbar')).toBeVisible()
  await expect(dialog.getByTestId('add-batch-submit')).toBeDisabled()
  // the first copy is on disk now
  expect(listUploads().length).toBeGreaterThan(before.length)

  // Esc asks first; 繼續 keeps the uploads going
  await page.keyboard.press('Escape')
  const confirm = page.getByRole('dialog', { name: '要取消上傳嗎？' })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: '繼續' }).click()
  await expect(confirm).toBeHidden()
  await expect(dialog).toBeVisible()
  await expect(second.getByRole('progressbar')).toBeVisible()

  // the close button asks too; confirming cancels the batch
  await dialog.getByRole('button', { name: '關閉' }).click()
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: '取消並關閉' }).click()
  await expect(dialog).toBeHidden()
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })

  // the finished copy and the partial one are both removed
  await expect.poll(listUploads, { timeout: 10_000 }).toEqual(before)
  const videos = (await (await page.request.get('/api/videos')).json()) as { title: string }[]
  expect(videos.map(v => v.title)).not.toContain('vertical')

  // reopened, the dialog starts over and closes without asking
  await page.getByRole('button', { name: '加入影片' }).first().click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('tab', { name: '影片資料夾' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

/** Dispatches a file dragover + drop on the first element matching `selector`, like dropping a video from Explorer. */
function dropFile(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const target = document.querySelector(sel)!
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array(4096).fill(7)], 'dropped.mkv', { type: 'video/x-matroska' }))
    // A constructed DataTransfer ignores dropEffect writes; record them instead, starting from what
    // the browser starts a real file drag with.
    let dropEffect = 'copy'
    Object.defineProperty(dt, 'dropEffect', { configurable: true, get: () => dropEffect, set: (v: string) => { dropEffect = v } })
    const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })
    target.dispatchEvent(over)
    const effectAfterOver = dropEffect
    const drop = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })
    target.dispatchEvent(drop)
    // not cancelled = the browser would open the file in place of the app
    return { over: over.defaultPrevented, drop: drop.defaultPrevented, dropEffect: effectAfterOver }
  }, selector)
}

test('a video dropped outside the upload drop zone does not replace the app; the drop zone takes it', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '影片庫', level: 1 })).toBeVisible()
  expect(await dropFile(page, 'main')).toEqual({ over: true, drop: true, dropEffect: 'none' })

  await page.getByRole('button', { name: '加入影片' }).first().click()
  const dialog = page.getByRole('dialog', { name: '加入影片' })
  await expect(dialog).toBeVisible()
  // the 影片資料夾 tab is shown: there is no upload drop zone
  expect(await dropFile(page, '[role="dialog"]')).toEqual({ over: true, drop: true, dropEffect: 'none' })

  await dialog.getByRole('tab', { name: '上傳檔案' }).click()
  await expect(dialog.getByText('把影片拖到這裡，或點一下選擇檔案')).toBeVisible()
  const zone = await dropFile(page, '[role="dialog"] label:has(input[type="file"])')
  expect(zone.over).toBe(true)
  expect(zone.drop).toBe(true)
  expect(zone.dropEffect).toBe('copy')
  // the drop zone uploaded the (unreadable) file and its row says why it cannot be used
  const row = batchRow(dialog, 'dropped.mkv')
  await expect(row).toHaveAttribute('data-status', 'failed', { timeout: 30_000 })
  await expect(row.getByTestId('add-batch-row-error')).toContainText('無法讀取這個影片檔：')
  await expect(page).toHaveURL(/\/$/)
})

test('an unreadable upload and a file that is not a video show why, without internal paths', async ({ page }, testInfo) => {
  const broken = testInfo.outputPath('broken.mp4')
  fs.writeFileSync(broken, Buffer.alloc(64 * 1024, 7))
  const notes = testInfo.outputPath('notes.txt')
  fs.writeFileSync(notes, 'not a video')

  await page.goto('/')
  const dialog = await openUploadTab(page)

  // only files that are not videos: the picker says so and stays
  await dialog.locator('input[type="file"]').setInputFiles(notes)
  await expect(dialog.getByText('「notes.txt」看起來不是影片檔。')).toBeVisible()
  await expect(dialog.getByTestId('add-batch-row')).toHaveCount(0)

  await dialog.locator('input[type="file"]').setInputFiles([broken, notes])
  const row = batchRow(dialog, 'broken.mp4')
  await expect(row).toHaveAttribute('data-status', 'failed', { timeout: 30_000 })
  const error = row.getByTestId('add-batch-row-error')
  await expect(error).toContainText('無法讀取這個影片檔：')
  await expect(error).not.toContainText('uploads')
  await expect(error).not.toContainText('無法讀取影片：')
  await expect(batchRow(dialog, 'notes.txt').getByTestId('add-batch-row-error')).toHaveText('「notes.txt」看起來不是影片檔')
  await expect(dialog.getByRole('button', { name: '加入 0 支' })).toBeDisabled()

  // 上一步 goes back to the picker without asking (nothing could be added)
  await dialog.getByRole('button', { name: '上一步' }).click()
  await expect(dialog.getByText('把影片拖到這裡，或點一下選擇檔案')).toBeVisible()
})
