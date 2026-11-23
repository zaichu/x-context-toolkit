export const ADD_MUTE_KEYWORDS_URL = 'https://x.com/settings/add_muted_keyword'
// ミュートキーワード一覧ページのURL（ここから追加リンクをクリックしてもフォームに到達できる）
export const MUTED_KEYWORDS_URL = 'https://x.com/settings/muted_keywords'

export interface SaveTimings {
  inputFoundMs: number
  saveClickedMs: number
  settledMs: number
}

export interface FillMuteKeywordResponse {
  success: boolean
  // 保存を要求したが完了の兆候を確認できなかった場合のみtrue。
  // 保存自体は成功している可能性があるため、フォーム処理の失敗とは区別する
  unconfirmed?: boolean
  timings?: SaveTimings
}
