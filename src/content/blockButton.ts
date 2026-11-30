// Xの各ポストに常設する🚫ブロックボタンの機能
// 現在ページ内のX公式DOMだけを操作し、別タブ・別ウィンドウは一切開かない。
import { extractUsernameFromProfileUrl, findBlockMenuItem, findBlockConfirmButton } from '../utils/xAccountActions'
import { waitForCondition } from '../utils/waitForCondition'

const TWEET_SELECTOR = 'article[data-testid="tweet"]'
const BLOCK_BUTTON_CLASS = 'block-button'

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

// 対象articleに属するcaret（その他）メニューボタンを検索する
const findTweetCaretButton = (article: HTMLElement): HTMLButtonElement | null => {
  const button = article.querySelector<HTMLButtonElement>('[data-testid="caret"]')
  if (button && button.closest('article') === article && !button.disabled) {
    return button
  }
  return null
}

const createClickEvent = (): MouseEvent => new MouseEvent('click', {
  bubbles: true,
  cancelable: true,
})

// メニュー押下から確認ボタンが出るまで待つ上限
const CONFIRM_APPEAR_TIMEOUT_MS = 2_000
const CONFIRM_APPEAR_POLL_MS = 50
// 確認クリック後にシートが閉じたことを確かめる上限
const CONFIRM_CLOSE_TIMEOUT_MS = 2_000
const CONFIRM_CLOSE_POLL_MS = 50

