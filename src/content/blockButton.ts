// Xの各ポストに常設する🚫ブロックボタンの機能
// 現在ページ内のX公式DOMだけを操作し、別タブ・別ウィンドウは一切開かない。
import {
  extractUsernameFromProfileUrl,
  findBlockMenuItem,
  trackBlockConfirmation,
  pressBlockConfirmButton,
  waitForBlockAction,
} from '../utils/xAccountActions'
import { isPresented } from '../utils/xNotices'

const TWEET_SELECTOR = 'article:not([role="none"]), [role="article"]'
const BLOCK_BUTTON_CLASS = 'block-button'
const MENU_TRIGGER = 'button[aria-haspopup="menu"]'
const pendingAuthors = new Set<string>()
const blockActions = new WeakMap<HTMLElement, { key: string; button: HTMLButtonElement }>()

const belongsTo = (article: HTMLElement, node: Element) =>
  node.closest(TWEET_SELECTOR) === article && !node.parentElement?.closest('[role="link"]')

const profileName = (link: HTMLAnchorElement) => {
  const href = link.getAttribute('href') ?? ''
  const name = extractUsernameFromProfileUrl(href)
  return name && new URL(href, 'https://x.com').pathname.match(/^\/\w+\/?$/) ? name : null
}

const readPost = (article: HTMLElement) => {
  const profiles = new Set<string>()
  const legacy = new Set<string>()
  let profile: string | null = null
  for (const link of article.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (!belongsTo(article, link) || link.matches('[aria-hidden="true"], [hidden]')) continue
    const href = link.getAttribute('href')!
    const name = extractUsernameFromProfileUrl(href)
    if (!name) continue
    const path = new URL(href, 'https://x.com').pathname
    if (/^\/\w+\/status\/\d+\/?$/.test(path) && (link.textContent.trim() || link.querySelector('time'))) {
      const authors = legacy.size ? legacy : profiles
      if (authors.size !== 1 || !authors.has(name.toLowerCase())) return null
      return { username: name, time: link, key: path.toLowerCase() }
    }
    if (!/^\/\w+\/?$/.test(path)) continue
    profiles.add(name.toLowerCase())
    if (article.dataset.testid === 'tweet' && link.closest('[data-testid="Tweet-User-Avatar"], [data-testid="User-Name"]')) {
      legacy.add(name.toLowerCase())
      profile = name
    }
  }
  if (!profile || legacy.size !== 1) return null
  return { username: profile, time: null, key: profile.toLowerCase() }
}

export const extractTweetAuthorUsername = (article: HTMLElement) => readPost(article)?.username ?? null

export const getCurrentUsername = (): string | null => {
  const legacy = document.querySelector<HTMLAnchorElement>('a[data-testid="AppTabBar_Profile_Link"]')
  if (legacy) return profileName(legacy)
  const names = new Set(Array.from(document.querySelectorAll<HTMLAnchorElement>('nav a[href]'), link =>
    profileName(link)?.toLowerCase()).filter(Boolean))
  if (!names.size) return null
  for (const button of document.querySelectorAll(MENU_TRIGGER)) {
    if (button.closest(TWEET_SELECTOR)) continue
    const handle = button.querySelector('img[alt^="@"]')?.getAttribute('alt') ?? button.textContent
    const name = handle.match(/@(\w{1,15})\b/)?.[1]
    if (name && names.has(name.toLowerCase())) return name
  }
  return null
}

// 日時の直後から、本文やメディア、反応の行に入るまでだけを調べる。
const findTweetCaretButton = (article: HTMLElement, time: HTMLAnchorElement | null) => {
  if (article.dataset.testid === 'tweet') {
    const caret = Array.from(article.querySelectorAll<HTMLButtonElement>('[data-testid="caret"]'))
      .find(node => belongsTo(article, node))
    if (caret) return caret
  }
  if (!time) return null
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement instanceof HTMLButtonElement ||
      (node instanceof Element && node.matches('[aria-hidden="true"], button:not([aria-haspopup="menu"])'))
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  const candidates: HTMLButtonElement[] = []
  walker.currentNode = time
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (time.contains(node)) continue
    if (!(node instanceof Element)) {
      if (node.textContent?.trim()) break
      continue
    }
    if (node.matches('a, article, [role="article"], [role="link"], [role="group"], video, img, footer, p')) break
    if (node instanceof HTMLButtonElement && node.matches(MENU_TRIGGER)) candidates.push(node)
  }
  if (candidates.length === 1) return candidates[0]
  const more = candidates.filter(button => button.querySelector('use[href="#icon-more-dots-hor"]'))
  return more.length === 1 ? more[0] : null
}

