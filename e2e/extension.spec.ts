import { test as base, expect, type Page } from '@playwright/test'
import { addUrl, launchExtension, listUrl, openPopup, submitKeyword } from './extension.ts'
import { markers, mockNewX } from './new-x.ts'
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

async function submitInBackground(popup: Page, word: string) {
  const [settings] = await Promise.all([popup.context().waitForEvent('page'), submitKeyword(popup, word)])
  // chrome.tabs.create の初回遷移が route の登録より早く DNS 遮断に当たった場合だけ、同じ URL を再読込する。
  if (settings.url().startsWith('chrome-error:')) await settings.reload({ waitUntil: 'commit' })
  return settings
}

const notificationCount = (popup: Page) =>
  popup.evaluate(async () => Object.keys(await chrome.notifications.getAll()).length)

test('ポップアップで前後の空白を除いた100文字を欠けずに保存する', async ({ context, page }) => {
  await mockX(context)
  await page.goto(listUrl)
  const popup = await openPopup(context)
  const word = 'あ'.repeat(99) + 'ん'
  await submitKeyword(popup, ` ${word} `)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.words || '[]').length)).toBe(1)
  expect(await page.evaluate(value => JSON.parse(localStorage.words)[0] === value, word)).toBe(true)
})

test('ポップアップで101文字は受け付けず、入力を残してエラーを表示する', async ({ context, page }) => {
  await mockX(context)
  await page.goto(listUrl)
  const popup = await openPopup(context)
  const input = popup.getByRole('textbox')
  await input.fill('あ'.repeat(101))
  await popup.getByRole('button').click()
  await expect(popup.getByRole('alert')).toBeVisible()
  expect((await input.inputValue()).length).toBe(101)
  expect(await page.evaluate(() => JSON.parse(localStorage.words || '[]').length)).toBe(0)
})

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
    const settings = await submitInBackground(popup, keyword)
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

test('開いている追加画面で保存し、既存の語と追加した語を一覧に残す', async ({ context, page }) => {
  await mockX(context)
  await page.goto(addUrl)
  await page.evaluate(() => { localStorage.words = JSON.stringify(['登録済み']) })
  const popup = await openPopup(context)
  await submitKeyword(popup, keyword)
  await expect(page).toHaveURL(listUrl)
  await expect(page.getByText('登録済み', { exact: true })).toBeVisible()
  await expect(page.getByText(keyword, { exact: true })).toBeVisible()
})

test('保存ボタンがないときは受付後に失敗を通知する', async ({ context, page }) => {
  await mockX(context, 'missing-save')
  await page.goto(addUrl)
  const popup = await openPopup(context)
  await submitKeyword(popup, keyword)
  await expect(page.getByRole('textbox')).toHaveValue(keyword)
  await expect.poll(() => notificationCount(popup), { timeout: 10_000 }).toBe(1)
})

test('識別子が変わった保存ボタンで1回だけ保存する', async ({ context, page }) => {
  await mockX(context, 'renamed-save')
  await page.goto(addUrl)
  const popup = await openPopup(context)
  await submitKeyword(popup, keyword)
  await expect(page.getByText(keyword, { exact: true })).toBeVisible()
  expect(await page.evaluate(() => Number(localStorage.attempts))).toBe(1)
  expect(await notificationCount(popup)).toBe(0)
})

test('一覧での保存拒否を毎回通知し、再送せず一時タブを残さない', async ({ context, page }) => {
  await mockX(context, 'list-error')
  await page.goto('https://x.com/home')
  const popup = await openPopup(context)
  const initial = context.pages().length
  for (let i = 1; i <= 3; i++) {
    await submitInBackground(popup, keyword + i)
    await expect.poll(() => notificationCount(popup), { timeout: 10_000 }).toBe(i)
    expect(context.pages()).toHaveLength(initial)
    expect(await page.evaluate(() => Number(localStorage.attempts))).toBe(i)
    expect(await page.evaluate(() => JSON.parse(localStorage.words || '[]').length)).toBe(0)
  }
})

test('保存待ちの一時タブで投稿に移動したら閉じない', async ({ context, page }) => {
  await mockX(context, 'missing-save')
  await page.goto('https://x.com/home')
  const popup = await openPopup(context)
  const settings = await submitInBackground(popup, keyword)
  await expect(settings.getByRole('textbox')).toHaveValue(keyword)
  await settings.bringToFront()
  await settings.evaluate(() => history.pushState({}, '', '/alice/status/1'))
  await expect.poll(() => notificationCount(popup), { timeout: 10_000 }).toBe(1)
  expect(settings.isClosed()).toBe(false)
})

