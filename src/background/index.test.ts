// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const addMuteKeywordToXMock = vi.fn()

vi.mock('../utils/muteTabs', () => ({
  addMuteKeywordToX: (keyword: string) => addMuteKeywordToXMock(keyword),
}))

// マイクロタスクキューが尽きるまで待つ
const flushMicrotasks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

type Listener = (request: unknown, sender: unknown, sendResponse: (response: unknown) => void) => unknown

const setupChrome = () => {
  const contextMenuListeners: Array<(info: { menuItemId: string; selectionText?: string }) => unknown> = []
  const messageListeners: Listener[] = []
  const installedListeners: Array<() => unknown> = []
  const notificationsCreate = vi.fn().mockResolvedValue(undefined)

  vi.stubGlobal('chrome', {
    runtime: {
      onInstalled: { addListener: (fn: () => unknown) => installedListeners.push(fn) },
      onMessage: { addListener: (fn: Listener) => messageListeners.push(fn) },
    },
    contextMenus: {
      removeAll: vi.fn().mockResolvedValue(undefined),
      create: vi.fn(),
      onClicked: { addListener: (fn: (info: { menuItemId: string; selectionText?: string }) => unknown) => contextMenuListeners.push(fn) },
    },
    notifications: {
      create: notificationsCreate,
    },
  })

  return { contextMenuListeners, messageListeners, installedListeners, notificationsCreate }
}

