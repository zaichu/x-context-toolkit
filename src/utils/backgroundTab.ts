// Xの設定画面を、利用中のウィンドウの非アクティブな一時タブで処理する。
// Chromeにはタブを完全に隠すAPIがないため、フォーカスを奪わず、処理後すぐ閉じる。
export const openBackgroundTab = async (url: string): Promise<number> => {
  const tab = await chrome.tabs.create({ url, active: false })
  if (tab.id === undefined) {
    throw new Error('一時タブの作成に失敗しました')
  }
  return tab.id
}

// タブ作成直後はコンテンツスクリプトがまだ読み込まれておらず、
// sendMessageは「受信先未準備」エラーになりうる。そのエラーだけを短い間隔で再試行し、
// 受信可能になった時点ですぐに処理を始める（読み込み完了を待ってから送るより速い）。
const RECEIVING_END_MISSING_MESSAGE = 'Could not establish connection. Receiving end does not exist.'

export const isReceivingEndMissingError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error)
  return message === RECEIVING_END_MISSING_MESSAGE
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export const sendMessageUntilReady = async <T>(
  tabId: number,
  message: unknown,
  options: { intervalMs?: number; timeoutMs?: number; onAttempt?: () => void } = {},
): Promise<T> => {
  const { intervalMs = 50, timeoutMs = 15_000, onAttempt } = options
  const startedAt = Date.now()

  for (; ;) {
    try {
      onAttempt?.()
      return await chrome.tabs.sendMessage(tabId, message) as T
    } catch (error) {
      if (!isReceivingEndMissingError(error) || Date.now() - startedAt >= timeoutMs) {
        throw error
      }
      await sleep(intervalMs)
    }
  }
}

export const closeBackgroundTab = async (tabId: number, targetUrls: string[]): Promise<void> => {
  try {
    const tab = await chrome.tabs.get(tabId)
    if (tab.active !== false || tab.pendingUrl || tab.status !== 'complete') return
    if (!tab.url || !targetUrls.includes(tab.url)) return
    await chrome.tabs.remove(tabId)
  } catch {
    console.error('一時タブを確認または閉じることができませんでした')
  }
}

// 完全一致URLのタブを優先度順（配列の先頭ほど優先）に探す。
// 呼び出し側は候補URLごとにkindを指定し、最初に見つかった候補のkind・tabIdを受け取る。
export const findExistingTab = async <T extends string>(
  candidates: Array<{ kind: T; url: string }>,
): Promise<{ tabId: number; kind: T } | null> => {
  const results = await Promise.all(
    candidates.map(async ({ kind, url }) => ({ kind, tabs: await chrome.tabs.query({ url }) })),
  )

  for (const { kind, tabs } of results) {
    const match = tabs.find((tab) => tab.id !== undefined)
    if (match?.id !== undefined) {
      return { tabId: match.id, kind }
    }
  }

  return null
}
