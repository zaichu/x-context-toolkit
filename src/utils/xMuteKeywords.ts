export const ADD_MUTE_KEYWORDS_URL = 'https://x.com/settings/add_muted_keyword'
// ミュートキーワード一覧ページのURL（ここから追加リンクをクリックしてもフォームに到達できる）
export const MUTED_KEYWORDS_URL = 'https://x.com/settings/muted_keywords'

export const ADD_KEYWORD_LINK_TIMEOUT_MS = 5_000
export const KEYWORD_INPUT_TIMEOUT_MS = 15_000
export const ADD_BUTTON_TIMEOUT_MS = 5_000
export const SAVE_SETTLE_FALLBACK_TIMEOUT_MS = 5_000

export const CONNECT_INTERVAL_MS = 50
export const CONNECT_TIMEOUT_MS = 5_000
export const RESPONSE_TIMEOUT_MS =
  ADD_KEYWORD_LINK_TIMEOUT_MS +
  KEYWORD_INPUT_TIMEOUT_MS +
  ADD_BUTTON_TIMEOUT_MS +
  SAVE_SETTLE_FALLBACK_TIMEOUT_MS +
  9_500

export interface SaveTimings {
  inputFoundMs: number
  saveClickedMs: number
  settledMs: number
}

export type FillMuteKeywordResponse =
  | { success: true; timings?: SaveTimings; unconfirmed?: never }
  | { success: false; unconfirmed?: true; timings?: SaveTimings; inputOccupied?: never; addLinkMissing?: never }
  | { success: false; inputOccupied: true; addLinkMissing?: never; unconfirmed?: never; timings?: never }
  | { success: false; addLinkMissing: true; inputOccupied?: never; unconfirmed?: never; timings?: never }