const createClickEvent = (): MouseEvent => new MouseEvent('click', {
  bubbles: true,
  cancelable: true,
})

const trackMenu = (caret: HTMLButtonElement, username: string) => {
  const previous = new Set(document.querySelectorAll('[role="menu"], [role="menuitem"], [data-testid="block"]'))
  return () => {
    const controls = caret.getAttribute('aria-controls')
    const expanded = caret.getAttribute('aria-expanded')
    const menus = Array.from(document.querySelectorAll('[role="menu"]')).filter(menu => !previous.has(menu))
    const legacy = caret.dataset.testid === 'caret'
    if (expanded !== 'true' && !(legacy && expanded === null)) return null
    if (legacy && !controls && !menus.length) {
      const item = findBlockMenuItem(username)
      return item && !previous.has(item) && !item.closest('[role="menu"]') ? item : null
    }
    if (menus.length !== 1) return null
    const menu = menus[0]
    const label = menu.getAttribute('aria-labelledby')
    if (controls && document.getElementById(controls) !== menu) return null
    if (label && document.getElementById(label) !== caret) return null
    if (!label && !controls && !legacy && document.querySelectorAll(`${MENU_TRIGGER}[aria-expanded="true"]`).length !== 1) return null
    return findBlockMenuItem(username, menu)
  }
}

