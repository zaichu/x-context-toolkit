import {
  isReceivingEndMissingError,
  openBackgroundTab,
  sendMessageUntilReady,
  closeBackgroundTab,
  findExistingTab,
} from './backgroundTab'
import {
  ADD_MUTE_KEYWORDS_URL,
  CONNECT_INTERVAL_MS,
  CONNECT_TIMEOUT_MS,
  MUTED_KEYWORDS_URL,
  RESPONSE_TIMEOUT_MS,
} from './xMuteKeywords'
import type { FillMuteKeywordResponse, SaveTimings } from './xMuteKeywords'

type ExistingTabKind = 'add_muted_keyword' | 'muted_keywords'

interface TimingMarks {
  tabCreated?: number
  contentReady?: number
  responded?: number
}

// コンテンツスクリプトへキーワード入力を要求し、応答を待つ共通処理。
// 接続確立（受信先未準備エラーの再試行）と応答待ちで別々のタイムアウトを設ける。
const requestFillMuteKeyword = async (
  tabId: number,
  action: 'fillMuteKeyword' | 'prepareAndFillMuteKeyword',
  keyword: string,
  marks: TimingMarks,
): Promise<FillMuteKeywordResponse | null> => {
  const request = sendMessageUntilReady<FillMuteKeywordResponse | null | undefined>(
    tabId,
    { action, keyword },
    {
      intervalMs: CONNECT_INTERVAL_MS,
      timeoutMs: CONNECT_TIMEOUT_MS,
      onAttempt: () => { marks.contentReady = performance.now() },
    },
  )
  try {
    const result = await withTimeout(request, RESPONSE_TIMEOUT_MS, 'X設定画面からの応答がタイムアウトしました')
    marks.responded = performance.now()
    if (result) return result
  } catch (error) {
    // 応答の切断やタイムアウトでは、すでに保存された可能性がある。
    if (isReceivingEndMissingError(error)) return null
    console.error('X設定画面からの応答エラー:', error)
  }
  return { success: false, unconfirmed: true }
}

// 二重登録を避けるため、既存タブで保存に進んでいないと分かる場合だけ一時タブに切り替える。
const tryReuseExistingTab = async (keyword: string, marks: TimingMarks): Promise<FillMuteKeywordResponse | null> => {
  let existing: { tabId: number; kind: ExistingTabKind } | null
  try {
    existing = await findExistingTab<ExistingTabKind>([
      { kind: 'add_muted_keyword', url: ADD_MUTE_KEYWORDS_URL },
      { kind: 'muted_keywords', url: MUTED_KEYWORDS_URL },
    ])
  } catch {
    return null
  }
  if (!existing) return null

  marks.tabCreated = performance.now()
  const action = existing.kind === 'add_muted_keyword' ? 'fillMuteKeyword' : 'prepareAndFillMuteKeyword'
  const response = await requestFillMuteKeyword(existing.tabId, action, keyword, marks)
  if (response?.success === false && response.inputOccupied) return null
  return response
}

// ミュートキーワードを追加する関数
// 同時実行の直列化は呼び出し元（Service WorkerのmuteQueue）が担う前提で、ここでは持たない。
export const addMuteKeywordToX = async (keyword: string): Promise<FillMuteKeywordResponse> => {
  let tabId: number | null = null
  const t0 = performance.now()
  const marks: TimingMarks = {}
  let contentTimings: SaveTimings | undefined
  let reusedTab = false

  try {
    const trimmedKeyword = keyword.trim()
    if (!trimmedKeyword) throw new Error('キーワードが空です')

    let response = await tryReuseExistingTab(trimmedKeyword, marks)
    reusedTab = response !== null
    if (response === null) {
      // フォーカスを奪わない非アクティブな一時タブでX公式設定画面を開く
      tabId = await openBackgroundTab(ADD_MUTE_KEYWORDS_URL)
      marks.tabCreated = performance.now()
      response = await requestFillMuteKeyword(tabId, 'fillMuteKeyword', trimmedKeyword, marks)
    }
    contentTimings = response?.timings

    if (response?.success) {
      console.log(`ミュートキーワード「${keyword}」を追加しました`)
    }
    return response ?? { success: false }
  } catch (error) {
    console.error('ミュートキーワード追加エラー:', error)
    return { success: false }
  } finally {
    logSaveTimings(t0, marks, contentTimings, reusedTab)
    if (tabId !== null) await closeBackgroundTab(tabId)
  }
}

// 実機でのボトルネック調査用に、各区間の所要時間だけを1行で出す（キーワード本文は含めない）
const logSaveTimings = (
  t0: number,
  marks: TimingMarks,
  contentTimings: SaveTimings | undefined,
  reusedTab: boolean,
): void => {
  // タブ作成前・既存タブ再利用開始前に失敗した場合（空キーワード等）は計測対象外
  if (marks.tabCreated === undefined) return

  const now = performance.now()
  const round = (ms: number) => Math.round(ms)

  const tabCreatedMs = marks.tabCreated - t0
  const contentReadyMs = (marks.contentReady ?? marks.tabCreated) - marks.tabCreated
  const inputFoundMs = contentTimings?.inputFoundMs ?? 0
  const saveClickedMs = contentTimings?.saveClickedMs ?? 0
  const settledMs = contentTimings?.settledMs ?? 0
  const totalMs = (marks.responded ?? now) - t0

  console.info(
    `[muteKeyword] timings(ms) tabCreated=${round(tabCreatedMs)} contentReady=${round(contentReadyMs)} ` +
    `inputFound=${round(inputFoundMs)} saveClicked=${round(saveClickedMs)} settled=${round(settledMs)} total=${round(totalMs)} ` +
    `reusedTab=${reusedTab}`,
  )
}

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> =>
  new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(message)), timeoutMs)
    promise.then(
      (value) => { clearTimeout(timeout); resolve(value) },
      (error) => { clearTimeout(timeout); reject(error) },
    )
  })
