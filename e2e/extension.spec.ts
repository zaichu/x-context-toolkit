import { test as base, expect } from '@playwright/test'
import { addUrl, launchExtension, listUrl, openPopup, submitKeyword } from './extension.ts'
import { checkMute } from './live-mute.ts'
import { mockX } from './mock-x.ts'

const test = base.extend({
  context: async ({ playwright }, run) => {
    const context = await launchExtension(playwright.chromium)
    try {
      await run(context)
    } finally {
      await context.close()
    }
  },
})

const keyword = '試験用キーワード'

for (const layout of ['form', 'separate'] as const) {
  test(`${layout} / ポップアップから裏のタブで保存し、そのタブを閉じる`, async ({ context, page }) => {
    await mockX(context, layout)
    await page.goto('https://x.com/home')
    const popup = await openPopup(context)
    const created = await popup.evaluateHandle(() => {
      const tabs: boolean[] = []
      chrome.tabs.onCreated.addListener(tab => tabs.push(tab.active))
      return tabs
    })
    const [settings] = await Promise.all([
      context.waitForEvent('page'),
      submitKeyword(popup, keyword),
    ])
    // chrome.tabs.create の初回遷移が route の登録より早く DNS 遮断に当たった場合だけ、同じ URL を再読込する。
    if (settings.url().startsWith('chrome-error:')) await settings.reload({ waitUntil: 'commit' })
    await expect.poll(() => settings.isClosed(), { timeout: 10_000 }).toBe(true)
    expect(await created.jsonValue()).toEqual([false])
    expect(await page.evaluate(() => JSON.parse(localStorage.words || '[]'))).toEqual([keyword])
  })

  test(`${layout} / 開いている一覧を使い、保存後も一覧を残す`, async ({ context, page }) => {
    await mockX(context, layout)
    await page.goto(listUrl)
    const popup = await openPopup(context)
    const opened: string[] = []
    context.on('page', tab => opened.push(tab.url()))
    await submitKeyword(popup, keyword)
    await expect(page.getByText(keyword, { exact: true })).toBeVisible()
    await expect(page).toHaveURL(listUrl)
    expect(opened).toEqual([])
  })
}

test('保存ボタンがないときは受付後に失敗を通知する', async ({ context, page }) => {
  await mockX(context, 'missing-save')
  await page.goto(addUrl)
  const popup = await openPopup(context)
  await submitKeyword(popup, keyword)
  await expect(page.getByRole('textbox')).toHaveValue(keyword)
  await expect.poll(() => popup.evaluate(async () => Object.keys(await chrome.notifications.getAll()).length),
    { timeout: 10_000 }).toBe(1)
})

test('投稿のブロックボタンで選んだ投稿者だけをブロックする', async ({ context, page }) => {
  await mockX(context)
  await page.goto('https://x.com/home')
  const posts = page.getByRole('article')
  await expect(posts.getByRole('button', { name: 'ブロック' })).toHaveCount(2)
  await posts.filter({ hasText: '@bob' }).getByRole('button', { name: 'ブロック' }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.blocked || '[]'))).toEqual(['bob'])
})

test('未ログインなら追加せずログインが必要と案内する', async ({ context }) => {
  await mockX(context, 'login')
  expect(await checkMute(context)).toBe('ログインが必要')
})

for (const layout of ['form', 'duplicate'] as const) {
  const result = layout === 'duplicate' ? '一覧の重複表示で確認に失敗した後も' : '一覧で確認した後に'
  test(`${result}追加した試験語だけを消す`, async ({ context, page }) => {
    await mockX(context, layout)
    await page.goto('https://x.com/home')
    const changes = await page.evaluateHandle(() => {
      localStorage.words = JSON.stringify(['xct-test-123'])
      const history: string[][] = []
      window.addEventListener('storage', event => {
        if (event.key === 'words' && event.newValue) history.push(JSON.parse(event.newValue))
      })
      return history
    })
    if (layout === 'duplicate') await expect(checkMute(context)).rejects.toThrow()
    else await checkMute(context)
    await expect.poll(() => changes.jsonValue()).toEqual([
      ['xct-test-123', expect.stringMatching(/^xct-test-\d+$/)],
      ['xct-test-123'],
    ])
  })
}
