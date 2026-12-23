// Xのアカウントブロック機能で使うDOM操作ユーティリティ
import { waitForCondition } from './waitForCondition'

// ユーザー名として扱わない予約パス
export const RESERVED_PROFILE_PATHS = [
  'home',
  'explore',
  'settings',
  'search',
  'notifications',
  'messages',
  'i',
  'compose',
  'login',
  'logout',
  'tos',
  'privacy',
  'about',
  'download',
  'account',
  'hashtag',
  'intent',
] as const

// プロフィールリンクとして許可するサブパス（これ以外の追加パスは曖昧な対象として拒否する）
const ALLOWED_PROFILE_SUBPATHS = [
  'status',
  'with_replies',
  'media',
  'likes',
  'following',
  'followers',
  'lists',
  'highlights',
]

const USERNAME_PATTERN = /^[A-Za-z0-9_]{1,15}$/
const ALLOWED_HOSTS = ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com']

// プロフィールURLから安全にユーザー名を抽出する。予約パスや不正・曖昧なURLはnullを返す
// hrefは相対指定で来るためx.com基準で解決する（絶対URLはそのまま解釈される）
export const extractUsernameFromProfileUrl = (url: string): string | null => {
  let parsed: URL
  try {
    parsed = new URL(url, 'https://x.com')
  } catch {
    return null
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.includes(parsed.hostname)) {
    return null
  }

  const segments = parsed.pathname.split('/').filter((segment) => segment.length > 0)
  const [username, subpath] = segments

  if (!username || !USERNAME_PATTERN.test(username)) {
    return null
  }

  if ((RESERVED_PROFILE_PATHS as readonly string[]).includes(username.toLowerCase())) {
    return null
  }

  // サブパスがある場合は既知のプロフィール系パスのみ許可し、それ以外は曖昧な対象として拒否する
  if (subpath !== undefined && !ALLOWED_PROFILE_SUBPATHS.includes(subpath)) {
    return null
  }

  return username
}

// ブロック解除の項目を誤って選ばないための判定
const isUndoActionLabel = (text: string): boolean => /解除|unblock/i.test(text)

const BLOCK_KEYWORDS = ['block', 'ブロック']
const DIALOG_SELECTOR = '[role="alertdialog"], [role="dialog"]'

const matchesTarget = (text: string, targetMention: string, allowMissing: boolean): boolean => {
  const mentions = text.match(/@[a-z0-9_]*/g)
  return mentions ? mentions.every((mention) => mention === targetMention) : allowMissing
}

const isBlockMenuItem = (
  item: HTMLElement,
  targetMention: string,
  source: 'testId' | 'text'
): boolean => {
  const text = item.textContent ?? ''
  const normalized = text.toLowerCase()
  if (!matchesTarget(normalized, targetMention, source === 'testId')) {
    return false
  }

  const label = source === 'testId' ? normalized.replaceAll(targetMention, '') : text
  return (
    !isUndoActionLabel(label) &&
    (source === 'testId' || BLOCK_KEYWORDS.some((keyword) => normalized.includes(keyword)))
  )
}

// 開いているメニュー内から対象ユーザーのブロック項目を検索する
export const findBlockMenuItem = (username: string): HTMLElement | null => {
  const targetMention = `@${username}`.toLowerCase()
  const testIdItem = document.querySelector<HTMLElement>('[data-testid="block"]')
  if (testIdItem && isBlockMenuItem(testIdItem, targetMention, 'testId')) {
    return testIdItem
  }

  const items = document.querySelectorAll<HTMLElement>('[role="menuitem"]')

  for (const item of items) {
    if (isBlockMenuItem(item, targetMention, 'text')) {
      return item
    }
  }

  return null
}

// textContent だけでは、見出し末尾のユーザー名に隣のボタンの「Block」が連結される。
const confirmationText = (node: Node): string => {
  if (node instanceof HTMLButtonElement) return ` ${node.textContent} `
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  return Array.from(node.childNodes, confirmationText).join('')
}

const matchesConfirmTarget = (button: HTMLButtonElement, username: string): boolean => {
  const sheet = button.closest(DIALOG_SELECTOR) ?? button
  return matchesTarget(confirmationText(sheet).toLowerCase(), `@${username}`.toLowerCase(), true)
}

export const findBlockConfirmButton = (username: string): HTMLButtonElement | null => {
  const testIdButton = document.querySelector<HTMLButtonElement>(
    '[data-testid="confirmationSheetConfirm"]'
  )
  if (testIdButton && !testIdButton.disabled && matchesConfirmTarget(testIdButton, username)) {
    return testIdButton
  }

  const dialog = document.querySelector(DIALOG_SELECTOR)
  if (!dialog) return null
  for (const button of dialog.querySelectorAll('button')) {
    const text = (button.textContent ?? '').toLowerCase()
    if (button.disabled || isUndoActionLabel(text)) continue
    if (BLOCK_KEYWORDS.some((keyword) => text.includes(keyword)) && matchesConfirmTarget(button, username)) {
      return button
    }
  }

  const xConfirmButton = document.evaluate(
    '//*[@id="layers"]/div[2]/div/div/div/div/div/div[2]/div[2]/div[2]/button[1]',
    document,
    null,
    XPathResult.FIRST_ORDERED_NODE_TYPE,
    null
  ).singleNodeValue
  if (!(xConfirmButton instanceof HTMLButtonElement) || xConfirmButton.disabled) return null
  if (xConfirmButton.textContent?.trim() || xConfirmButton.getAttribute('aria-label')?.trim()) return null
  const sheet = xConfirmButton.closest(DIALOG_SELECTOR)
  if (!sheet) return null
  const text = confirmationText(sheet).toLowerCase()
  const targetMention = `@${username}`.toLowerCase()
  if (!matchesTarget(text, targetMention, false)) return null
  const label = text.replaceAll(targetMention, '')
  if (isUndoActionLabel(label) || !BLOCK_KEYWORDS.some((keyword) => label.includes(keyword))) return null
  console.warn('findBlockConfirmButton: absolute XPath fallback matched')
  return xConfirmButton
}

const CONFIRM_CLOSE_TIMEOUT_MS = 2_000
const CONFIRM_CLOSE_POLL_MS = 50

export const pressBlockConfirmButton = (confirmButton: HTMLButtonElement, username: string): Promise<boolean> => {
  if (!matchesConfirmTarget(confirmButton, username)) return Promise.resolve(false)
  const sheetAtClick = confirmButton.closest(DIALOG_SELECTOR)
  confirmButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  return waitForCondition<true>(
    () => {
      if (sheetAtClick) {
        return !sheetAtClick.isConnected ? true : undefined
      }
      return !confirmButton.isConnected && findBlockConfirmButton(username) === null
        ? true
        : undefined
    },
    {
      timeoutMs: CONFIRM_CLOSE_TIMEOUT_MS,
      pollIntervalMs: CONFIRM_CLOSE_POLL_MS,
      observeTarget: document,
      observeOptions: { childList: true, subtree: true },
    },
  ).then((closed) => closed === true).catch(() => false)
}
