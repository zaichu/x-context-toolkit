import { waitForCondition } from './waitForCondition'
import {
  ADD_KEYWORD_LINK_TIMEOUT_MS,
  ADD_MUTE_KEYWORDS_URL,
  KEYWORD_INPUT_TIMEOUT_MS,
  ADD_BUTTON_TIMEOUT_MS,
  MUTED_KEYWORDS_URL,
  SAVE_SETTLE_FALLBACK_TIMEOUT_MS,
} from './xMuteKeywords'
import type { FillMuteKeywordResponse } from './xMuteKeywords'

// 現在のページがミュートキーワード設定ページかチェック
export const isMuteKeywordPage = (): boolean => {
  return window.location.origin + window.location.pathname === ADD_MUTE_KEYWORDS_URL
}

// 現在のページがミュートキーワード一覧ページかチェック
export const isMuteKeywordsListPage = (): boolean => {
  return window.location.origin + window.location.pathname === MUTED_KEYWORDS_URL
}

// ミュートキーワード一覧ページにある追加リンク
const ADD_KEYWORD_LINK_SELECTOR = `a[href="${new URL(ADD_MUTE_KEYWORDS_URL).pathname}"]`

// ミュートキーワード一覧ページから追加リンクをクリックし、SPA遷移後にフォームへ入力する
export const prepareAndFillMuteKeywordForm = async (keyword: string): Promise<FillMuteKeywordResponse> => {
  try {
    const link = await waitForAddKeywordLink()
    if (!link) return { success: false, addLinkMissing: true }
    link.click()
  } catch {
    console.error('ミュートキーワード追加リンクの操作エラー')
    return { success: false }
  }

  // クリック後はfillMuteKeywordFormのwaitForKeywordInputがSPA遷移によるフォーム出現を待つ
  return fillMuteKeywordForm(keyword)
}

const waitForAddKeywordLink = async (): Promise<HTMLAnchorElement | null> => {
  const link = await waitForCondition<HTMLAnchorElement>(
    () => (document.querySelector(ADD_KEYWORD_LINK_SELECTOR) as HTMLAnchorElement | null) ?? undefined,
    {
      timeoutMs: ADD_KEYWORD_LINK_TIMEOUT_MS,
      pollIntervalMs: 100,
      observeTarget: document,
      observeOptions: { childList: true, subtree: true },
    },
  )
  return link ?? null
}

// ミュートキーワード入力フォームのセレクター
const SELECTORS = {
  // キーワード入力フィールド
  keywordInput: 'input[name="keyword"]',
  // 追加ボタン
  addButton: 'button[data-testid="settingsDetailSave"]',
  // メインコンテナ
  container: '[data-testid="primaryColumn"]'
}

// DOM操作でミュートキーワードを入力・追加
export const fillMuteKeywordForm = async (keyword: string): Promise<FillMuteKeywordResponse> => {
  const tStart = performance.now()
  try {
    // ページが読み込まれ、キーワード入力フィールドが使えるようになるまで待機
    const inputField = await waitForKeywordInput()
    if (inputField.value !== '') return { success: false, inputOccupied: true }
    const tInputFound = performance.now()

    // キーワードを一括入力
    inputKeyword(inputField, keyword)

    // 追加ボタンが有効になるまで条件待ちしてから取得
    const addButton = await waitForAddButtonEnabled(inputField)
    if (!addButton) return { success: false }

    if (
      !isMuteKeywordPage() || findKeywordInput() !== inputField ||
      inputField.value !== keyword || findAddButton(inputField) !== addButton
    ) {
      return { success: false }
    }

    const previousAlerts = getAlerts()
    const previousMatches = findKeywordMatches(keyword)
    addButton.click()
    const tSaveClicked = performance.now()

    const saved = await waitForSaveToSettle(inputField, keyword, previousAlerts, previousMatches)
    const tSettled = performance.now()

    const timings = {
      inputFoundMs: tInputFound - tStart,
      saveClickedMs: tSaveClicked - tInputFound,
      settledMs: tSettled - tSaveClicked,
    }
    if (saved === false) return { success: false, timings }
    if (!saved) return { success: false, unconfirmed: true, timings }

    return { success: true, timings }

  } catch {
    console.error('フォーム入力エラー')
    return { success: false }
  }
}

