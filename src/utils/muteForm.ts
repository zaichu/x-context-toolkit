import { waitForCondition } from './waitForCondition'
import { createFailureCheck, ERROR_GRACE_MS } from './xNotices'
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
  container: '[data-testid="primaryColumn"]',
}

// DOM操作でミュートキーワードを入力・追加
export const fillMuteKeywordForm = async (keyword: string): Promise<FillMuteKeywordResponse> => {
  const tStart = performance.now()
  try {
    // ページが読み込まれ、キーワード入力フィールドが使えるようになるまで待機
    const inputField = await waitForKeywordInput()
    if (!inputField || findEditableKeywordInput() !== inputField) return { success: false }
    if (inputField.value !== '') return { success: false, inputOccupied: true }
    const tInputFound = performance.now()

    // キーワードを一括入力
    inputField.focus()
    if (findEditableKeywordInput() !== inputField || inputField.value !== '') return { success: false }
    inputKeyword(inputField, keyword)

    // 追加ボタンが有効になるまで条件待ちしてから取得
    const addButton = await waitForAddButtonEnabled(inputField)
    if (!addButton) return { success: false }

    if (findEditableKeywordInput() !== inputField || inputField.value !== keyword || findAddButton(inputField) !== addButton) {
      return { success: false }
    }

    const hasNewFailure = createFailureCheck()
    addButton.click()
    const tSaveClicked = performance.now()

    const saved = await waitForSaveToSettle(inputField, keyword, hasNewFailure)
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
const waitForKeywordInput = () =>
  waitForCondition<HTMLInputElement | null>(
    findEditableKeywordInput,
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

const findEditableKeywordInput = () => {
  if (isMuteKeywordsListPage()) return undefined
  if (!isMuteKeywordPage()) return null
  const input = findKeywordInput()
  return input?.matches(':disabled, [readonly]') ? undefined : input
}

const findKeywordInput = (): HTMLInputElement | null | undefined => {
  const fields = Array.from(document.querySelectorAll<HTMLInputElement>(SELECTORS.keywordInput))
    .filter(input => input.offsetParent && input.type === 'text' &&
      !input.closest('search, [role="search"], [role="searchbox"]') && !input.form?.matches('[role="search"]'))
  return fields.length > 1 ? null : fields[0]
}

const isVisibleButton = (button: HTMLButtonElement): boolean => {
  if (typeof button.checkVisibility === 'function') {
    return button.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  }
  if (!button.offsetParent) return false
  const style = getComputedStyle(button)
  return style.visibility === 'visible' && style.opacity !== '0'
}

const isUsableButton = (button: HTMLButtonElement): boolean =>
  !!button.offsetParent && !button.matches(':disabled') &&
  !button.closest('[aria-disabled="true"], [inert]') && getComputedStyle(button).visibility === 'visible'

const hasSaveLabel = (button: HTMLButtonElement): boolean => {
  const label = (button.innerText ?? button.textContent).trim() || button.getAttribute('aria-label')?.trim()
  return label === '保存' || label === 'Save'
}

const singleSaveButton = (buttons: HTMLButtonElement[]): HTMLButtonElement | null | undefined => {
  if (buttons.length > 1) return null
  const button = buttons[0]
  return button && isUsableButton(button) ? button : undefined
}

const findAddButton = (input: HTMLInputElement): HTMLButtonElement | null | undefined => {
  const form = input.form
  const identified = Array.from(document.querySelectorAll<HTMLButtonElement>(SELECTORS.addButton))
  const sameForm = identified.filter(button => button.form === form)
  if (sameForm.length) return singleSaveButton(sameForm.filter(isVisibleButton))

  const controls = form?.elements ?? input.closest(SELECTORS.container)?.querySelectorAll('button')
  const buttons = Array.from(controls ?? []).filter((button): button is HTMLButtonElement =>
    button instanceof HTMLButtonElement && button.form === form,
  )
  const labeled = buttons.filter(hasSaveLabel)
  if (labeled.length) return singleSaveButton(labeled.filter(isUsableButton))
  if (!form) return undefined

  const outside = identified.filter(button => !button.form)
  if (outside.length) return singleSaveButton(outside.filter(isVisibleButton))
  return singleSaveButton(buttons.filter(button => button.getAttribute('type') === 'submit'))
}

// キーワードを入力（ネイティブsetterで一括設定し、input/changeイベントを1回ずつ発火する）
const inputKeyword = (input: HTMLInputElement, keyword: string): void => {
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
    () => isMuteKeywordPage() ? findAddButton(input) : null,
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

const waitForSaveToSettle = async (
  input: HTMLInputElement,
  keyword: string,
  hasNewFailure: () => boolean,
) => {
  const options = {
    pollIntervalMs: 50,
    observeTarget: document,
    observeOptions: {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-invalid', 'aria-label', 'role', 'data-testid'],
    },
  }
  const currentInput = () => input.isConnected ? input : findKeywordInput()
  const failed = () => hasNewFailure() || currentInput()?.getAttribute('aria-invalid') === 'true'
  const returned = await waitForCondition<boolean | null>(() => {
    if (failed()) return false
    if (isMuteKeywordsListPage()) return true
    const current = currentInput()
    if (!isMuteKeywordPage() || !current) return null
    if (current !== input && current.value !== keyword) return null
    return undefined
  }, { ...options, timeoutMs: SAVE_SETTLE_FALLBACK_TIMEOUT_MS })
  if (!returned) return returned

  const failure = await waitForCondition(() => failed() || undefined, { ...options, timeoutMs: ERROR_GRACE_MS })
  if (failure) return false
  return isMuteKeywordsListPage() ? true : null
}
