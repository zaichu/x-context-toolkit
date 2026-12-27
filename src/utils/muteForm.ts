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
  } catch (error) {
    console.error('ミュートキーワード追加リンクの操作エラー:', error)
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
    if (!addButton) {
      throw new Error('追加ボタンが見つかりません')
    }

    if (
      !isMuteKeywordPage() || findKeywordInput() !== inputField ||
      inputField.value !== keyword || findAddButton(inputField) !== addButton
    ) {
      return { success: false }
    }

    const previousAlert = getFormAlert(inputField)
    addButton.click()
    const tSaveClicked = performance.now()

    const saved = await waitForSaveToSettle(inputField, keyword, previousAlert)
    const tSettled = performance.now()

    const timings = {
      inputFoundMs: tInputFound - tStart,
      saveClickedMs: tSaveClicked - tInputFound,
      settledMs: tSettled - tSaveClicked,
    }
    if (saved === false) return { success: false, timings }
    if (!saved) return { success: false, unconfirmed: true, timings }

    return { success: true, timings }

  } catch (error) {
    console.error('フォーム入力エラー:', error)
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

// 表示中かつ有効（disabled/aria-disabled="true"でない）ボタンか
const isUsableButton = (button: HTMLButtonElement | null): button is HTMLButtonElement => {
  if (!button) return false
  if (button.disabled) return false
  if (button.getAttribute('aria-disabled') === 'true') return false
  return !!button.offsetParent
}

// 多言語ラベルの網羅は増やさず、保存/Saveのみで判定する
const SAVE_LABEL_PATTERN = /save|保存/i

const hasSaveLabel = (button: HTMLButtonElement): boolean => {
  const ariaLabel = button.getAttribute('aria-label') ?? ''
  const text = button.textContent ?? ''
  return SAVE_LABEL_PATTERN.test(ariaLabel) || SAVE_LABEL_PATTERN.test(text)
}

const findAddButton = (input: HTMLInputElement): HTMLButtonElement | null => {
  const form = input.form
  // 入力欄と保存ボタンを囲む要素は X の画面によって異なるため、専用の識別子は画面全体から探す
  const saveButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(SELECTORS.addButton))
    .filter(button => isUsableButton(button) && (!button.form || button.form === form))
  if (saveButtons.length === 1) return saveButtons[0]

  const controls = form?.elements ?? input.closest(SELECTORS.container)?.querySelectorAll('button')
  if (!controls) return null

  const candidates = Array.from(controls).filter((button): button is HTMLButtonElement =>
    button instanceof HTMLButtonElement && button.form === form && isUsableButton(button) &&
    (button.matches(SELECTORS.addButton) || button.getAttribute('type') === 'submit' || (!form && hasSaveLabel(button))),
  )
  return candidates.length === 1 ? candidates[0] : null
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
  const button = await waitForCondition<HTMLButtonElement>(
    () => findAddButton(input) ?? undefined,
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

const getFormAlert = (input: HTMLInputElement) => {
  const container = input.form ?? input.closest(SELECTORS.container)
  return container?.querySelector('[role="alert"]')?.textContent?.trim()
}

const waitForSaveToSettle = (input: HTMLInputElement, keyword: string, previousAlert: string | undefined) =>
  waitForCondition<boolean | null>(
    () => {
      if (isMuteKeywordsListPage()) return true
      if (!isMuteKeywordPage()) return null

      const current = input.isConnected ? input : findKeywordInput()
      if (!current) return null
      const alert = getFormAlert(current)
      if (current.getAttribute('aria-invalid') === 'true') return false
      if (alert && (current !== input || alert !== previousAlert)) return false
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
