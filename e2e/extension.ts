import { resolve } from 'node:path'
import type { chromium, BrowserContext, Page, Worker } from '@playwright/test'

export const addUrl = 'https://x.com/settings/add_muted_keyword'
export const listUrl = 'https://x.com/settings/muted_keywords'

export function launchExtension(browser: typeof chromium) {
  const dist = resolve('dist')
  return browser.launchPersistentContext('', {
    channel: 'chromium',
    args: [
      `--disable-extensions-except=${dist}`,
      `--load-extension=${dist}`,
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
  })
}

export async function openPopup(context: BrowserContext) {
  const isExtension = (worker: Worker) => worker.url().startsWith('chrome-extension://')
  const worker = context.serviceWorkers().find(isExtension)
    ?? await context.waitForEvent('serviceworker', isExtension)
  const popup = await context.newPage()
  await popup.goto(new URL('/src/popup/index.html', worker.url()).href)
  return popup
}

export async function submitKeyword(popup: Page, keyword: string) {
  await popup.getByRole('textbox').fill(keyword)
  await popup.getByRole('button').click()
  await popup.getByRole('status').waitFor()
}
