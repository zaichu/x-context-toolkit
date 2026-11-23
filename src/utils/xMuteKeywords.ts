export const ADD_MUTE_KEYWORDS_URL = 'https://x.com/settings/add_muted_keyword'
export const MUTED_KEYWORDS_URL = 'https://x.com/settings/muted_keywords'

export interface SaveTimings {
  inputFoundMs: number
  saveClickedMs: number
  settledMs: number
}

export interface FillMuteKeywordResponse {
  success: boolean
  unconfirmed?: boolean
  timings?: SaveTimings
}