describe('background/index', () => {
  beforeEach(() => {
    vi.resetModules()
    addMuteKeywordToXMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('enqueueMuteKeywordメッセージを受けると検証・キュー投入のみでaccepted:trueを即応答する（保存完了を待たない）', async () => {
    const { messageListeners } = setupChrome()
    addMuteKeywordToXMock.mockReturnValue(new Promise(() => {})) // 完了しない = 待つと詰まる
    await import('./index')

    const sendResponse = vi.fn()
    const [listener] = messageListeners
    listener({ action: 'enqueueMuteKeyword', keyword: 'テスト' }, {}, sendResponse)

    expect(sendResponse).toHaveBeenCalledWith({ accepted: true })
  })

  it('受け取ったキーワードをコンソールに出さない', async () => {
    const { messageListeners } = setupChrome()
    addMuteKeywordToXMock.mockReturnValue(new Promise(() => {}))
    await import('./index')
    const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const [listener] = messageListeners
    listener({ action: 'enqueueMuteKeyword', keyword: 'ひみつのキーワード' }, {}, vi.fn())

    expect(JSON.stringify(consoleLogSpy.mock.calls)).not.toContain('ひみつのキーワード')
    consoleLogSpy.mockRestore()
  })

  it('sendResponse呼び出し時点で既にaddMuteKeywordToXが呼ばれている（応答直後にService Workerが停止しても処理開始済みを保証する）', async () => {
    const { messageListeners } = setupChrome()
    addMuteKeywordToXMock.mockReturnValue(new Promise(() => {}))
    await import('./index')

    const [listener] = messageListeners
    let calledBeforeResponse = false
    const sendResponse = vi.fn(() => {
      calledBeforeResponse = addMuteKeywordToXMock.mock.calls.length > 0
    })
    listener({ action: 'enqueueMuteKeyword', keyword: 'テスト' }, {}, sendResponse)

    expect(calledBeforeResponse).toBe(true)
  })

  it('同じキーワードのenqueueMuteKeywordが重複してもdeduplicated:trueを返す', async () => {
    const { messageListeners } = setupChrome()
    addMuteKeywordToXMock.mockReturnValue(new Promise(() => {}))
    await import('./index')

    const [listener] = messageListeners
    const sendResponse1 = vi.fn()
    const sendResponse2 = vi.fn()
    listener({ action: 'enqueueMuteKeyword', keyword: '重複' }, {}, sendResponse1)
    listener({ action: 'enqueueMuteKeyword', keyword: '重複' }, {}, sendResponse2)

    expect(sendResponse1).toHaveBeenCalledWith({ accepted: true })
    expect(sendResponse2).toHaveBeenCalledWith({ accepted: true, deduplicated: true })
  })

  it('enqueueMuteKeywordの入力検証エラーはaccepted:falseとerrorを返す', async () => {
    const { messageListeners } = setupChrome()
    await import('./index')

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'enqueueMuteKeyword', keyword: '   ' }, {}, sendResponse)

    expect(sendResponse).toHaveBeenCalledWith({ accepted: false, error: '有効なキーワードを選択してください' })
    expect(addMuteKeywordToXMock).not.toHaveBeenCalled()
  })

  it('キュー投入後の保存成功時は通知を出さない（静かに完了）', async () => {
    const { messageListeners, notificationsCreate } = setupChrome()
    addMuteKeywordToXMock.mockResolvedValue({ success: true })
    await import('./index')

    const [listener] = messageListeners
    listener({ action: 'enqueueMuteKeyword', keyword: 'テスト' }, {}, vi.fn())
    await flushMicrotasks()

    expect(notificationsCreate).not.toHaveBeenCalled()
  })

  it.each([18, 59])('%i文字の入力で保存に失敗しても通知に入力を含めない', async (length) => {
    const { messageListeners, notificationsCreate } = setupChrome()
    addMuteKeywordToXMock.mockResolvedValue({ success: false })
    await import('./index')

    const [listener] = messageListeners
    listener({ action: 'enqueueMuteKeyword', keyword: '◇'.repeat(length) }, {}, vi.fn())
    await flushMicrotasks()

    expect(notificationsCreate).toHaveBeenCalledTimes(1)
    const call = notificationsCreate.mock.calls[0][0] as { message: string }
    expect(JSON.stringify(call)).not.toContain('◇')
    expect(call.message).toContain('失敗')
    expect(call.message).toContain('一覧')
  })

  it('右クリックはenqueueと同じ関数を使い、受付成功時は通知を出さない', async () => {
    const { contextMenuListeners, notificationsCreate } = setupChrome()
    addMuteKeywordToXMock.mockReturnValue(new Promise(() => {}))
    await import('./index')

    const [onClicked] = contextMenuListeners
    await onClicked({ menuItemId: 'add-mute-keyword', selectionText: 'テスト' })

    expect(notificationsCreate).not.toHaveBeenCalled()
    expect(addMuteKeywordToXMock).toHaveBeenCalledWith('テスト')
  })

  it('右クリックで無効なキーワード（空文字）の場合は従来どおり通知する', async () => {
    const { contextMenuListeners, notificationsCreate } = setupChrome()
    await import('./index')

    const [onClicked] = contextMenuListeners
    await onClicked({ menuItemId: 'add-mute-keyword', selectionText: '   ' })

    expect(notificationsCreate).toHaveBeenCalledTimes(1)
    const call = notificationsCreate.mock.calls[0][0] as { message: string }
    expect(call.message).toBe('有効なキーワードを選択してください')
    expect(addMuteKeywordToXMock).not.toHaveBeenCalled()
  })

  it('右クリックで保存を確認できない場合は失敗と区別して通知する', async () => {
    const { contextMenuListeners, notificationsCreate } = setupChrome()
    addMuteKeywordToXMock.mockResolvedValue({ success: false, unconfirmed: true })
    await import('./index')

    await contextMenuListeners[0]({ menuItemId: 'add-mute-keyword', selectionText: 'テスト' })
    await flushMicrotasks()

    expect(notificationsCreate).toHaveBeenCalledOnce()
    const { message } = notificationsCreate.mock.calls[0][0]
    expect(message).not.toContain('テスト')
    expect(message).toContain('一覧')
    expect(message).toContain('保存を確認')
  })

  it('右クリックで保存に失敗した場合は失敗通知を出す', async () => {
    const { contextMenuListeners, notificationsCreate } = setupChrome()
    addMuteKeywordToXMock.mockResolvedValue({ success: false })
    await import('./index')

    const [onClicked] = contextMenuListeners
    await onClicked({ menuItemId: 'add-mute-keyword', selectionText: 'テスト' })
    await flushMicrotasks()

    expect(notificationsCreate).toHaveBeenCalledTimes(1)
    const call = notificationsCreate.mock.calls[0][0] as { message: string }
    expect(call.message).not.toContain('テスト')
    expect(call.message).toContain('失敗')
  })

  it('インストール時に右クリックメニューを作り直す', async () => {
    const { installedListeners } = setupChrome()
    await import('./index')

    const [onInstalled] = installedListeners
    await onInstalled()

    const { contextMenus } = chrome as unknown as {
      contextMenus: { removeAll: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> }
    }
    expect(contextMenus.removeAll).toHaveBeenCalled()
    expect(contextMenus.create).toHaveBeenCalledWith({
      id: 'add-mute-keyword',
      title: 'X ﾐｭｰﾄｷｰﾜｰﾄﾞに追加: "%s"',
      contexts: ['selection'],
      documentUrlPatterns: ['https://twitter.com/*', 'https://x.com/*'],
    })
  })

  it('notifyFailureメッセージで通知を出しsuccess:trueを返す', async () => {
    const { messageListeners, notificationsCreate } = setupChrome()
    await import('./index')

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'notifyFailure', message: 'テスト通知' }, {}, sendResponse)
    await flushMicrotasks()

    expect(notificationsCreate).toHaveBeenCalledWith({
      type: 'basic',
      iconUrl: 'icons/icon48.png',
      title: 'エラー',
      message: 'テスト通知',
    })
    expect(sendResponse).toHaveBeenCalledWith({ success: true })
  })

  it('通知の表示に失敗しても例外にせず処理を続ける', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { messageListeners, notificationsCreate } = setupChrome()
    notificationsCreate.mockRejectedValue(new Error('通知に失敗'))
    await import('./index')

    const [listener] = messageListeners
    const sendResponse = vi.fn()
    listener({ action: 'notifyFailure', message: 'テスト通知' }, {}, sendResponse)
    await flushMicrotasks()

    expect(sendResponse).toHaveBeenCalledWith({ success: true })

    consoleErrorSpy.mockRestore()
  })

  it('右クリックで選択テキストが無い場合は何もしない', async () => {
    const { contextMenuListeners, notificationsCreate } = setupChrome()
    await import('./index')

    const [onClicked] = contextMenuListeners
    await onClicked({ menuItemId: 'add-mute-keyword' })

    expect(notificationsCreate).not.toHaveBeenCalled()
    expect(addMuteKeywordToXMock).not.toHaveBeenCalled()
  })

  it('右クリックで対象外メニューIDの場合は何もしない', async () => {
    const { contextMenuListeners, notificationsCreate } = setupChrome()
    await import('./index')

    const [onClicked] = contextMenuListeners
    await onClicked({ menuItemId: 'other-menu', selectionText: 'テスト' })

    expect(notificationsCreate).not.toHaveBeenCalled()
    expect(addMuteKeywordToXMock).not.toHaveBeenCalled()
  })
})