const blockTweetAuthor = async (
  article: HTMLElement,
  post: NonNullable<ReturnType<typeof readPost>>,
  account: string | undefined,
): Promise<boolean> => {
  const caret = findTweetCaretButton(article, post.time)
  if (!caret || caret.disabled || !article.isConnected || caret.getAttribute('aria-expanded') === 'true') return false

  const { username } = post
  const stillTarget = () => {
    const current = readPost(article)
    return article.isConnected && current?.key === post.key &&
      (!post.time || (current.time === post.time && findTweetCaretButton(article, current.time) === caret)) &&
      getCurrentUsername()?.toLowerCase() === account
  }

  const findMenu = trackMenu(caret, username)

  caret.dispatchEvent(createClickEvent())
  const menuItem = findMenu() ?? await waitForBlockAction(findMenu)
  if (!menuItem || !stillTarget() || findMenu() !== menuItem) {
    if (caret.isConnected && caret.getAttribute('aria-expanded') === 'true') caret.dispatchEvent(createClickEvent())
    else if (menuItem) menuItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    return false
  }
  const confirmation = trackBlockConfirmation(username, () => menuItem.dispatchEvent(createClickEvent()))
  const confirmButton = confirmation.find() ?? await waitForBlockAction(confirmation.find)
  if (!confirmButton || !stillTarget() || confirmation.find() !== confirmButton) {
    confirmation.cancel()
    return false
  }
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

const resetIfPostChanged = (article: HTMLElement, post = readPost(article)): void => {
  const action = blockActions.get(article)
  if (action && post && post.key !== action.key) {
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

  const post = readPost(article)
  if (!post || !article.contains(button)) return showFailure(button, '投稿者を特定できませんでした')

  const { username } = post
  const author = username.toLowerCase()
  if (pendingAuthors.has(author)) return
  const action = { key: post.key, button }
  blockActions.set(article, action)
  const account = getCurrentUsername()?.toLowerCase()
  if (account === author) {
    return showFailure(button, '自分自身はブロックできません')
  }

  pendingAuthors.add(author)
  let success = false
  try {
    setButtonState(button, 'processing')
    success = await blockTweetAuthor(article, post, account)
  } catch (error) {
    console.error('ブロックボタン処理エラー:', error)
  } finally {
    pendingAuthors.delete(author)
  }

  resetIfPostChanged(article)
  if (blockActions.get(article) !== action) {
    if (!success) void chrome.runtime.sendMessage({ action: 'notifyFailure', message: '投稿が変更されたためブロックできませんでした' })
    return
  }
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

export const insertBlockButton = (article: HTMLElement): HTMLButtonElement | null => {
  const post = readPost(article)
  const previousButton = blockActions.get(article)?.button
  resetIfPostChanged(article, post)
  const existing = article.querySelector<HTMLButtonElement>(`.${BLOCK_BUTTON_CLASS}`)
  const local = existing && !belongsTo(article, existing)
    ? Array.from(article.querySelectorAll<HTMLButtonElement>(`.${BLOCK_BUTTON_CLASS}`)).find(node => belongsTo(article, node))
    : existing
  const caret = post && findTweetCaretButton(article, post.time)
  const parent = caret?.parentElement
  const legacy = caret?.dataset.testid === 'caret'
  if (!caret || !parent || (!legacy && post.username.toLowerCase() === getCurrentUsername()?.toLowerCase())) {
    local?.remove()
    return null
  }

  let previous = caret.previousElementSibling
  while (previous?.matches('span[aria-hidden="true"]')) previous = previous.previousElementSibling
  if (local && previous === local) return null

  const button = local ?? previousButton ?? createBlockButton(article)
  button.className = caret.className
  button.classList.add(BLOCK_BUTTON_CLASS)
  // React が元の親から「…」を外せるよう、X の要素は移動しない。
  if (legacy && parent !== article) {
    parent.style.display = 'flex'
    parent.style.flexDirection = 'row'
    parent.style.alignItems = 'center'
  }
  if (!legacy) {
    button.style.width = button.style.height = '32px'
    button.style.marginBlock = getComputedStyle(caret).marginBlock
  }
  caret.before(button)
  return local ? null : button
}

const LOADER_SELECTOR = '[role="progressbar"], [aria-busy="true"]'
const loadingRegion = (node: Element) => node.closest('[role="feed"], [role="list"], ul, ol') ??
  node.closest('section, [role="region"], [role="tabpanel"], main, [role="main"]')
let warned = false
export const postsWithoutButtons = (root: HTMLElement, limit = 2) => {
  if (!root.isConnected || root.querySelector(`.${BLOCK_BUTTON_CLASS}`)) return []
  const loading = Array.from(root.querySelectorAll(LOADER_SELECTOR))
    .filter(loader => !loader.closest(`aside, nav, [role="complementary"], ${TWEET_SELECTOR}`) && isPresented(loader))
    .map(loadingRegion)
  const self = getCurrentUsername()?.toLowerCase()
  const posts: HTMLElement[] = []
  for (const article of root.querySelectorAll<HTMLElement>(TWEET_SELECTOR)) {
    if (article.parentElement?.closest(TWEET_SELECTOR) || article.closest('[hidden], [aria-hidden="true"]')) continue
    const name = readPost(article)?.username ?? article.textContent.match(/@(\w{1,15})\b/)?.[1]
    if (!name || name.toLowerCase() === self || article.closest('[aria-busy="true"]')) continue
    if (loading.some(region => region ? region.contains(article) : !loadingRegion(article))) continue
    posts.push(article)
    if (posts.length === limit) break
  }
  return posts.length >= 2 ? posts : []
}

const missingButtons = (root: HTMLElement) => !warned && postsWithoutButtons(root).length > 0

export const observeTweetArticles = (root: HTMLElement = document.body): MutationObserver => {
  let timer: number | undefined
  const checkDisplay = () => {
    if (!missingButtons(root)) {
      window.clearTimeout(timer)
      timer = undefined
      return
    }
    if (timer !== undefined) return
    timer = window.setTimeout(() => {
      timer = undefined
      if (!missingButtons(root)) return
      warned = true
      void chrome.runtime.sendMessage({
        action: 'notifyFailure', message: 'X の画面が変わったため、ブロックボタンを表示できません',
      })
    }, 4000)
  }
  root.querySelectorAll<HTMLElement>(TWEET_SELECTOR).forEach(insertBlockButton)
  checkDisplay()

  const observer = new MutationObserver(mutations => {
    const articles = new Set<HTMLElement>()
    let checkLoading = false
    for (const { target, addedNodes, removedNodes, attributeName } of mutations) {
      if (attributeName === 'style' || attributeName === 'class' || attributeName === 'hidden') {
        if (target instanceof Element && (target.matches(LOADER_SELECTOR) || target.querySelector(LOADER_SELECTOR))) {
          checkLoading = true
        }
        continue
      }
      checkLoading = true
      if (!removedNodes.length && addedNodes.length === 1 &&
        addedNodes[0] instanceof Element && addedNodes[0].classList.contains(BLOCK_BUTTON_CLASS)) continue
      if (target instanceof HTMLElement) {
        const article = target.closest<HTMLElement>(TWEET_SELECTOR)
        if (article && !target.closest(`.${BLOCK_BUTTON_CLASS}`)) articles.add(article)
      }
      for (const node of addedNodes) {
        if (!(node instanceof HTMLElement) || node.classList.contains(BLOCK_BUTTON_CLASS)) continue
        if (node.matches(TWEET_SELECTOR)) articles.add(node)
        node.querySelectorAll<HTMLElement>(TWEET_SELECTOR).forEach(child => articles.add(child))
      }
    }
    articles.forEach(insertBlockButton)
    if (checkLoading) checkDisplay()
  })

  observer.observe(root, {
    childList: true,
    subtree: true,
    attributeFilter: ['href', 'data-testid', 'aria-haspopup', 'role', 'aria-busy', 'hidden', 'aria-hidden', 'style', 'class'],
  })
  return observer
}
