// 合集 (issue #3) through the UI: a new Compilation from the nav, renamed; selected Highlights of two
// videos picked (with the Video Date filter) and kept in time order; ↓ and drag switch to 手動排序 and
// 依時間重新排序 goes back; the chapter hint; an Export at 原比例 with the files to download; a refused
// Export names the segment whose video file is gone; the removal dialog of a video says what happens to
// the Compilation; deleting the Compilation.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Locator, type Page, test } from '@playwright/test'
import type { CompilationSummary, Highlight, Settings, SourceVideo } from '../../shared/types/domain'
import { EXPORT_TIMEOUT, FIXTURES_DIR, libraryRow, shot, waitForAnalysisFinished } from './helpers'

const OLDER = 'comp-older'
const NEWER = 'comp-newer'
const NAME = '十一月精華'

let folder = ''
let watchFoldersBefore: string[] | null = null

function place(fixture: string, name: string, mtime: string): string {
  const file = path.join(folder, name)
  fs.copyFileSync(path.join(FIXTURES_DIR, fixture), file)
  const time = new Date(mtime)
  fs.utimesSync(file, time, time)
  return file
}

test.afterEach(async ({ request }) => {
  const compilations = (await (await request.get('/api/compilations')).json()) as CompilationSummary[]
  for (const c of compilations) await request.delete(`/api/compilations/${encodeURIComponent(c.id)}`)
  if (folder) {
    const videos = (await (await request.get('/api/videos')).json()) as SourceVideo[]
    for (const v of videos.filter(v => v.filePath?.startsWith(folder))) await request.delete(`/api/videos/${encodeURIComponent(v.id)}`)
  }
  if (watchFoldersBefore) {
    await request.put('/api/settings', { data: { watchFolders: watchFoldersBefore } })
    watchFoldersBefore = null
  }
  if (folder) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
  folder = ''
})

function items(page: Page): Locator {
  return page.getByTestId('compilation-item')
}

/** The rows of the Compilation as 「title range」, in order. */
async function order(page: Page): Promise<string[]> {
  return items(page).evaluateAll(rows => rows.map((row) => {
    const title = row.querySelector('p')?.textContent?.trim() ?? ''
    const range = row.querySelector('.font-mono')?.textContent?.trim() ?? ''
    return `${title} ${range}`
  }))
}

function pickerRow(page: Page, title: string, range: string): Locator {
  return page.getByTestId('picker-row').filter({ hasText: title }).filter({ hasText: range })
}

