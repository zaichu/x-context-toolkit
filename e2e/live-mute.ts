import type { BrowserContext, Page } from '@playwright/test'
import { addUrl, listUrl, openPopup, submitKeyword } from './extension.ts'

function controlStructure(page: Page) {
  return page.evaluate(() => {
    if (location.origin !== 'https://x.com' || location.pathname !== '/settings/add_muted_keyword') return []
    const input = document.querySelector('input[name="keyword"]') ?? document.querySelector('main input[type="text"]')
    const save = document.querySelector('button[data-testid="settingsDetailSave"]')
      ?? Array.from(document.querySelectorAll('main button')).find(button => /^(保存|save)$/i.test(button.textContent.trim()))
    return [input, save].filter(control => control != null).map(control =>
      [control.parentElement?.parentElement, control.parentElement, control]
        .filter(node => node != null)
        .map(node => [node.localName, ...node.getAttributeNames()]))
  })
}

async function removeKeyword(context: BrowserContext, keyword: string) {
  const list = await context.newPage()
  await list.goto(listUrl, { waitUntil: 'domcontentloaded' })
  const word = list.getByText(keyword, { exact: true })
  const row = list.locator('[role="link"], a[href^="/settings/muted_keywords/"], [data-testid="cellInnerDiv"]')
    .filter({ has: word })
  const unmute = /unmute|ミュートを?解除/i
  await row.getByRole('button', { name: unmute }).or(row.getByTestId('unmute')).click()
  await list.getByTestId('confirmationSheetConfirm').filter({ hasText: unmute }).click()
  await word.waitFor({ state: 'detached' })
}

export async function checkMute(context: BrowserContext) {
  const page = await context.newPage()
  const keyword = `xct-test-${new Date().toISOString().replace(/\D/g, '')}`
  let structure: string[][][] = []
  try {
    await page.goto(addUrl, { waitUntil: 'domcontentloaded' })
    const state = await page.waitForFunction(() => {
      if (['/login', '/i/flow/login'].includes(location.pathname)
        || document.querySelector('[data-testid="loginButton"], a[href="/login"], a[href="/i/flow/login"]')) {
        return 'login'
      }
      if (document.querySelector('input[name="keyword"]')) return 'ready'
    })
    if (await state.jsonValue() === 'login') return 'ログインが必要'

    structure = await controlStructure(page)
    const popup = await openPopup(context)
    try {
      await submitKeyword(popup, keyword)
      await page.waitForURL(listUrl, { waitUntil: 'domcontentloaded' })
      await page.getByText(keyword, { exact: true }).waitFor()
    } finally {
      await removeKeyword(context, keyword)
    }
  } catch (error) {
    const current = await controlStructure(page).catch(() => [])
    if (current.length || structure.length) console.error(JSON.stringify(current.length ? current : structure))
    throw error
  }
  return 'ミュートの追加・一覧での確認・削除が完了しました'
}