// このポストの投稿者をX公式DOM経由でブロックする（別タブ・別ウィンドウは開かない）
const blockTweetAuthor = async (article: HTMLElement, username: string): Promise<boolean> => {
  const caretButton = findTweetCaretButton(article)
  if (!caretButton) {
    return false
  }
  caretButton.dispatchEvent(createClickEvent())

  // メニューと確認シートを画面に出さないよう1フレーム内で押す。
  // 同期で出ない確認ボタンだけ出現待ちに回し、従来成功していた経路は遅くしない。
  const fast = await new Promise<
    | { status: 'menu-missing' }
    | { status: 'menu-pressed' }
    | { status: 'pressed'; confirmButton: HTMLButtonElement; sheetAtClick: Element | null }
  >((resolve) => {
    window.requestAnimationFrame(() => {
      const menuItem = findBlockMenuItem(username)
      if (!menuItem) {
        resolve({ status: 'menu-missing' })
        return
      }
      menuItem.dispatchEvent(createClickEvent())
      const confirmButton = findBlockConfirmButton()
      if (!confirmButton) {
        resolve({ status: 'menu-pressed' })
        return
      }
      const sheetAtClick = confirmButton.closest('[role="alertdialog"], [role="dialog"]')
      confirmButton.dispatchEvent(createClickEvent())
      resolve({ status: 'pressed', confirmButton, sheetAtClick })
    })
  })
  if (fast.status === 'menu-missing') {
    return false
  }

  let confirmButton: HTMLButtonElement
  let sheetAtClick: Element | null
  if (fast.status === 'pressed') {
    confirmButton = fast.confirmButton
    sheetAtClick = fast.sheetAtClick
  } else {
    const lateConfirmButton = await waitForCondition(
      () => findBlockConfirmButton() ?? undefined,
      {
        timeoutMs: CONFIRM_APPEAR_TIMEOUT_MS,
        pollIntervalMs: CONFIRM_APPEAR_POLL_MS,
        observeTarget: document,
        observeOptions: { childList: true, subtree: true },
      },
    )
    if (!lateConfirmButton) {
      return false
    }
    confirmButton = lateConfirmButton
    sheetAtClick = confirmButton.closest('[role="alertdialog"], [role="dialog"]')
    confirmButton.dispatchEvent(createClickEvent())
  }
  // 成功の判定はボタンの有無ではなくシート自体の閉鎖で見る。
  // 送信中のdisabled化やボタンの差し替えではシートが残るため成功にしない。
  // 参照はクリック前に取得する（クリックでボタンが置き換えられると親を失うため）
  const closed = await waitForCondition<true>(
    () => {
      if (sheetAtClick) {
        return !sheetAtClick.isConnected ? true : undefined
      }
      return !confirmButton.isConnected && findBlockConfirmButton() === null
        ? true
        : undefined
    },
    {
      timeoutMs: CONFIRM_CLOSE_TIMEOUT_MS,
      pollIntervalMs: CONFIRM_CLOSE_POLL_MS,
      observeTarget: document,
      observeOptions: { childList: true, subtree: true },
    },
  ).catch(() => undefined)
  return closed === true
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

  if (getCurrentUsername()?.toLowerCase() === username.toLowerCase()) {
    const reason = '自分自身はブロックできません'
    setButtonState(button, 'failed', reason)
    notifyFailure(reason)
    return
  }

  setButtonState(button, 'processing')

  try {
    const success = await blockTweetAuthor(article, username)
    if (success) {
      setButtonState(button, 'done')
    } else {
      const reason = `@${username} のブロックに失敗しました`
      setButtonState(button, 'failed', reason)
      notifyFailure(reason)
    }
  } catch (error) {
    console.error('ブロックボタン処理エラー:', error)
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
  const grokButton = article.querySelector([
    '[data-testid="grok-action-button"]',
    '[data-testid="Grok"]',
    'button[aria-label^="Grok"]',
    'button[aria-label*=" Grok"]',
  ].join(', '))

  if (!grokButton || grokButton.closest('article') !== article) {
    return null
  }

  const action = grokButton.parentElement
  return action && action !== article && action.parentElement ? action : null
}

// articleに既にブロックボタンが挿入済みか判定する
export const hasBlockButton = (article: HTMLElement): boolean => {
  return article.querySelector(`.${BLOCK_BUTTON_CLASS}`) !== null
}

// articleにブロックボタンを挿入する（二重挿入は防止する）
export const insertBlockButton = (article: HTMLElement): HTMLButtonElement | null => {
  if (hasBlockButton(article)) {
    return null
  }

  const grokAction = findGrokAction(article)
  const insertionContainer = grokAction?.parentElement
  if (!grokAction || !insertionContainer) {
    return null
  }

  const grokButton = grokAction.querySelector<HTMLButtonElement>('button')
  if (!grokButton) {
    return null
  }

  const button = createBlockButton(grokButton)
  button.addEventListener('click', (event) => {
    void handleBlockButtonClick(article, button, event)
  })

  let blockAction: HTMLElement = button
  if (grokAction.tagName !== 'BUTTON') {
    blockAction = grokAction.cloneNode(false) as HTMLElement
    blockAction.removeAttribute('id')
    blockAction.removeAttribute('data-testid')
    blockAction.removeAttribute('aria-label')
    blockAction.removeAttribute('title')
    blockAction.removeAttribute('role')
    blockAction.appendChild(button)
  }

  // Grok枠と同じ親の直下にブロック枠だけを増やすとspace-between等で右側の枠から離れて見えるため、
  // 左側グループへまとめてGrokの隣に固定し、親直下の要素数（左側グループ／もっと見る枠の2つ）を保つ
  const leftGroup = document.createElement('div')
  leftGroup.style.display = 'flex'
  leftGroup.style.alignItems = 'center'
  insertionContainer.insertBefore(leftGroup, grokAction)
  leftGroup.appendChild(blockAction)
  leftGroup.appendChild(grokAction)

  return button
}

// article要素を処理する（ブロックボタン挿入のエントリーポイント）
const processArticle = (article: Element): void => {
  if (article instanceof HTMLElement && article.matches(TWEET_SELECTOR)) {
    insertBlockButton(article)
  }
}

// 追加ノードから対象articleを抽出して処理する
const processAddedNode = (node: Node): void => {
  if (!(node instanceof HTMLElement)) {
    return
  }
  processArticle(node)
  node.querySelectorAll(TWEET_SELECTOR).forEach(processArticle)
  const containingArticle = node.closest(TWEET_SELECTOR)
  if (containingArticle) {
    processArticle(containingArticle)
  }
}

// React SPAで動的追加されるポストへMutationObserverで追従し、🚫ボタンを挿入する
export const observeTweetArticles = (root: HTMLElement = document.body): MutationObserver => {
  root.querySelectorAll(TWEET_SELECTOR).forEach(processArticle)

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      mutation.addedNodes.forEach(processAddedNode)
    }
  })

  observer.observe(root, { childList: true, subtree: true })

  return observer
}