test('a Compilation of two videos: pick, order, export, refuse a missing file, delete', async ({ page, request }, testInfo) => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-e2e-comp-'))
  const older = place('sample-en.mp4', `${OLDER}.mp4`, '2026-11-01T21:00:00+08:00')
  const newer = place('vertical.mp4', `${NEWER}.mp4`, '2026-11-15T21:00:00+08:00')
  const settings = (await (await request.get('/api/settings')).json()) as Settings
  watchFoldersBefore = settings.watchFolders
  expect((await request.put('/api/settings', { data: { watchFolders: [...settings.watchFolders, folder] } })).ok()).toBe(true)

  const videos: SourceVideo[] = []
  for (const filePath of [older, newer]) {
    const res = await request.post('/api/videos', { data: { sourceKind: 'watch-folder', filePath, language: 'en', audioTrack: 0 } })
    expect(res.ok(), await res.text()).toBe(true)
    videos.push(await res.json() as SourceVideo)
  }
  for (const v of videos) expect((await waitForAnalysisFinished(request, v.id)).analysis.status).toBe('done')
  const [videoOlder, videoNewer] = videos as [SourceVideo, SourceVideo]
  for (const [video, start, end] of [[videoOlder, 1, 3], [videoOlder, 5, 7], [videoNewer, 0.5, 2]] as const) {
    const res = await request.post(`/api/videos/${video.id}/highlights`, { data: { start, end } })
    expect(res.ok(), await res.text()).toBe(true)
    expect((await res.json() as Highlight).status).toBe('selected')
  }

  // a new Compilation from the nav
  await page.goto('/')
  await page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '合集' }).click()
  await expect(page.getByRole('heading', { name: '合集', level: 1 })).toBeVisible()
  await expect(page.getByText('還沒有合集')).toBeVisible()
  await page.getByTestId('create-compilation').click()
  await expect(page).toHaveURL(/\/compilations\/[^/]+$/)
  await expect(page.getByTestId('compilation-name')).toHaveText(/^合集 \d{4}-\d{2}-\d{2}$/)
  await expect(page.getByTestId('export-compilation')).toBeDisabled()

  await page.getByRole('button', { name: '重新命名合集' }).click()
  const rename = page.getByRole('dialog', { name: '重新命名合集' })
  await rename.getByTestId('compilation-name-input').fill(NAME)
  await rename.getByRole('button', { name: '儲存' }).click()
  await expect(rename).toBeHidden()
  await expect(page.getByTestId('compilation-name')).toHaveText(NAME)

  // the picker: the Video Date filter, then add newest first; the list keeps time order
  const picker = page.getByTestId('compilation-picker')
  await expect(pickerRow(page, OLDER, '0:01.0 – 0:03.0')).toBeVisible()
  await picker.getByTestId('picker-date-from').fill('2026-11-10')
  await expect(page.getByTestId('picker-row')).toHaveCount(1)
  await expect(page.getByTestId('picker-row')).toContainText(NEWER)
  await picker.getByRole('button', { name: '清除篩選' }).click()
  await expect(pickerRow(page, OLDER, '0:05.0 – 0:07.0')).toBeVisible()

  await pickerRow(page, NEWER, '0:00.5 – 0:02.0').getByTestId('add-to-compilation').click()
  await expect(items(page)).toHaveCount(1)
  await pickerRow(page, OLDER, '0:05.0 – 0:07.0').getByTestId('add-to-compilation').click()
  await expect(items(page)).toHaveCount(2)
  await pickerRow(page, OLDER, '0:01.0 – 0:03.0').getByTestId('add-to-compilation').click()
  await expect(items(page)).toHaveCount(3)
  await expect(pickerRow(page, OLDER, '0:01.0 – 0:03.0')).toContainText('已加入')
  const chronological = [`${OLDER} 0:01.0 – 0:03.0`, `${OLDER} 0:05.0 – 0:07.0`, `${NEWER} 0:00.5 – 0:02.0`]
  await expect.poll(() => order(page)).toEqual(chronological)
  await expect(page.getByTestId('compilation-order')).toHaveText('依時間排序')
  await expect(page.getByTestId('chapter-hint')).toContainText('有 3 段不到 10 秒')

  // preview: a picker row plays from its own video
  await pickerRow(page, NEWER, '0:00.5 – 0:02.0').getByRole('button', { name: /播放「comp-newer」/ }).click()
  await expect(page.getByTestId('compilation-player')).toHaveAttribute('src', `/api/videos/${encodeURIComponent(videoNewer.id)}/media`)

  // ↓ and drag switch to 手動排序; 依時間重新排序 goes back
  await items(page).first().getByRole('button', { name: '把第 1 段往後移' }).click()
  await expect.poll(() => order(page)).toEqual([chronological[1], chronological[0], chronological[2]])
  await expect(page.getByTestId('compilation-order')).toHaveText('手動排序')
  await items(page).nth(2).dragTo(items(page).first())
  await expect.poll(() => order(page)).toEqual([chronological[2], chronological[1], chronological[0]])
  await page.reload()
  await expect.poll(() => order(page)).toEqual([chronological[2], chronological[1], chronological[0]])
  await page.getByRole('button', { name: '依時間重新排序' }).click()
  await expect.poll(() => order(page)).toEqual(chronological)
  await expect(page.getByTestId('compilation-order')).toHaveText('依時間排序')
  await shot(page, testInfo, 'compilation-page')

  // Export at 原比例
  await page.getByTestId('export-compilation').click()
  const modal = page.getByRole('dialog', { name: '輸出合集' })
  await expect(modal).toContainText('3 段（來自 2 支影片）')
  await expect(modal.getByRole('radio', { name: /模糊背景/ })).toBeChecked()
  await expect(modal.locator('label').filter({ hasText: '模糊背景' })).toContainText('建議')
  await modal.locator('label').filter({ hasText: '原比例' }).click()
  await expect(modal).toContainText('橫式 1920×1080')
  await shot(page, testInfo, 'compilation-export-modal')
  await modal.getByTestId('start-compilation-export').click()
  await expect(modal).toBeHidden()
  const clip = page.getByTestId('compilation-clip').first()
  await expect(clip).toBeVisible()
  await expect(clip.getByText('完成', { exact: true })).toBeVisible({ timeout: EXPORT_TIMEOUT })
  await expect(clip).toContainText('1920×1080・30 fps')
  await expect(clip).toContainText('3 段（2 支影片）')
  await expect(clip.getByRole('link', { name: '下載影片' })).toHaveAttribute('href', /\/api\/compilation-clips\/[^/]+\/file\?download=1$/)
  await expect(clip.getByRole('link', { name: '下載字幕' })).toHaveAttribute('href', /\/srt$/)
  const chaptersHref = await clip.getByRole('link', { name: '章節時間表' }).getAttribute('href')
  const chapters = await request.get(chaptersHref!)
  expect(await chapters.text()).toBe(`00:00 ${OLDER}\n00:02 ${OLDER}\n00:04 ${NEWER}\n`)
  await clip.getByText('組成片段').click()
  await expect(clip.locator('ol li')).toHaveCount(3)
  await shot(page, testInfo, 'compilation-clip-done')

  // a refused Export names the segment whose file is gone and marks its row
  fs.renameSync(newer, `${newer}.away`)
  try {
    await page.getByTestId('export-compilation').click()
    await modal.getByTestId('start-compilation-export').click()
    const refusal = modal.getByTestId('compilation-export-refusal')
    await expect(refusal).toContainText('有 1 段找不到影片檔：')
    await expect(refusal).toContainText(`・「${NEWER}」0:00 – 0:02`)
    await expect(items(page).nth(2).getByTestId('compilation-item-problem')).toHaveText('找不到影片檔')
    await modal.getByRole('button', { name: '取消' }).click()
  }
  finally {
    fs.renameSync(`${newer}.away`, newer)
  }

  // the removal dialog of a video tells what happens to the Compilation
  await page.goto('/')
  await libraryRow(page, NEWER).getByRole('button', { name: '從影片庫移除' }).click()
  const remove = page.getByRole('dialog', { name: '從影片庫移除？' })
  await expect(remove.getByTestId('delete-video-compilations')).toHaveText('會從 1 個合集移除這支影片的片段。')
  await expect(remove).toContainText('出現在 1 支已輸出的合集剪輯裡')
  await remove.getByRole('button', { name: '取消' }).click()

  // deleting the Compilation
  await page.goto('/compilations')
  const row = page.getByTestId('compilation-list').locator('li').filter({ hasText: NAME })
  await expect(row).toContainText('3 段')
  await expect(row).toContainText('已輸出 1 支')
  await row.getByRole('button', { name: `刪除「${NAME}」` }).click()
  const del = page.getByRole('dialog', { name: '刪除合集？' })
  await expect(del).toContainText('會一起刪掉這個合集輸出的 1 支剪輯')
  await del.getByTestId('confirm-delete-compilation').click()
  await expect(del).toBeHidden()
  await expect(page.getByText('還沒有合集')).toBeVisible()
  // the videos and Highlights stay
  expect(((await (await request.get(`/api/videos/${videoOlder.id}/highlights`)).json()) as Highlight[]).length).toBeGreaterThanOrEqual(2)
})
