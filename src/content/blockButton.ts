// Xの各ポストに常設する🚫ブロックボタンの機能
// 現在ページ内のX公式DOMだけを操作し、別タブ・別ウィンドウは一切開かない。
import {
  extractUsernameFromProfileUrl,
  findBlockMenuItem,
  findBlockConfirmButton,
  pressBlockConfirmButton,
  waitForBlockAction,
} from '../utils/xAccountActions'

const TWEET_SELECTOR = 'article[data-testid="tweet"]'
const CARET_SELECTOR = '[data-testid="caret"]'
const BLOCK_BUTTON_CLASS = 'block-button'
const pendingAuthors = new Set<string>()
const blockActions = new WeakMap<HTMLElement, { author: string; button: HTMLButtonElement }>()

const AUTHOR_LINK_SELECTOR = [
  '[data-testid="Tweet-User-Avatar"] a[href]',
  '[data-testid="User-Name"] a[href]',
].join(',')

// article内のプロフィールリンクから投稿者usernameを抽出する（引用ポストなど別articleのリンクは除外）
export const extractTweetAuthorUsername = (article: HTMLElement): string | null => {
  let author: string | null = null
  for (const link of article.querySelectorAll<HTMLAnchorElement>(AUTHOR_LINK_SELECTOR)) {
    if (link.closest('article') !== article) continue
    const username = extractUsernameFromProfileUrl(link.getAttribute('href') ?? '')
    if (!username) continue
    if (author && author.toLowerCase() !== username.toLowerCase()) return null
    author = username
  }
  return author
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

const findInTweet = <T extends HTMLElement>(article: HTMLElement, selector: string): T | null => {
  const first = article.querySelector<T>(selector)
  if (!first || first.closest('article') === article) return first
  return Array.from(article.querySelectorAll<T>(selector)).find(node => node.closest('article') === article) ?? null
}

// 対象articleに属するcaret（その他）メニューボタンを検索する
const findTweetCaretButton = (article: HTMLElement): HTMLButtonElement | null =>
  findInTweet<HTMLButtonElement>(article, CARET_SELECTOR)

const createClickEvent = (): MouseEvent => new MouseEvent('click', {
  bubbles: true,
  cancelable: true,
})

// このポストの投稿者をX公式DOM経由でブロックする（別タブ・別ウィンドウは開かない）
const blockTweetAuthor = async (article: HTMLElement, username: string): Promise<boolean> => {
  const caretButton = findTweetCaretButton(article)
  if (!caretButton || caretButton.disabled) {
    return false
  }
  caretButton.dispatchEvent(createClickEvent())

  const author = username.toLowerCase()
  const stillTarget = () => article.isConnected &&
    extractTweetAuthorUsername(article)?.toLowerCase() === author &&
    getCurrentUsername()?.toLowerCase() !== author

  const findMenu = () => findBlockMenuItem(username)
  const findConfirm = () => findBlockConfirmButton(username)
  const menuItem = findMenu() ?? await waitForBlockAction(findMenu)
  if (!menuItem || !stillTarget() || findMenu() !== menuItem) return false
  menuItem.dispatchEvent(createClickEvent())

  const confirmButton = findConfirm() ?? await waitForBlockAction(findConfirm)
  if (!confirmButton || !stillTarget()) return false
  return pressBlockConfirmButton(confirmButton, username)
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
}

// ブロックボタンの見た目を状態ごとに更新する（disabled/processing/done/failedを視覚的に区別する）
const setButtonState = (button: HTMLButtonElement, state: BlockButtonState, failureReason?: string): void => {
  button.disabled = state === 'processing' || state === 'done'
  button.textContent = state === 'done' ? '✅' : state === 'failed' ? '⚠️' : '🚫'
  button.style.cursor = button.disabled ? 'default' : 'pointer'
  button.style.opacity = button.disabled ? '0.6' : '1'
  button.title = state === 'failed' && failureReason ? failureReason : 'このユーザーをブロック'
}

const resetIfAuthorChanged = (article: HTMLElement): void => {
  const action = blockActions.get(article)
  if (!action) return
  const author = extractTweetAuthorUsername(article)
  if (author && author.toLowerCase() !== action.author) {
    blockActions.delete(article)
    setButtonState(action.button, 'idle')
  }
}

const showFailure = (button: HTMLButtonElement, message: string): void => {
  setButtonState(button, 'failed', message)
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
  if (!username) return showFailure(button, '投稿者を特定できませんでした')

  const author = username.toLowerCase()
  if (pendingAuthors.has(author)) return
  const action = { author, button }
  blockActions.set(article, action)
  if (getCurrentUsername()?.toLowerCase() === author) {
    return showFailure(button, '自分自身はブロックできません')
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

  resetIfAuthorChanged(article)
  if (blockActions.get(article) !== action) return
  if (success) {
    setButtonState(button, 'done')
  } else {
    showFailure(button, `@${username} のブロックを確認できませんでした`)
  }
}

// ブロックボタンを生成する
const createBlockButton = (article: HTMLElement): HTMLButtonElement => {
  const button = document.createElement('button')
  button.setAttribute('aria-label', 'ブロック')
  button.type = 'button'
  applyBaseButtonStyle(button)
  setButtonState(button, 'idle')
  button.addEventListener('click', (event) => {
    void handleBlockButtonClick(article, button, event)
  })
  return button
}

// articleにブロックボタンを挿入する（二重挿入は防止する）
export const insertBlockButton = (article: HTMLElement): HTMLButtonElement | null => {
  resetIfAuthorChanged(article)
  const existing = findInTweet<HTMLButtonElement>(article, `.${BLOCK_BUTTON_CLASS}`)
  if (existing?.nextElementSibling?.matches(CARET_SELECTOR)) return null

  const caretButton = findTweetCaretButton(article)
  const parent = caretButton?.parentElement
  if (!caretButton || !parent) {
    existing?.remove()
    return null
  }

  const button = existing ?? blockActions.get(article)?.button ?? createBlockButton(article)
  button.className = caretButton.className
  button.classList.add(BLOCK_BUTTON_CLASS)

  // Reactが元の親から「…」を外せるよう、Xの要素は移動しない。
  if (parent !== article) {
    parent.style.display = 'flex'
    parent.style.flexDirection = 'row'
    parent.style.alignItems = 'center'
  }
  caretButton.before(button)

  return existing ? null : button
}

// React SPAで動的追加されるポストへMutationObserverで追従し、🚫ボタンを挿入する
export const observeTweetArticles = (root: HTMLElement = document.body): MutationObserver => {
  root.querySelectorAll<HTMLElement>(TWEET_SELECTOR).forEach(insertBlockButton)

  const observer = new MutationObserver((mutations) => {
    const articles = new Set<HTMLElement>()
    for (const { type, target, removedNodes, addedNodes } of mutations) {
      if (target instanceof HTMLElement && (type === 'attributes' || removedNodes.length > 0)) {
        const article = target.closest<HTMLElement>(TWEET_SELECTOR)
        const removedCaret = Array.from(removedNodes).some(node => node instanceof Element && node.matches(CARET_SELECTOR))
        if (article && (type === 'attributes' || removedCaret || blockActions.has(article))) articles.add(article)
      }
      for (const node of addedNodes) {
        if (!(node instanceof HTMLElement) || node.classList.contains(BLOCK_BUTTON_CLASS)) continue
        const article = node.closest<HTMLElement>(TWEET_SELECTOR)
        if (article) articles.add(article)
        node.querySelectorAll<HTMLElement>(TWEET_SELECTOR).forEach((child) => articles.add(child))
      }
    }
    articles.forEach(insertBlockButton)
  })

  observer.observe(root, { childList: true, subtree: true, attributeFilter: ['href', 'data-testid'] })

  return observer
}
