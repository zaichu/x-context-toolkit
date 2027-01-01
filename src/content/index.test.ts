import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let mockIsMutePage = false

vi.mock('../utils/muteForm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/muteForm')>()
  return {
    ...actual,
    isMuteKeywordPage: () => mockIsMutePage,
  }
})

const buildTweetArticle = (username: string): HTMLElement => {
  const article = document.createElement('article')
  article.setAttribute('data-testid', 'tweet')
  article.innerHTML = `
    <div data-testid="Tweet-User-Avatar"><a href="/${username}" role="link">avatar</a></div>
    <div data-testid="User-Name">
      <a href="/${username}" role="link">表示名</a>
      <a href="/${username}" role="link">@${username}</a>
    </div>
    <div class="tweet-header-actions">
      <div class="grok-action-slot"><button aria-label="Grokのアクション">Grok</button></div>
      <div><button data-testid="caret" aria-label="More">...</button></div>
    </div>
  `
  return article
}

const pristinePushState = history.pushState
const pristineReplaceState = history.replaceState

describe('SPA遷移でのボタン付け直し', () => {
  beforeEach(() => {
    vi.resetModules()
    document.body.innerHTML = ''
    mockIsMutePage = false
    history.pushState = pristinePushState
    history.replaceState = pristineReplaceState
    vi.stubGlobal('chrome', {
      runtime: { onMessage: { addListener: vi.fn() }, sendMessage: vi.fn().mockResolvedValue(undefined) },
    })
  })

  afterEach(() => {
    document.body.innerHTML = ''
    history.pushState = pristinePushState
    history.replaceState = pristineReplaceState
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('初期表示がタイムラインなら既存投稿にボタンを付ける', async () => {
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const mod = await import('./index')
    expect(article.querySelector('.block-button')).not.toBeNull()
    mod.stopTweetObserver()
  })

  it('通常ページ間の遷移では既存投稿を再走査せず新しい投稿も監視する', async () => {
    const existing = buildTweetArticle('existing')
    document.body.appendChild(existing)
    const mod = await import('./index')
    const search = vi.spyOn(existing, 'querySelector')
    try {
      mod.handleUrlChange()
      const article = buildTweetArticle('testuser')
      document.body.appendChild(article)
      await vi.waitFor(() => expect(article.querySelector('.block-button')).not.toBeNull())
      expect(search).not.toHaveBeenCalled()
    } finally {
      mod.stopTweetObserver()
    }
  })

  it('設定ページでは付けずタイムラインに戻ると付け直す', async () => {
    mockIsMutePage = true
    const mod = await import('./index')
    mod.handleUrlChange()
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(article.querySelector('.block-button')).toBeNull()

    mockIsMutePage = false
    mod.handleUrlChange()
    await vi.waitFor(() => {
      expect(article.querySelector('.block-button')).not.toBeNull()
    })
    mod.stopTweetObserver()
  })

  it.each(['pushState', 'replaceState'] as const)('%sでDOMの変更を待たず既存投稿に付け直す', async method => {
    mockIsMutePage = true
    const mod = await import('./index')
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    expect(article.querySelector('.block-button')).toBeNull()

    mockIsMutePage = false
    history[method]({}, '', '/home?via=' + method)
    expect(article.querySelector('.block-button')).not.toBeNull()
    mod.stopTweetObserver()
  })
})
