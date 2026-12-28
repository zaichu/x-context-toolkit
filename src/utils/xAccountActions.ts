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

const DIALOG_SELECTOR = 'dialog, [role="alertdialog"], [role="dialog"]'

const matchesTarget = (text: string, targetMention: string, allowMissing: boolean): boolean => {
  const mentions = text.match(/@[a-z0-9_]*/g)
  return mentions ? mentions.every((mention) => mention === targetMention) : allowMissing
}

const isBlockAction = (text: string, targetMention: string): boolean => {
  const label = text.replaceAll(targetMention, '').trim()
  return /^(?:block|(?:さん)?(?:を\s*)?ブロック(?:する)?)$/.test(label)
}

const isAvailable = (item: HTMLElement): boolean =>
  !item.closest('[hidden], [aria-hidden="true"], [aria-disabled="true"], :disabled') &&
  item.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false

const canPressBlock = (item: HTMLElement, target: string): boolean => {
  const label = item.getAttribute('aria-label')?.trim().toLowerCase()
  if (label && (!matchesTarget(label, target, true) || !isBlockAction(label, target))) return false
  return item.dataset.testid !== 'unblock' && isBlockAction(item.textContent.toLowerCase(), target) && isAvailable(item)
}

export const findBlockMenuItem = (username: string): HTMLElement | null => {
  const target = `@${username.toLowerCase()}`
  for (const item of document.querySelectorAll<HTMLElement>('[data-testid="block"], [role="menuitem"]')) {
    const text = item.textContent.toLowerCase()
    if (matchesTarget(text, target, item.dataset.testid === 'block') && canPressBlock(item, target)) return item
  }
  return null
}

// textContent だけでは、見出し末尾のユーザー名に隣のボタンの「Block」が連結される。
const confirmationText = (node: Node): string => {
  if (node instanceof HTMLButtonElement) return ` ${node.textContent} `
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  return Array.from(node.childNodes, confirmationText).join('')
}

const matchesSheetTarget = (sheet: Element, target: string): boolean =>
  matchesTarget(confirmationText(sheet).toLowerCase(), target, true) &&
  matchesTarget(sheet.getAttribute('aria-label')?.toLowerCase() ?? '', target, true)

const isBlockConfirmButton = (button: HTMLButtonElement, username: string): boolean => {
  const target = `@${username.toLowerCase()}`
  return canPressBlock(button, target) && matchesSheetTarget(button.closest(DIALOG_SELECTOR) ?? button, target)
}

export const findBlockConfirmButton = (username: string): HTMLButtonElement | null => {
  const testIdButton = document.querySelector<HTMLButtonElement>(
    'button[data-testid="confirmationSheetConfirm"]'
  )
  if (testIdButton && isBlockConfirmButton(testIdButton, username)) {
    return testIdButton
  }

  const dialog = document.querySelector(DIALOG_SELECTOR)
  if (!dialog) return null
  for (const button of dialog.querySelectorAll('button')) {
    if (isBlockConfirmButton(button, username)) return button
  }

  const xConfirmButton = document.evaluate(
    '//*[@id="layers"]/div[2]/div/div/div/div/div/div[2]/div[2]/div[2]/button[1]',
    document,
    null,
    XPathResult.FIRST_ORDERED_NODE_TYPE,
    null
  ).singleNodeValue
  if (!(xConfirmButton instanceof HTMLButtonElement) || !isAvailable(xConfirmButton)) return null
  if (xConfirmButton.textContent?.trim() || xConfirmButton.getAttribute('aria-label')?.trim()) return null
  const sheet = xConfirmButton.closest(DIALOG_SELECTOR)
  if (!sheet) return null
  const text = confirmationText(sheet).toLowerCase()
  const targetMention = `@${username}`.toLowerCase()
  if (!matchesTarget(text, targetMention, false)) return null
  const question = text.split(/[?？]/, 1)[0].trim().replace(/しますか$/, '')
  if (!question.includes(targetMention) || !isBlockAction(question, targetMention)) return null
  console.warn('findBlockConfirmButton: absolute XPath fallback matched')
  return xConfirmButton
}

const NOTICE_SELECTOR = '[role="alert"], [role="status"], [data-testid="toast"]'
const FAILURE_PATTERN = /失敗|できません|もう一度|エラー|\b(?:error|failed|try again|something went wrong)\b/i
const ERROR_GRACE_MS = 350

const readFailures = () => {
  const failures = new Map<HTMLElement, string>()
  for (const node of document.querySelectorAll<HTMLElement>(NOTICE_SELECTOR)) {
    const text = `${node.textContent} ${node.getAttribute('aria-label') ?? ''}`.trim()
    if (FAILURE_PATTERN.test(text.replace(/@[a-z0-9_]+/gi, '')) && isAvailable(node)) failures.set(node, text)
  }
  return failures
}

const hasBlockConfirmation = (username: string): boolean => {
  if (findBlockConfirmButton(username)) return true
  const target = `@${username.toLowerCase()}`
  for (const sheet of document.querySelectorAll(DIALOG_SELECTOR)) {
    if (!matchesSheetTarget(sheet, target)) continue
    const hasBlockButton = Array.from(sheet.querySelectorAll('button')).some(button =>
      isBlockAction(button.textContent.toLowerCase(), target),
    )
    if (hasBlockButton || sheet.querySelector('[data-testid="confirmationSheetConfirm"]')) return true
  }
  return false
}

export const pressBlockConfirmButton = async (confirmButton: HTMLButtonElement, username: string): Promise<boolean> => {
  if (findBlockConfirmButton(username) !== confirmButton) return false
  const previous = readFailures()
  const hasNewFailure = () => {
    for (const [node, text] of readFailures()) {
      if (previous.get(node) !== text) return true
    }
    return false
  }
  const sheet = confirmButton.closest(DIALOG_SELECTOR)
  const isOpen = () => sheet?.isConnected || confirmButton.isConnected || hasBlockConfirmation(username)
  const options = {
    pollIntervalMs: 50,
    observeTarget: document,
    observeOptions: { childList: true, subtree: true, characterData: true },
  }

  confirmButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  const closed = await waitForCondition(() => {
    if (hasNewFailure()) return false
    return isOpen() ? undefined : true
  }, { ...options, timeoutMs: 2_000 })
  if (!closed) return false

  const failed = await waitForCondition(() => hasNewFailure() || undefined, { ...options, timeoutMs: ERROR_GRACE_MS })
  return !failed && !isOpen()
}
