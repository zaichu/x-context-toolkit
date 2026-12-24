import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../utils/muteForm', () => ({
  isMuteKeywordPage: vi.fn(),
  isMuteKeywordsListPage: vi.fn(),
  fillMuteKeywordForm: vi.fn(),
  prepareAndFillMuteKeywordForm: vi.fn(),
}))

vi.mock('./blockButton', () => ({
  observeTweetArticles: vi.fn(),
}))

type Listener = (request: { action?: string; keyword?: string }, sender: unknown, sendResponse: (response: unknown) => void) => unknown

const loadIndex = async (settingsPage = false) => {
  vi.resetModules()
  const messageListeners: Listener[] = []
  vi.stubGlobal('chrome', {
    runtime: {
      onMessage: { addListener: (fn: Listener) => messageListeners.push(fn) },
    },
  })
  const muteForm = await import('../utils/muteForm')
  vi.mocked(muteForm.isMuteKeywordPage).mockReturnValue(settingsPage)
  const blockButton = await import('./blockButton')
  await import('./index')
  if (document.readyState === 'loading') {
    document.dispatchEvent(new Event('DOMContentLoaded'))
  }
  return { messageListeners, muteForm, blockButton }
}

describe('content/index message handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('設定ページではブロックボタン用の監視を開始しない', async () => {
    const { blockButton } = await loadIndex(true)

    expect(blockButton.observeTweetArticles).not.toHaveBeenCalled()
  })

  it('タイムラインではブロックボタン用の監視を開始する', async () => {
    const { blockButton } = await loadIndex(false)

    expect(blockButton.observeTweetArticles).toHaveBeenCalled()
  })

  it('fillMuteKeywordの対象ページで成功時はtimings付きで応答する', async () => {
    const { messageListeners, muteForm } = await loadIndex(true)
    vi.mocked(muteForm.fillMuteKeywordForm).mockResolvedValue({
      success: true,
      timings: { inputFoundMs: 1, saveClickedMs: 2, settledMs: 3 },
    })

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'fillMuteKeyword', keyword: 'テスト' }, {}, sendResponse)

    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({
        success: true,
        timings: { inputFoundMs: 1, saveClickedMs: 2, settledMs: 3 },
      })
    })
  })

  it('受け取ったキーワードをコンソールに出さない', async () => {
    const { messageListeners, muteForm } = await loadIndex(true)
    vi.mocked(muteForm.fillMuteKeywordForm).mockResolvedValue({ success: true })
    const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'fillMuteKeyword', keyword: 'ひみつのキーワード' }, {}, sendResponse)
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalled())

    expect(JSON.stringify(consoleLogSpy.mock.calls)).not.toContain('ひみつのキーワード')
    consoleLogSpy.mockRestore()
  })

  it('対象外ページからのfillMuteKeywordはフォーム処理せずsuccess:falseで応答する', async () => {
    const { messageListeners, muteForm } = await loadIndex(false)

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'fillMuteKeyword', keyword: 'テスト' }, {}, sendResponse)

    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({ success: false })
    })
    expect(muteForm.fillMuteKeywordForm).not.toHaveBeenCalled()
  })

  it('keywordが無いメッセージはsuccess:falseで応答する', async () => {
    const { messageListeners, muteForm } = await loadIndex(true)

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'fillMuteKeyword' }, {}, sendResponse)

    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({ success: false })
    })
    expect(muteForm.fillMuteKeywordForm).not.toHaveBeenCalled()
  })

  it('未知のactionはsuccess:falseで応答する', async () => {
    const { messageListeners, muteForm } = await loadIndex(true)

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'unknownAction', keyword: 'テスト' }, {}, sendResponse)

    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({ success: false })
    })
    expect(muteForm.fillMuteKeywordForm).not.toHaveBeenCalled()
    expect(muteForm.prepareAndFillMuteKeywordForm).not.toHaveBeenCalled()
  })

  it('一覧ページからのprepareAndFillMuteKeywordは追加リンク経由で処理する', async () => {
    const { messageListeners, muteForm } = await loadIndex(true)
    vi.mocked(muteForm.isMuteKeywordsListPage).mockReturnValue(true)
    vi.mocked(muteForm.prepareAndFillMuteKeywordForm).mockResolvedValue({ success: true })

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'prepareAndFillMuteKeyword', keyword: 'テスト' }, {}, sendResponse)

    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({ success: true, timings: undefined })
    })
    expect(muteForm.prepareAndFillMuteKeywordForm).toHaveBeenCalledWith('テスト')
  })

  it('入力済みで操作を中止したことを送信元に返す', async () => {
    const { messageListeners, muteForm } = await loadIndex(true)
    vi.mocked(muteForm.fillMuteKeywordForm).mockResolvedValue({ success: false, inputOccupied: true })
    const sendResponse = vi.fn()
    messageListeners[0]({ action: 'fillMuteKeyword', keyword: 'テスト' }, {}, sendResponse)

    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({ success: false, inputOccupied: true })
    })
  })

  it('フォーム処理が未確認の場合はunconfirmed付きで応答する', async () => {
    const { messageListeners, muteForm } = await loadIndex(true)
    vi.mocked(muteForm.fillMuteKeywordForm).mockResolvedValue({ success: false, unconfirmed: true })

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'fillMuteKeyword', keyword: 'テスト' }, {}, sendResponse)

    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({ success: false, unconfirmed: true, timings: undefined })
    })
  })

  it('フォーム処理が例外を投げてもsuccess:falseで応答する', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { messageListeners, muteForm } = await loadIndex(true)
    vi.mocked(muteForm.fillMuteKeywordForm).mockRejectedValue(new Error('フォーム失敗'))

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'fillMuteKeyword', keyword: 'テスト' }, {}, sendResponse)

    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({ success: false })
    })
    consoleErrorSpy.mockRestore()
  })
})
