// Xの各ポストに常設する🚫ブロックボタンの機能
// 現在ページ内のX公式DOMだけを操作し、別タブ・別ウィンドウは一切開かない。
import {
  extractUsernameFromProfileUrl,
  findBlockMenuItem,
  findBlockConfirmButton,
  pressBlockConfirmButton,
} from '../utils/xAccountActions'
import { waitForCondition } from '../utils/waitForCondition'

const TWEET_SELECTOR = 'article[data-testid="tweet"]'
const BLOCK_BUTTON_CLASS = 'block-button'
const pendingAuthors = new Set<string>()
const buttonAuthors = new WeakMap<HTMLButtonElement, string>()

// 投稿者を特定するために優先的に確認するプロフィールリンクのセレクター
const AUTHOR_LINK_SELECTORS = [
  '[data-testid="Tweet-User-Avatar"] a[href]',
  '[data-testid="User-Name"] a[href]',
]

// article内のプロフィールリンクから投稿者usernameを抽出する（引用ポストなど別articleのリンクは除外）
export const extractTweetAuthorUsername = (article: HTMLElement): string | null => {
  for (const selector of AUTHOR_LINK_SELECTORS) {
    const links = article.querySelectorAll<HTMLAnchorElement>(selector)
    for (const link of links) {
      if (link.closest('article') !== article) {
        continue
      }

      const href = link.getAttribute('href')
      if (!href) {
        continue
      }

      const username = extractUsernameFromProfileUrl(href)
      if (username) {
        return username
      }
    }
  }

  return null
}

// ログイン中の自分自身のusernameを取得する（自分自身への誤操作を防ぐため）
export const getCurrentUsername = (): string | null => {
  const profileLink = document.querySelector<HTMLAnchorElement>(
    'a[data-testid="AppTabBar_Profile_Link"]'
  )
  const href = profileLink?.getAttribute('href')
  if (!href) {
    return null
  }

  return extractUsernameFromProfileUrl(href)
}

const findInTweet = <T extends HTMLElement>(article: HTMLElement, selector: string, root = article): T | null => {
  const first = root.querySelector<T>(selector)
  if (!first || first.closest('article') === article) return first
  return Array.from(root.querySelectorAll<T>(selector)).find(node => node.closest('article') === article) ?? null
}

// 対象articleに属するcaret（その他）メニューボタンを検索する
const findTweetCaretButton = (article: HTMLElement): HTMLButtonElement | null => {
  const button = findInTweet<HTMLButtonElement>(article, '[data-testid="caret"]')
  return button && !button.disabled ? button : null
}

const createClickEvent = (): MouseEvent => new MouseEvent('click', {
  bubbles: true,
  cancelable: true,
})

const MENU_APPEAR_TIMEOUT_MS = 500
const CONFIRM_APPEAR_TIMEOUT_MS = 2_000
const APPEAR_POLL_MS = 50

// このポストの投稿者をX公式DOM経由でブロックする（別タブ・別ウィンドウは開かない）
const blockTweetAuthor = async (article: HTMLElement, username: string): Promise<boolean> => {
  const caretButton = findTweetCaretButton(article)
  if (!caretButton) {
    return false
  }
  caretButton.dispatchEvent(createClickEvent())

  const pressMenuItem = async (menuItem: HTMLElement): Promise<boolean> => {
    menuItem.dispatchEvent(createClickEvent())
    const confirmButton = findBlockConfirmButton(username) ?? await waitForCondition(
      () => findBlockConfirmButton(username) ?? undefined,
      {
        timeoutMs: CONFIRM_APPEAR_TIMEOUT_MS,
        pollIntervalMs: APPEAR_POLL_MS,
        observeTarget: document,
        observeOptions: { childList: true, subtree: true },
      },
    )
    return confirmButton ? pressBlockConfirmButton(confirmButton, username) : false
  }

  // メニューと確認シートが同期で開く場合は描画前に両方押す。
  const fast = await new Promise<boolean | undefined>((resolve) => {
    window.requestAnimationFrame(() => {
      const menuItem = findBlockMenuItem(username)
      resolve(menuItem ? pressMenuItem(menuItem) : undefined)
    })
  })
  if (fast !== undefined) return fast

  const menuItem = await waitForCondition(
    () => findBlockMenuItem(username) ?? undefined,
    {
      timeoutMs: MENU_APPEAR_TIMEOUT_MS,
      pollIntervalMs: APPEAR_POLL_MS,
      observeTarget: document,
      observeOptions: { childList: true, subtree: true },
    },
  )
  if (!menuItem || findBlockMenuItem(username) !== menuItem) return false
  return pressMenuItem(menuItem)
}

type BlockButtonState = 'idle' | 'processing' | 'done' | 'failed'

// Xの既存アクション列を崩さない控えめなベーススタイル
const applyBaseButtonStyle = (button: HTMLButtonElement): void => {
  button.style.backgroundColor = 'transparent'
  button.style.border = '0'
  button.style.display = 'flex'
  button.style.alignItems = 'center'
  button.style.justifyContent = 'center'
  button.style.width = '34px'
  button.style.height = '34px'
  button.style.padding = '0'
  button.style.margin = '0'
  button.style.lineHeight = '1'
  button.style.fontSize = '16px'
  button.style.cursor = 'pointer'
}