// キーワード入力欄が読み込まれるまで待機し、見つかった要素を返す
const waitForKeywordInput = async (): Promise<HTMLInputElement> => {
  const input = await waitForCondition<HTMLInputElement>(
    // 表示中かつdisabledでない、より厳密な条件でチェック
    () => {
      const keywordInput = findKeywordInput()
      return keywordInput && !keywordInput.disabled ? keywordInput : undefined
    },
    {
      timeoutMs: KEYWORD_INPUT_TIMEOUT_MS,
      pollIntervalMs: 100,
      observeTarget: document,
      observeOptions: {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['disabled', 'style', 'hidden', 'class'],
      },
    },
  )
  if (!input) throw new Error('ミュートキーワード入力欄が見つかりませんでした')
  return input
}

// キーワード入力フィールドを検索（表示されている要素のみ）
const findKeywordInput = (): HTMLInputElement | null => {
  const element = document.querySelector(SELECTORS.keywordInput) as HTMLInputElement | null
  return element && element.offsetParent ? element : null
}

const isUsableButton = (button: HTMLButtonElement): boolean =>
  !!button.offsetParent && !button.matches(':disabled') &&
  !button.closest('[aria-disabled="true"], [inert]') && getComputedStyle(button).visibility === 'visible'

const hasSaveLabel = (button: HTMLButtonElement): boolean => {
  const label = (button.innerText ?? button.textContent).trim() || button.getAttribute('aria-label')?.trim()
  return label === '保存' || label === 'Save'
}

const findAddButton = (input: HTMLInputElement): HTMLButtonElement | null | undefined => {
  const form = input.form
  const identified = Array.from(document.querySelectorAll<HTMLButtonElement>(SELECTORS.addButton))
    .filter(button => (!button.form || button.form === form) && isUsableButton(button))
  if (identified.length > 1) return null
  if (identified.length === 1) return identified[0]
  if (!form) return undefined

  const candidates = Array.from(form.elements).filter((button): button is HTMLButtonElement =>
    button instanceof HTMLButtonElement && hasSaveLabel(button) && isUsableButton(button),
  )
  return candidates.length > 1 ? null : candidates[0]
}

// キーワードを入力（ネイティブsetterで一括設定し、input/changeイベントを1回ずつ発火する）
const inputKeyword = (input: HTMLInputElement, keyword: string): void => {
  input.focus()
  setNativeInputValue(input, keyword)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

// React管理下のinputでも変更として認識されるよう、ネイティブsetterを使う。
const setNativeInputValue = (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
}

// 追加ボタンが有効になるまで条件待ちする（固定スリープではなく、MutationObserver＋バックストップpollでDOM状態を確認する）
const waitForAddButtonEnabled = async (input: HTMLInputElement): Promise<HTMLButtonElement | null> => {
  const button = await waitForCondition<HTMLButtonElement | null>(
    () => findAddButton(input),
    {
      timeoutMs: ADD_BUTTON_TIMEOUT_MS,
      pollIntervalMs: 100,
      observeTarget: document,
      observeOptions: {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['disabled', 'aria-disabled', 'style', 'hidden', 'class'],
      },
    },
  )
  return button ?? null
}

const getAlerts = () => new Map(
  Array.from(document.querySelectorAll('[role="alert"]'), alert => [alert, alert.textContent.trim()]),
)

const findKeywordMatches = (keyword: string) => {
  const list = document.querySelector(SELECTORS.container) ?? document.querySelector('main')
  if (!list) return []
  return Array.from(list.querySelectorAll('div, span, li')).filter(row =>
    !row.childElementCount && row.textContent.trim() === keyword &&
    !row.closest(`form, button, ${ADD_KEYWORD_LINK_SELECTOR}, [role="alert"], [role="status"], [hidden]`) &&
    row.checkVisibility?.({ visibilityProperty: true }) !== false,
  )
}

const waitForSaveToSettle = (
  input: HTMLInputElement,
  keyword: string,
  previousAlerts: Map<Element, string>,
  previousMatches: Element[],
) =>
  waitForCondition<boolean | null>(
    () => {
      for (const [alert, text] of getAlerts()) {
        if (text && previousAlerts.get(alert) !== text) return false
      }
      const current = input.isConnected ? input : findKeywordInput()
      if (current?.getAttribute('aria-invalid') === 'true') return false
      if (isMuteKeywordsListPage()) {
        return findKeywordMatches(keyword).some(row => !previousMatches.includes(row)) || undefined
      }
      if (!isMuteKeywordPage() || !current) return null
      if (current !== input && current.value !== keyword) return null
      return undefined
    },
    {
      timeoutMs: SAVE_SETTLE_FALLBACK_TIMEOUT_MS,
      pollIntervalMs: 50,
      observeTarget: document,
      observeOptions: {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['aria-invalid', 'role'],
      },
    },
  )
