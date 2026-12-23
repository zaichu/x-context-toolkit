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
  return window.location.href.includes(ADD_MUTE_KEYWORDS_URL)
}

// 現在のページがミュートキーワード一覧ページかチェック
export const isMuteKeywordsListPage = (): boolean => {
  return window.location.href.includes(MUTED_KEYWORDS_URL)
}

// ミュートキーワード一覧ページにある追加リンク
const ADD_KEYWORD_LINK_SELECTOR = 'a[aria-label="ミュートする単語またはフレーズを追加"]'

// ミュートキーワード一覧ページから追加リンクをクリックし、SPA遷移後にフォームへ入力する
export const prepareAndFillMuteKeywordForm = async (keyword: string): Promise<FillMuteKeywordResponse> => {
  try {
    const link = await waitForAddKeywordLink()
    if (!link) {
      throw new Error('ミュートキーワード追加リンクが見つかりません')
    }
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
    const addButton = await waitForAddButtonEnabled()
    if (!addButton) {
      throw new Error('追加ボタンが見つかりません')
    }

    // ボタンをクリック
    addButton.click()
    const tSaveClicked = performance.now()

    // 通信をキャンセルせず、妥当な成功の兆候（URL遷移・フォーム消失・ボタンの再有効化や消失）を有限時間待つ
    const settled = await waitForSaveToSettle(addButton, inputField)
    const tSettled = performance.now()

    const timings = {
      inputFoundMs: tInputFound - tStart,
      saveClickedMs: tSaveClicked - tInputFound,
      settledMs: tSettled - tSaveClicked,
    }
    if (!settled) {
      // 兆候を検知できなくても保存リクエスト自体は送られている可能性がある。
      // 成功とは断定できないため、フォーム処理の失敗とは区別して「未確認」として返す
      return { success: false, unconfirmed: true, timings }
    }

    console.log(`ミュートキーワード「${keyword}」を入力しました`)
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

// 追加ボタンを検索
// 1. data-testidによる一意な特定（最優先）
// 2. keyword inputの所属form内に限定したbutton[type="submit"]（ラベル非依存）
// 3. formが無い実機ケースのみ、primaryColumn内で候補が一意な場合に限りfallback
// ページ全体のbutton走査は行わない（誤クリック防止）
const findAddButton = (): HTMLButtonElement | null => {
  const primary = document.querySelector(SELECTORS.addButton) as HTMLButtonElement | null
  if (isUsableButton(primary)) return primary

  const input = findKeywordInput()
  const form = input?.closest('form') ?? null
  if (form) {
    const submitButton = form.querySelector('button[type="submit"]') as HTMLButtonElement | null
    return isUsableButton(submitButton) ? submitButton : null
  }

  const container = document.querySelector(SELECTORS.container)
  if (!container) return null

  const candidates = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
  const usable = candidates.filter(
    (button) => isUsableButton(button) && (button.getAttribute('type') === 'submit' || hasSaveLabel(button)),
  )
  return usable.length === 1 ? usable[0] : null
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
const waitForAddButtonEnabled = async (): Promise<HTMLButtonElement | null> => {
  const button = await waitForCondition<HTMLButtonElement>(
    () => findAddButton() ?? undefined,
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

// 兆候を何も検知できなかった場合の安全待機の上限。
// Xのミュートキーワード保存はXHR/fetchによる単純な書き込みで、通常のネットワークでは
// 数百ms（目安300ms前後）で応答が返る。その2倍弱にあたる500msあれば大半のケースを
// カバーでき、かつ以前の3,000ms固定待機に比べて大幅に短い。
// この待機はあくまで保存リクエストの完了を待つための猶予であり、タブは
// waitForSaveToSettleの解決後にのみ閉じるため、猶予中にリクエストがキャンセルされることはない。

// 保存クリック後、通信をキャンセルせず、妥当な成功の兆候を有限時間待つ。
// 次のいずれかを検知でき次第、trueで即座に完了する:
//   1. URLがミュートキーワード追加ページから離れた（保存後の画面遷移）
//   2. キーワード入力欄がDOMから消えた（フォームの再描画・破棄）
//   3. 保存ボタンがdisabledを経て再度有効化された、またはDOMから消えた
// どれも観測できない場合はSAVE_SETTLE_FALLBACK_TIMEOUT_MSで打ち切りfalseを返す（永久待機にはしない）。
const waitForSaveToSettle = async (
  button: HTMLButtonElement,
  input: HTMLInputElement,
  timeoutMs = SAVE_SETTLE_FALLBACK_TIMEOUT_MS,
): Promise<boolean> => {
  const startUrl = window.location.href
  let sawSubmitting = false

  // URL変更のようにMutationObserverでは拾えない変化もあるため、バックストップpoll(50ms)を維持する
  const detected = await waitForCondition<true>(
    () => {
      const buttonInDom = button.isConnected
      const disabledNow = buttonInDom && button.disabled
      if (disabledNow) sawSubmitting = true

      const navigatedAway = window.location.href !== startUrl
      const formGone = !input.isConnected
      const buttonSettled = !buttonInDom || (sawSubmitting && !disabledNow)

      return navigatedAway || formGone || buttonSettled ? true : undefined
    },
    {
      timeoutMs,
      pollIntervalMs: 50,
      observeTarget: document,
      observeOptions: {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['disabled', 'aria-disabled'],
      },
    },
  )
  return detected === true
}