// ブロックボタンの見た目を状態ごとに更新する（disabled/processing/done/failedを視覚的に区別する）
const setButtonState = (button: HTMLButtonElement, state: BlockButtonState, failureReason?: string): void => {
  button.disabled = state === 'processing' || state === 'done'
  button.textContent = state === 'done' ? '✅' : state === 'failed' ? '⚠️' : '🚫'
  button.style.opacity = state === 'processing' || state === 'done' ? '0.6' : '1'
  button.style.cursor = state === 'processing' || state === 'done' ? 'default' : 'pointer'
  if (state === 'failed' && failureReason) {
    button.title = failureReason
  } else {
    button.title = 'このユーザーをブロック'
  }
}

const resetIfAuthorChanged = (article: HTMLElement, button: HTMLButtonElement): void => {
  const author = buttonAuthors.get(button)
  if (author && extractTweetAuthorUsername(article)?.toLowerCase() !== author) {
    buttonAuthors.delete(button)
    setButtonState(button, 'idle')
  }
}

// 失敗を拡張機能の通知として表示する
const notifyFailure = (message: string): void => {
  void chrome.runtime.sendMessage({ action: 'notifyFailure', message })
}

// ブロックボタンのクリックハンドラ
const handleBlockButtonClick = async (
  article: HTMLElement,
  button: HTMLButtonElement,
  event: MouseEvent
): Promise<void> => {
  event.preventDefault()
  event.stopPropagation()

  if (button.disabled) {
    return
  }

  const username = extractTweetAuthorUsername(article)
  if (!username) {
    const reason = '投稿者を特定できませんでした'
    setButtonState(button, 'failed', reason)
    notifyFailure(reason)
    return
  }

  const author = username.toLowerCase()
  if (pendingAuthors.has(author)) return
  buttonAuthors.set(button, author)
  if (getCurrentUsername()?.toLowerCase() === author) {
    const reason = '自分自身はブロックできません'
    setButtonState(button, 'failed', reason)
    notifyFailure(reason)
    return
  }

  pendingAuthors.add(author)
  let success = false
  try {
    setButtonState(button, 'processing')
    success = await blockTweetAuthor(article, username)
  } catch (error) {
    console.error('ブロックボタン処理エラー:', error)
  } finally {
    pendingAuthors.delete(author)
  }

  resetIfAuthorChanged(article, button)
  if (buttonAuthors.get(button) !== author) return
  if (success) {
    setButtonState(button, 'done')
  } else {
    const reason = `@${username} のブロックに失敗しました`
    setButtonState(button, 'failed', reason)
    notifyFailure(reason)
  }
}

// ブロックボタンを生成する
const createBlockButton = (grokButton: HTMLButtonElement): HTMLButtonElement => {
  const button = document.createElement('button')
  button.className = grokButton.className
  button.classList.add(BLOCK_BUTTON_CLASS)
  button.setAttribute('aria-label', 'ブロック')
  button.setAttribute('title', 'このユーザーをブロック')
  button.type = 'button'
  button.textContent = '🚫'
  applyBaseButtonStyle(button)
  button.style.opacity = '1'
  return button
}

// 投稿ヘッダーのGrokボタン直親を配置枠として取得する
const findGrokAction = (article: HTMLElement): HTMLElement | null => {
  const grokButton = findInTweet(article, [
    '[data-testid="grok-action-button"]',
    '[data-testid="Grok"]',
    'button[aria-label^="Grok"]',
    'button[aria-label*=" Grok"]',
  ].join(', '))

  if (!grokButton) return null

  const action = grokButton.parentElement
  return action && action !== article && action.parentElement ? action : null
}

const findBlockButton = (article: HTMLElement) =>
  findInTweet<HTMLButtonElement>(article, `.${BLOCK_BUTTON_CLASS}`)

export const hasBlockButton = (article: HTMLElement): boolean => findBlockButton(article) !== null

// articleにブロックボタンを挿入する（二重挿入は防止する）
export const insertBlockButton = (article: HTMLElement): HTMLButtonElement | null => {
  const existing = findBlockButton(article)
  if (existing) {
    resetIfAuthorChanged(article, existing)
    return null
  }

  const grokAction = findGrokAction(article)
  if (!grokAction) {
    return null
  }

  const grokButton = findInTweet<HTMLButtonElement>(article, 'button', grokAction)
  if (!grokButton) {
    return null
  }

  const button = createBlockButton(grokButton)
  button.addEventListener('click', (event) => {
    void handleBlockButtonClick(article, button, event)
  })

  // Reactが枠を元の親から取り外せるよう、Grok枠の中で横に並べる。
  grokAction.style.display = 'flex'
  grokAction.style.flexDirection = 'row'
  grokAction.style.alignItems = 'center'
  grokAction.prepend(button)

  return button
}

// React SPAで動的追加されるポストへMutationObserverで追従し、🚫ボタンを挿入する
export const observeTweetArticles = (root: HTMLElement = document.body): MutationObserver => {
  root.querySelectorAll<HTMLElement>(TWEET_SELECTOR).forEach(insertBlockButton)

  const observer = new MutationObserver((mutations) => {
    const articles = new Set<HTMLElement>()
    for (const mutation of mutations) {
      if (mutation.type === 'attributes' && mutation.target instanceof HTMLElement) {
        const article = mutation.target.closest<HTMLElement>(TWEET_SELECTOR)
        if (article) articles.add(article)
      }
      for (const node of mutation.addedNodes) {
        if (!(node instanceof HTMLElement) || node.classList.contains(BLOCK_BUTTON_CLASS)) continue
        const article = node.closest<HTMLElement>(TWEET_SELECTOR)
        if (article) articles.add(article)
        node.querySelectorAll<HTMLElement>(TWEET_SELECTOR).forEach((child) => articles.add(child))
      }
    }
    articles.forEach(insertBlockButton)
  })

  observer.observe(root, { childList: true, subtree: true, attributeFilter: ['href'] })

  return observer
}
