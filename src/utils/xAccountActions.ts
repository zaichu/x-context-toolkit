// Xのアカウントブロック機能で使うDOM操作ユーティリティ
import { waitForCondition } from './waitForCondition'
import { createFailureCheck, ERROR_GRACE_MS, isAvailable, isPresented, type Presentation } from './xNotices'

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

const canPressBlock = (item: HTMLElement, target: string): boolean => {
  const label = item.getAttribute('aria-label')?.trim().toLowerCase()
  if (label && (!matchesTarget(label, target, true) || !isBlockAction(label, target))) return false
  return item.dataset.testid !== 'unblock' && isBlockAction(item.textContent.toLowerCase(), target) && isAvailable(item)
}

export const findBlockMenuItem = (username: string, root: ParentNode = document): HTMLElement | null => {
  const target = `@${username.toLowerCase()}`
  const matches = Array.from(root.querySelectorAll<HTMLElement>('[data-testid="block"], [role="menuitem"]'))
    .filter(item => matchesTarget(item.textContent.toLowerCase(), target, false) && canPressBlock(item, target))
  return matches.length === 1 ? matches[0] : null
}

// textContent だけでは、見出し末尾のユーザー名に隣のボタンの「Block」が連結される。
const confirmationText = (node: Node, mode: Presentation = 'both'): string => {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (node instanceof Element && !isPresented(node, mode)) return ''
  const text = Array.from(node.childNodes, child => confirmationText(child, mode)).join('')
  return node instanceof HTMLButtonElement ? ` ${text} ` : text
}

const matchesSheetTarget = (sheet: Element, target: string, requireName = false): boolean => {
  const sources = [sheet]
  const accessible = [sheet.getAttribute('aria-label') ?? '', confirmationText(sheet, 'accessible')]
  const references = [sheet.getAttribute('aria-labelledby'), sheet.getAttribute('aria-describedby')]
  for (const id of references.join(' ').match(/\S+/g) ?? []) {
    const reference = document.getElementById(id)
    if (!reference) {
      if (!matchesTarget(confirmationText(sheet).toLowerCase(), target, false)) return false
      continue
    }
    sources.push(reference)
    // 非表示の子孫まで読み上げるのは、直接の参照先自体が非表示のときだけ。
    const description = isPresented(reference, 'accessible') ? confirmationText(reference, 'accessible') : reference.textContent
    accessible.push(description, reference.getAttribute('aria-label') ?? '')
  }
  // 本人の根拠には両方で確認できる名前を使い、別人の名前は片方だけでも拒否する。
  const text = (mode: Presentation) => sources.map(node => confirmationText(node, mode)).join(' ').toLowerCase()
  return matchesTarget(text('both'), target, !requireName) &&
    matchesTarget(text('visible'), target, true) &&
    matchesTarget(accessible.join(' ').toLowerCase(), target, true)
}

export const trackBlockConfirmation = (username: string, open: () => void) => {
  const previous = new Set(document.querySelectorAll(`button, ${DIALOG_SELECTOR}`))
  const opened = new Set<Element>()
  const currentSheet = () => {
    for (const sheet of document.querySelectorAll(DIALOG_SELECTOR)) {
      if (!previous.has(sheet)) opened.add(sheet)
    }
    return opened.size === 1 ? [...opened][0] : null
  }
  open()
  const openedByClick = currentSheet()
  const buttonsAtClick = new Set(openedByClick?.querySelectorAll('button'))
  const find = () => {
    const sheet = currentSheet()
    const button = findBlockConfirmButton(username)
    if (!button || previous.has(button) || opened.size > 1 || button.closest(DIALOG_SELECTOR) !== sheet) return null
    return button
  }
  const cancel = () => {
    const sheet = currentSheet()
    if (!sheet?.isConnected || sheet !== openedByClick) return
    const buttons = Array.from(sheet.querySelectorAll('button')).filter(button =>
      !previous.has(button) && button.closest(DIALOG_SELECTOR) === sheet && isAvailable(button))
    const cancelButton = buttons.find(button => /^(cancel|キャンセル)$/i.test(button.textContent.trim()))
    const block = buttons.find(button => /^(block|ブロック)$/i.test(button.textContent.trim()))
    if (buttons.length === 2 && block && cancelButton && buttons.every(button => buttonsAtClick.has(button))) {
      cancelButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    }
  }
  return { find, cancel }
}

export const findBlockConfirmButton = (username: string): HTMLButtonElement | null => {
  const target = `@${username.toLowerCase()}`
  const selector = `button[data-testid="confirmationSheetConfirm"], :is(${DIALOG_SELECTOR}) button`
  const matches = Array.from(document.querySelectorAll<HTMLButtonElement>(selector))
    .filter(button => canPressBlock(button, target) && matchesSheetTarget(button.closest(DIALOG_SELECTOR) ?? button, target, true))
  return matches.length === 1 ? matches[0] : null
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

export const waitForBlockAction = <T>(find: () => T | null | undefined, timeoutMs = 2_000) =>
  waitForCondition(() => find() ?? undefined, {
    timeoutMs,
    pollIntervalMs: 50,
    observeTarget: document,
    observeOptions: { childList: true, subtree: true, characterData: true },
  })

export const pressBlockConfirmButton = async (confirmButton: HTMLButtonElement, username: string): Promise<boolean> => {
  if (findBlockConfirmButton(username) !== confirmButton) return false
  const hasNewFailure = createFailureCheck()
  const sheet = confirmButton.closest(DIALOG_SELECTOR)
  const isOpen = () => sheet?.isConnected || confirmButton.isConnected || hasBlockConfirmation(username)

  confirmButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  const closed = await waitForBlockAction(() => {
    if (hasNewFailure()) return false
    return isOpen() ? undefined : true
  })
  if (!closed) return false

  const failed = await waitForBlockAction(() => hasNewFailure() || undefined, ERROR_GRACE_MS)
  return !failed && !isOpen()
}