test('Grokが1個・2個・0個の各投稿で「…」の左にあるブロックボタンを押せる', async ({ context, page }) => {
  await mockX(context, 'deferred')
  await page.goto('https://x.com/home')
  const blocked: string[] = []
  for (const author of ['alice', 'bob', 'carol']) {
    const post = page.getByRole('article').filter({ hasText: '@' + author })
    const button = post.getByRole('button', { name: 'ブロック' })
    await expect(button).toHaveCount(1)
    await expect(button).toBeVisible()
    await expect(button).toBeInViewport({ ratio: 1 })
    const block = await button.boundingBox()
    const caret = await post.getByTestId('caret').boundingBox()
    if (!block || !caret) throw new Error('投稿の操作ボタンが見つかりません')
    const centerY = block.y + block.height / 2
    expect(block.x + block.width).toBeLessThanOrEqual(caret.x)
    expect(centerY).toBeGreaterThanOrEqual(caret.y)
    expect(centerY).toBeLessThanOrEqual(caret.y + caret.height)
    await button.click()
    blocked.push(author)
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.blocked || '[]'))).toEqual(blocked)
  }
})

test('ブロック確認後に拒否されたら再操作できる', async ({ context, page }) => {
  await mockX(context, 'reject')
  await page.goto('https://x.com/home')
  const button = page.getByRole('article').nth(1).getByRole('button', { name: 'ブロック' })
  await button.click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(button).toBeEnabled()
  expect(await page.evaluate(() => JSON.parse(localStorage.blocked || '[]'))).toEqual([])
})

for (const layout of ['form', 'slow'] as const) {
  test(`${layout} / 投稿のブロックボタンで選んだ投稿者だけをブロックする`, async ({ context, page }) => {
    await mockX(context, layout)
    await page.goto('https://x.com/home')
    const posts = page.getByRole('article')
    await expect(posts.getByRole('button', { name: 'ブロック' })).toHaveCount(3)
    await posts.filter({ hasText: '@bob' }).getByRole('button', { name: 'ブロック' }).click()
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.blocked || '[]'))).toEqual(['bob'])
    await expect(page.getByTestId('block')).toHaveCount(0)
  })
}

const events = (page: Page) => page.evaluate(() => JSON.parse(localStorage.events))
const blocks = (page: Page) => page.getByRole('button', { name: 'ブロック', exact: true }).and(page.locator('li button'))

for (const variant of ['normal', 'english', 'grok', ...markers, 'all', 'wrap', 'unwrap'] as const) {
  test(`新画面 ${variant} / 引用元・動画・反応・投稿欄・自分を除き、投稿者だけをブロックする`, async ({ context, page }) => {
    await mockNewX(context, variant)
    await page.goto('https://x.com/home')
    await expect(page.locator('.block-button')).toHaveCount(2)
    const posts = page.locator('li')
    await expect(posts.last().locator('.block-button')).toHaveCount(0)
    for (const [i, author] of ['@taro_demo', '@hanako_demo'].entries()) {
      const post = posts.nth(i)
      await expect(post.locator('.block-button')).toHaveCount(1)
      await expect(post.locator('.block-button + button[aria-haspopup="menu"]')).toHaveCount(1)
      await blocks(page).nth(i).click()
      await expect.poll(async () => (await events(page)).slice(i * 3)).toEqual([
        'open ' + author, 'item ' + author, 'confirm ' + author,
      ])
    }
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(page.locator('[data-base-ui-focus-guard]')).toHaveCount(0)
  })
}

test('メニューを開閉しても同じボタンを移動・再生成しない', async ({ context, page }) => {
  await mockNewX(context)
  await page.goto('https://x.com/home')
  const block = blocks(page).first()
  const removed = await block.evaluateHandle(button => {
    const removals: Node[] = []
    new MutationObserver(records => {
      for (const record of records) if (Array.from(record.removedNodes).includes(button)) removals.push(button)
    }).observe(button.parentElement!, { childList: true })
    return removals
  })
  const more = page.getByRole('listitem').first().getByRole('button', { name: 'もっと見る' })
  for (let i = 0; i < 3; i++) {
    await more.click()
    await expect(page.getByRole('menu')).toBeVisible()
    await expect(page.locator('li').first().locator('.block-button')).toHaveCount(1)
    await more.click()
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  expect(await removed.jsonValue()).toEqual([])
  await block.click()
  await expect.poll(() => events(page)).toContain('confirm @taro_demo')
})

for (const mode of ['wrong-menu', 'wrong-dialog', 'replace', 'reject'] as const) {
  test(`新画面 ${mode} / 取り違えや拒否時は失敗を通知する`, async ({ context, page }) => {
    await mockNewX(context, mode)
    await page.goto('https://x.com/home')
    const popup = await openPopup(context)
    await blocks(page).first().click()
    await expect.poll(() => notificationCount(popup)).toBe(1)
    await expect(page.getByRole('menu')).toHaveCount(0)
    const clicks = ['open @taro_demo']
    if (mode !== 'wrong-menu') clicks.push('item @taro_demo')
    if (mode === 'wrong-dialog' || mode === 'replace') clicks.push('cancel')
    if (mode === 'reject') clicks.push('confirm @taro_demo')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await events(page)).toEqual(clicks)
    await expect(blocks(page).first()).toBeEnabled()
  })
}

