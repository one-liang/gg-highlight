// Shared steps for the e2e specs.
import fs from 'node:fs'
import path from 'node:path'
import { type APIRequestContext, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import type { SourceVideo } from '../../shared/types/domain'
import { FIXTURES_DIR } from '../fixtures/make-fixtures.mjs'

export { FIXTURES_DIR }
export const SAMPLE_EN_MKV = path.join(FIXTURES_DIR, 'sample-en.mkv')
export const SAMPLE_EN_MP4 = path.join(FIXTURES_DIR, 'sample-en.mp4')
/** 60 s: Chinese speech at 0–17 s, quiet game audio, a loud burst at 40–46 s (one audio track). */
export const HIGHLIGHTS_ZH_MKV = path.join(FIXTURES_DIR, 'highlights-zh.mkv')

/** Analysis with the tiny model on CPU, plus the preview remux. */
export const ANALYSIS_TIMEOUT = 3 * 60_000
/** One libx264 export of a ~10 s 1080x1920 clip. */
export const EXPORT_TIMEOUT = 3 * 60_000

/**
 * Full-page screenshot attached to the report; also written to $E2E_SHOTS_DIR/<name>.png when set
 * (for looking at the pages without opening the report).
 */
export async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  // the header and the transcript column are sticky: capture from the top, without hover tooltips
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.scrollTo(0, 0))
  const body = await page.screenshot({ fullPage: true, animations: 'disabled' })
  await testInfo.attach(name, { body, contentType: 'image/png' })
  const dir = process.env.E2E_SHOTS_DIR
  if (dir) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `${name}.png`), body)
  }
}

/** Row of a video in the library list, found by its title. */
export function libraryRow(page: Page, title: string): Locator {
  return page.locator('li').filter({ has: page.getByRole('link', { name: title, exact: true }) })
}

export type LanguageLabel = 'English' | '中文（含中英夾雜）'

/** A row of the 「加入影片」 pending list, by its name (file name, or YouTube title once read). */
export function batchRow(dialog: Locator, name: string): Locator {
  // the inner locator of has: is matched inside each row, so it must start from the page, not the dialog
  return dialog.getByTestId('add-batch-row').filter({ has: dialog.page().getByTestId('add-batch-row-name').getByText(name, { exact: true }) })
}

/** In the pending list: waits until the row is read, then picks its language (and analysis audio track). */
export async function chooseInBatch(dialog: Locator, page: Page, name: string, opts: { language: LanguageLabel, track?: number }): Promise<void> {
  const row = batchRow(dialog, name)
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: 60_000 })
  const language = row.getByRole('combobox', { name: `「${name}」的語言` })
  await language.click()
  await page.getByRole('option', { name: opts.language, exact: true }).click()
  await expect(language).toContainText(opts.language)
  if (opts.track !== undefined) {
    const track = row.getByRole('combobox', { name: `「${name}」的分析用音軌` })
    await track.click()
    await page.getByRole('option', { name: new RegExp(`^音軌 ${opts.track}：`) }).click()
    await expect(track).toContainText(`音軌 ${opts.track}：`)
  }
}

/** Presses 「加入 N 支」; the dialog closes when nothing failed. */
export async function submitBatch(dialog: Locator, count: number): Promise<void> {
  const button = dialog.getByRole('button', { name: `加入 ${count} 支` })
  await expect(button).toBeEnabled({ timeout: 60_000 })
  await button.click()
  await expect(dialog).toBeHidden()
}

/** 影片資料夾 tab: checks the file, 下一步, picks the language (and track) and adds it. */
export async function addFromWatchFolder(dialog: Locator, page: Page, name: string, opts: { language: LanguageLabel, track?: number }): Promise<void> {
  await dialog.getByRole('checkbox', { name }).check()
  await dialog.getByRole('button', { name: '下一步' }).click()
  await chooseInBatch(dialog, page, name, opts)
  await submitBatch(dialog, 1)
}

/** Waits until the library row shows the analysis as 完成. */
export async function waitForAnalysisDone(page: Page, title: string): Promise<Locator> {
  const row = libraryRow(page, title)
  await expect(row).toBeVisible()
  await expect(row.getByText('失敗', { exact: true })).toHaveCount(0)
  await expect(row.getByText('完成', { exact: true })).toBeVisible({ timeout: ANALYSIS_TIMEOUT })
  return row
}

/** Deletes a video from the library through the row's trash button and the confirm dialog. */
export async function deleteFromLibrary(page: Page, title: string): Promise<void> {
  const row = libraryRow(page, title)
  await row.getByRole('button', { name: '從影片庫移除' }).click()
  const dialog = page.getByRole('dialog', { name: '從影片庫移除？' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(title)
  await dialog.getByRole('button', { name: '移除', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(row).toHaveCount(0)
}

/** Scenarios of server/lib/llm/test-helpers/fake-ollama.mjs. */
export type FakeOllamaScenario = 'ok' | 'empty' | 'invalid-json' | 'length' | 'http500' | 'hang' | 'model-missing' | 'old-version'

/** Switches the fake Ollama that playwright.config.ts started (scenario 'ok' at the start of the run). */
export async function setOllamaScenario(request: APIRequestContext, scenario: FakeOllamaScenario): Promise<void> {
  const url = process.env.GG_E2E_OLLAMA_URL
  if (!url) throw new Error('GG_E2E_OLLAMA_URL is not set (see playwright.config.ts)')
  const res = await request.post(`${url}/__scenario`, { data: { scenario } })
  expect(res.ok(), await res.text()).toBe(true)
}

/** The video id in the URL of a video page. */
export function videoIdOf(page: Page): string {
  const id = /\/videos\/([^/?#]+)/.exec(page.url())?.[1]
  if (!id) throw new Error(`not a video page: ${page.url()}`)
  return decodeURIComponent(id)
}

/**
 * Waits until the server reports the video's Analysis as finished. Call it after the request that
 * queued the run returned: from then on the stored status is queued / running until this run ends.
 */
export async function waitForAnalysisFinished(request: APIRequestContext, videoId: string): Promise<SourceVideo> {
  const get = async (): Promise<SourceVideo | null> => {
    const res = await request.get(`/api/videos/${encodeURIComponent(videoId)}`)
    return res.ok() ? (await res.json()) as SourceVideo : null
  }
  await expect.poll(async () => (await get())?.analysis.status, { timeout: ANALYSIS_TIMEOUT, intervals: [250, 500, 1000] })
    .toMatch(/^(done|failed)$/)
  const video = await get()
  if (!video) throw new Error(`video ${videoId} disappeared`)
  return video
}
