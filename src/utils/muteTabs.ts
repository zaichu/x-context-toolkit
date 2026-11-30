import {
  openBackgroundTab,
  sendMessageUntilReady,
  closeBackgroundTab,
  findExistingTab,
} from './backgroundTab'
import { ADD_MUTE_KEYWORDS_URL, MUTED_KEYWORDS_URL } from './xMuteKeywords'
import type { FillMuteKeywordResponse, SaveTimings } from './xMuteKeywords'

// コンテンツスクリプトへの接続を再試行する間隔・上限（タブ読み込み完了を待たず、早期登録済みのリスナーに届き次第すぐ送る）
const CONNECT_INTERVAL_MS = 50
const CONNECT_TIMEOUT_MS = 5_000
// 接続後、応答（入力完了）を待つ上限。コンテンツ側の最大処理時間
// （一覧経由で追加リンク5s＋入力待ち15s＋ボタン待ち5s＋settled猶予0.5s＝約25.5s）を
// 上回ること。下回ると保存の途中で一時タブを閉じて中断させるため、余裕を持たせた値にする
const RESPONSE_TIMEOUT_MS = 35_000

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
): Promise<FillMuteKeywordResponse> => {
  const result = await withTimeout(
    sendMessageUntilReady<FillMuteKeywordResponse>(
      tabId,
      { action, keyword },
      {
        intervalMs: CONNECT_INTERVAL_MS,
        timeoutMs: CONNECT_TIMEOUT_MS,
        // 成功した（=受信先未準備エラーにならなかった）試行の直前時刻を、
        // コンテンツスクリプトが応答可能になった目安として記録する
        onAttempt: () => { marks.contentReady = performance.now() },
      },
    ),
    RESPONSE_TIMEOUT_MS,
    'X設定画面からの応答がタイムアウトしました',
  )
  marks.responded = performance.now()
  return result
}

// 送信済みメッセージへの応答が期限までに返らなかったことを示す。
// コンテンツスクリプト側で処理が継続している可能性があり、未送達を示す送信エラーと区別する
class ResponseTimeoutError extends Error {}

type ReuseResult =
  | { handled: true; response: FillMuteKeywordResponse | undefined }
  | { handled: false }

// 既存のX設定タブ（add_muted_keyword優先、次点でmuted_keywords）を再利用できるか試みる。
// 既存タブが見つからない、またはメッセージが未送達と確定できる場合のみhandled:falseを返し、
// 呼び出し元が新規一時タブ方式へフォールバックする。
// 送信後に応答がない（応答待ち超過）場合は、コンテンツスクリプト側で処理が継続している
// 可能性があり新規タブへの再送が二重登録になりうるため、フォールバックせず
// 応答なし（response:undefined）の未確認として扱う。
// フォーム処理の結果が返った場合（失敗・保存未確認を含む）も、二重登録を避けるため
// 新規タブへの再試行をしないことを呼び出し元へ伝えるためhandled:trueを返す。
const tryReuseExistingTab = async (keyword: string, marks: TimingMarks): Promise<ReuseResult> => {
  let existing: { tabId: number; kind: ExistingTabKind } | null
  try {
    existing = await findExistingTab<ExistingTabKind>([
      { kind: 'add_muted_keyword', url: ADD_MUTE_KEYWORDS_URL },
      { kind: 'muted_keywords', url: MUTED_KEYWORDS_URL },
    ])
  } catch {
    return { handled: false }
  }
  if (!existing) return { handled: false }

  marks.tabCreated = performance.now()
  const action = existing.kind === 'add_muted_keyword' ? 'fillMuteKeyword' : 'prepareAndFillMuteKeyword'

  try {
    const response = await requestFillMuteKeyword(existing.tabId, action, keyword, marks)
    return { handled: true, response }
  } catch (error) {
    // 応答待ち超過はメッセージが届いた可能性があり、フォーム処理が継続しているかもしれない。
    // 二重登録を避けるため新規タブへの再送はせず、応答なしの未確認として扱う
    if (error instanceof ResponseTimeoutError) return { handled: true, response: undefined }
    // 未送達（受信不能・送信エラー）と確定できる場合のみ、新規タブ方式へフォールバックする
    return { handled: false }
  }
}

// ミュートキーワードを追加する関数
// 同時実行の直列化は呼び出し元（Service WorkerのmuteQueue）が担う前提で、ここでは持たない。
export const addMuteKeywordToX = async (keyword: string): Promise<boolean> => {
  let tabId: number | null = null
  const t0 = performance.now()
  const marks: TimingMarks = {}
  let contentTimings: SaveTimings | undefined
  let reusedTab = false

  try {
    const trimmedKeyword = keyword.trim()
    if (!trimmedKeyword) throw new Error('キーワードが空です')

    // 既存のX設定タブがあれば再利用する（cold loadの回避）。
    // 既存タブが見つからない/メッセージが届かない場合のみ新規一時タブ方式にフォールバックする。
    const reuseResult = await tryReuseExistingTab(trimmedKeyword, marks)
    let response: FillMuteKeywordResponse | undefined
    if (reuseResult.handled) {
      reusedTab = true
      response = reuseResult.response
    } else {
      // フォーカスを奪わない非アクティブな一時タブでX公式設定画面を開く
      tabId = await openBackgroundTab(ADD_MUTE_KEYWORDS_URL)
      marks.tabCreated = performance.now()
      response = await requestFillMuteKeyword(tabId, 'fillMuteKeyword', trimmedKeyword, marks)
    }
    contentTimings = response?.timings

    if (response?.success) {
      console.log(`ミュートキーワード「${keyword}」を追加しました`)
      return true
    }
    // 既存タブ側で失敗・未確認となった場合も二重登録を避けるため、ここでは新規タブへ再試行しない
    throw new Error(fillFailureMessage(response))

  } catch (error) {
    console.error('ミュートキーワード追加エラー:', error)
    return false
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

// 送信後の応答・フォーム処理・保存兆候のどこで確認を失ったかを文言で区別する
const fillFailureMessage = (response: FillMuteKeywordResponse | undefined): string => {
  if (response === undefined) return '応答を確認できませんでした'
  if (response.unconfirmed) return '保存を確認できませんでした'
  return 'キーワードの入力に失敗しました'
}

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> =>
  new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new ResponseTimeoutError(message)), timeoutMs)
    promise.then(
      (value) => { clearTimeout(timeout); resolve(value) },
      (error) => { clearTimeout(timeout); reject(error) },
    )
  })