test('表示できないタブの新しい目印を残し、プロフィール名を除いて構造をコピーする', async ({ context, page }) => {
  const post = `<article data-testid="tweet" aria-labelledby="secret-id" class="secret-class">
    <span id="secret-id">secret-name @secret_user</span>
    <a href="https://x.com/secret_user/status/87654321?secret-query">secret-body ￥654321</a>
    <img alt="secret-image" src="https://example.invalid/secret-image">
    <input value="secret-input" aria-label="secret-label" data-secret="secret-attribute">
    <div data-testid="UserAvatar-Container-SECRET_user" data-slot="timeline_new" role="next-post">
      <svg data-icon="next-more"><use href="#more-new"/><use href="#icon-secret_USER"/></svg>
    </div>
    <button type="button" data-slot="xds-menu-trigger" aria-haspopup="menu" aria-expanded="false"></button>
    ${'<div role="group"></div>'.repeat(400)}
  </article>`
  await context.route(/^https?:/, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<html lang="ja"><nav><a href="/secret_user">secret-nav</a></nav><main>${post.repeat(36)}</main></html>`,
  }))
  await page.goto('https://x.com/home')
  const popup = await openPopup(context)
  // テスト用ポップアップは別タブなので、X を選択したまま読み直す。
  await page.bringToFront()
  await popup.reload()
  const copy = popup.getByRole('button', { name: '画面の情報をコピー' })
  await copy.waitFor()
  await popup.bringToFront()
  await copy.click()
  await expect(popup.getByRole('status')).toBeVisible()
  await context.grantPermissions(['clipboard-read'])
  const text = await popup.evaluate(() => navigator.clipboard.readText())
  expect(text).not.toMatch(/secret|87654321|654321|https?:|example\.invalid/i)
  for (const marker of ['data-slot=timeline_new', 'role=next-post', 'data-icon=next-more', '#more-new']) {
    expect(text).toContain(marker)
  }
  expect(text).toContain('lang=ja')
  expect(text).toContain('nav\n  a href=/<名前>')
  expect(text).toContain('href=/<名前>/status/<番号>')
  expect(text).toContain('data-slot=xds-menu-trigger')
  expect(text.match(/data-testid=tweet/g)).toHaveLength(3)
  expect(text.length).toBeLessThanOrEqual(20_000)
})

test('投稿の手がかりが消えたら何も操作せずページ内で一度だけ知らせる', async ({ context, page }) => {
  await mockNewX(context, 'broken')
  await page.goto('https://x.com/home')
  const popup = await openPopup(context)
  await expect.poll(() => notificationCount(popup), { timeout: 8000 }).toBe(1)
  await page.locator('ul').evaluate(list => list.append(list.firstElementChild!.cloneNode(true)))
  await page.waitForTimeout(4500)
  await expect(page.locator('.block-button')).toHaveCount(0)
  expect(await notificationCount(popup)).toBe(1)
  expect(await events(page)).toEqual([])
})

test('新画面の一覧に追加リンクがなければ一時タブのフォームで保存する', async ({ context, page }) => {
  await mockX(context, 'new')
  await page.goto(listUrl)
  const popup = await openPopup(context)
  const settings = await submitInBackground(popup, keyword)
  await expect.poll(() => settings.isClosed(), { timeout: 10_000 }).toBe(true)
  expect(await page.evaluate(value => JSON.parse(localStorage.words || '[]')[0] === value, keyword)).toBe(true)
  expect(await notificationCount(popup)).toBe(0)
})

for (const mode of ['new-error', 'invalid'] as const) {
  test(`新画面 ${mode} / 入力エラーと保存後の失敗通知を成功と扱わない`, async ({ context, page }) => {
    await mockX(context, mode)
    await page.goto(addUrl)
    const popup = await openPopup(context)
    await submitKeyword(popup, keyword)
    await expect.poll(() => notificationCount(popup)).toBe(1)
    expect(await page.evaluate(() => Number(localStorage.attempts))).toBe(1)
  })
}
