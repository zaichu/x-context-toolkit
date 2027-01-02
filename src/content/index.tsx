// コンテンツスクリプト - ミュートキーワード設定ページ・タイムライン用
import {
  isMuteKeywordPage,
  isMuteKeywordsListPage,
  fillMuteKeywordForm,
  prepareAndFillMuteKeywordForm,
} from '../utils/muteForm'
import type { FillMuteKeywordResponse } from '../utils/xMuteKeywords'
import { observeTweetArticles } from './blockButton'
import { screenStructure } from './screenStructure'

console.log('X Context Toolkit コンテンツスクリプトが読み込まれました')

let tweetObserver: MutationObserver | null = null
let urlObserverInstalled = false

export const startTweetObserver = (): void => {
  if (tweetObserver || typeof document === 'undefined' || !document.body) {
    return
  }
  tweetObserver = observeTweetArticles(document.body)
}

export const stopTweetObserver = (): void => {
  tweetObserver?.disconnect()
  tweetObserver = null
}

export const handleUrlChange = (): void => {
  if (isMuteKeywordPage()) {
    stopTweetObserver()
    return
  }
  startTweetObserver()
}

// ページの初期化
const initialize = () => {
  if (isMuteKeywordPage()) {
    console.log('Xのミュートキーワード設定ページを検出しました')
  }
  handleUrlChange()
  observeUrlChange()
}

export const observeUrlChange = (): void => {
  if (urlObserverInstalled) {
    return
  }
  urlObserverInstalled = true
  let lastUrl = location.href
  const checkAndReattach = (): void => {
    if (location.href === lastUrl) {
      return
    }
    lastUrl = location.href
    handleUrlChange()
  }
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method].bind(history)
    history[method] = (...args) => {
      const result = original(...args)
      checkAndReattach()
      return result
    }
  }
  window.addEventListener('popstate', checkAndReattach)
  new MutationObserver(checkAndReattach).observe(document, { childList: true, subtree: true })
}

// キーワード入力要求のactionごとの違いは「対象ページ」と「フォームへの到達方法」だけ
const FILL_ACTIONS = {
  fillMuteKeyword: {
    isTargetPage: isMuteKeywordPage,
    fill: fillMuteKeywordForm,
  },
  prepareAndFillMuteKeyword: {
    isTargetPage: isMuteKeywordsListPage,
    // 追加リンクをクリックしてSPA遷移させてからフォームにキーワードを入力
    fill: prepareAndFillMuteKeywordForm,
  },
} as const

type FillAction = (typeof FILL_ACTIONS)[keyof typeof FILL_ACTIONS]

const respondFillKeyword = async (
  keyword: string,
  action: FillAction,
  sendResponse: (response: FillMuteKeywordResponse) => void,
): Promise<void> => {
  try {
    if (!action.isTargetPage()) {
      sendResponse({ success: false })
      return
    }

    const result = await action.fill(keyword)

    sendResponse(result)
  } catch {
    console.error('ミュートキーワード入力エラー')
    sendResponse({ success: false })
  }
}

// バックグラウンドスクリプトからのメッセージを受信
chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === 'screenStructure') {
    sendResponse(screenStructure())
    return
  }
  const action = FILL_ACTIONS[request.action as keyof typeof FILL_ACTIONS]
  if (!action || !request.keyword) {
    sendResponse({ success: false })
    return true
  }

  // 非同期レスポンスを使うため、asyncリスナー（戻り値がPromiseになり応答ポートが閉じる）ではなく
  // 同期リスナーから応答処理を呼び出して `true` を返す
  void respondFillKeyword(request.keyword, action, sendResponse)
  return true
})

// ページ読み込み完了時の初期化
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize)
} else {
  initialize()
}
