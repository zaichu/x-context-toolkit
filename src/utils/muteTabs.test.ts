import { afterEach, describe, expect, it, vi } from 'vitest'
import { ADD_MUTE_KEYWORDS_URL, MUTED_KEYWORDS_URL } from './xMuteKeywords'
import { addMuteKeywordToX } from './muteTabs'

const TAB_ID = 200
const RECEIVING_END_MISSING = new Error('Could not establish connection. Receiving end does not exist.')

const stubChrome = (overrides: {
  sendMessage: ReturnType<typeof vi.fn>
  remove?: ReturnType<typeof vi.fn>
  query?: ReturnType<typeof vi.fn>
}) => {
  const create = vi.fn().mockResolvedValue({ id: TAB_ID })
  const remove = overrides.remove ?? vi.fn().mockResolvedValue(undefined)
  // 既定では既存タブなし（=常に新規タブ方式へフォールバック）とする
  const query = overrides.query ?? vi.fn().mockResolvedValue([])

  vi.stubGlobal('chrome', {
    tabs: { create, sendMessage: overrides.sendMessage, remove, query },
  })

  return { create, sendMessage: overrides.sendMessage, remove, query }
}

describe('addMuteKeywordToX', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('タブ作成直後にコンテンツスクリプトへ送信する（読み込み完了を待たない）', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { create } = stubChrome({ sendMessage })

    const result = await addMuteKeywordToX('テスト')

    expect(create).toHaveBeenCalledWith({ url: ADD_MUTE_KEYWORDS_URL, active: false })
    expect(sendMessage).toHaveBeenCalledWith(TAB_ID, { action: 'fillMuteKeyword', keyword: 'テスト' })
    expect(result).toBe(true)
  })

  it('成功時は一時タブを閉じる', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { remove } = stubChrome({ sendMessage })

    const result = await addMuteKeywordToX('テスト')

    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toBe(true)
  })

  it('失敗時も一時タブを閉じる', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendMessage = vi.fn().mockResolvedValue({ success: false })
    const { remove } = stubChrome({ sendMessage })

    const result = await addMuteKeywordToX('テスト')

    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toBe(false)

    consoleErrorSpy.mockRestore()
  })

  it('受信先未準備エラーは再試行し、コンテンツスクリプトの準備ができ次第すぐ処理を始める', async () => {
    const sendMessage = vi.fn()
      .mockRejectedValueOnce(RECEIVING_END_MISSING)
      .mockRejectedValueOnce(RECEIVING_END_MISSING)
      .mockResolvedValueOnce({ success: true })
    stubChrome({ sendMessage })

    vi.useFakeTimers()
    const resultPromise = addMuteKeywordToX('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(sendMessage).toHaveBeenCalledTimes(3)
    expect(result).toBe(true)
  })

  it('受信先未準備エラー以外は再試行せず即座に失敗し、一時タブを閉じる', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendMessage = vi.fn().mockRejectedValue(new Error('拡張機能のコンテキストが無効です'))
    const { remove } = stubChrome({ sendMessage })

    const result = await addMuteKeywordToX('テスト')

    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toBe(false)

    consoleErrorSpy.mockRestore()
  })

  it('コンテンツスクリプトがいつまでも準備できなくても一時タブを閉じ、falseで解決する（永久に「追加中」にならない）', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendMessage = vi.fn().mockRejectedValue(RECEIVING_END_MISSING)
    const { remove } = stubChrome({ sendMessage })

    vi.useFakeTimers()
    const resultPromise = addMuteKeywordToX('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toBe(false)

    consoleErrorSpy.mockRestore()
  })

  it('コンテンツスクリプトの応答がいつまでも返らなくても一時タブを閉じ、falseで解決する（永久に「追加中」にならない）', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    // sendMessageが永久に解決しないケース（コンテンツスクリプトが応答しない）を再現
    const sendMessage = vi.fn().mockReturnValue(new Promise(() => {}))
    const { remove } = stubChrome({ sendMessage })

    vi.useFakeTimers()
    const resultPromise = addMuteKeywordToX('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toBe(false)

    consoleErrorSpy.mockRestore()
  })

  it('X側が重く応答が遅れても（コンテンツ側の最大処理時間内なら）諦めず成功する', async () => {
    const sendMessage = vi.fn().mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ success: true }), 26_000)),
    )
    const { create, remove } = stubChrome({ sendMessage })

    vi.useFakeTimers()
    const resultPromise = addMuteKeywordToX('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(result).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith(TAB_ID)
  })

  it('新規タブ方式で応答がタイムアウトしても再送せず、送信は1回だけにする（二重登録しない）', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendMessage = vi.fn().mockReturnValue(new Promise(() => {}))
    const { create } = stubChrome({ sendMessage })

    vi.useFakeTimers()
    const resultPromise = addMuteKeywordToX('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(result).toBe(false)
    expect(create).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledTimes(1)

    consoleErrorSpy.mockRestore()
  })

  it('同時に複数回呼ばれても互いに競合せず、それぞれ正しいタブに送信・クローズする', async () => {
    let nextTabId = 300
    const create = vi.fn().mockImplementation(async () => ({ id: nextTabId++ }))
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const remove = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('chrome', { tabs: { create, sendMessage, remove } })

    const [resultA, resultB] = await Promise.all([
      addMuteKeywordToX('キーワードA'),
      addMuteKeywordToX('キーワードB'),
    ])

    expect(resultA).toBe(true)
    expect(resultB).toBe(true)
    expect(create).toHaveBeenCalledTimes(2)
    // それぞれ自分が作成したタブIDに対してのみ送信・クローズしており、取り違えがない
    expect(sendMessage).toHaveBeenCalledWith(300, { action: 'fillMuteKeyword', keyword: 'キーワードA' })
    expect(sendMessage).toHaveBeenCalledWith(301, { action: 'fillMuteKeyword', keyword: 'キーワードB' })
    expect(remove).toHaveBeenCalledWith(300)
    expect(remove).toHaveBeenCalledWith(301)
  })

  it('区間ごとの所要時間をキーワード本文を含めずに1行のconsole.infoで出力する', async () => {
    const sendMessage = vi.fn().mockResolvedValue({
      success: true,
      timings: { inputFoundMs: 1, saveClickedMs: 2, settledMs: 3 },
    })
    stubChrome({ sendMessage })
    const consoleInfoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})

    await addMuteKeywordToX('ひみつのキーワード')

    expect(consoleInfoSpy).toHaveBeenCalledTimes(1)
    const loggedLine = consoleInfoSpy.mock.calls[0][0] as string
    expect(loggedLine).toMatch(
      /tabCreated=\d+ contentReady=\d+ inputFound=\d+ saveClicked=\d+ settled=\d+ total=\d+/,
    )
    expect(loggedLine).not.toContain('ひみつのキーワード')
    expect(loggedLine).toContain('reusedTab=false')

    consoleInfoSpy.mockRestore()
  })

  it('既存のadd_muted_keywordタブがあれば新規タブを作らずそのタブへ送信し、閉じない', async () => {
    const query = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url === ADD_MUTE_KEYWORDS_URL) return [{ id: 900 }]
      return []
    })
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { create, remove } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toBe(true)
    expect(create).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledWith(900, { action: 'fillMuteKeyword', keyword: 'テスト' })
    expect(remove).not.toHaveBeenCalled()
  })

  it('既存のmuted_keywordsタブしかない場合はprepareAndFillMuteKeywordを送り、閉じない', async () => {
    const query = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url === MUTED_KEYWORDS_URL) return [{ id: 901 }]
      return []
    })
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { create, remove } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toBe(true)
    expect(create).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledWith(901, { action: 'prepareAndFillMuteKeyword', keyword: 'テスト' })
    expect(remove).not.toHaveBeenCalled()
  })

  it('add_muted_keywordとmuted_keywordsの両方が存在する場合はadd_muted_keywordを優先する', async () => {
    const query = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url === ADD_MUTE_KEYWORDS_URL) return [{ id: 900 }]
      if (url === MUTED_KEYWORDS_URL) return [{ id: 901 }]
      return []
    })
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    stubChrome({ sendMessage, query })

    await addMuteKeywordToX('テスト')

    expect(sendMessage).toHaveBeenCalledWith(900, { action: 'fillMuteKeyword', keyword: 'テスト' })
  })

  it.each([
    [ADD_MUTE_KEYWORDS_URL, 'fillMuteKeyword'],
    [MUTED_KEYWORDS_URL, 'prepareAndFillMuteKeyword'],
  ])('既存の%sで入力済みなら一時タブで保存し、一時タブだけ閉じる', async (url, action) => {
    const query = vi.fn().mockImplementation(async (filter) => filter.url === url ? [{ id: 900 }] : [])
    const sendMessage = vi.fn()
      .mockResolvedValueOnce({ success: false, inputOccupied: true })
      .mockResolvedValueOnce({ success: true })
    const { create, remove } = stubChrome({ sendMessage, query })

    await expect(addMuteKeywordToX('テスト')).resolves.toBe(true)
    expect(create).toHaveBeenCalledWith({ url: ADD_MUTE_KEYWORDS_URL, active: false })
    expect(sendMessage).toHaveBeenCalledTimes(2)
    expect(sendMessage).toHaveBeenNthCalledWith(1, 900, { action, keyword: 'テスト' })
    expect(sendMessage).toHaveBeenNthCalledWith(2, TAB_ID, { action: 'fillMuteKeyword', keyword: 'テスト' })
    expect(remove).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledWith(TAB_ID)
  })

  it('既存タブ内のフォーム処理自体が失敗した場合は二重登録を避けるため新規タブへ再試行しない', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const query = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url === ADD_MUTE_KEYWORDS_URL) return [{ id: 900 }]
      return []
    })
    const sendMessage = vi.fn().mockResolvedValue({ success: false })
    const { create, remove } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toBe(false)
    expect(create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledTimes(1)

    consoleErrorSpy.mockRestore()
  })

  it('既存タブから保存未確認が返った場合は二重登録を避けるため新規タブへ再試行しない', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const query = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url === ADD_MUTE_KEYWORDS_URL) return [{ id: 900 }]
      return []
    })
    const sendMessage = vi.fn().mockResolvedValue({
      success: false,
      unconfirmed: true,
      timings: { inputFoundMs: 1, saveClickedMs: 2, settledMs: 3 },
    })
    const { create, remove } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toBe(false)
    expect(create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledTimes(1)

    consoleErrorSpy.mockRestore()
  })

  it('既存タブへのメッセージ送信自体が失敗（受信不能）した場合は新規タブ方式へフォールバックする', async () => {
    const query = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url === ADD_MUTE_KEYWORDS_URL) return [{ id: 900 }]
      return []
    })
    const sendMessage = vi.fn().mockImplementation(async (tabId: number) => {
      if (tabId === 900) throw new Error('拡張機能のコンテキストが無効です')
      return { success: true }
    })
    const { create, remove } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toBe(true)
    expect(create).toHaveBeenCalledWith({ url: ADD_MUTE_KEYWORDS_URL, active: false })
    expect(sendMessage).toHaveBeenCalledWith(TAB_ID, { action: 'fillMuteKeyword', keyword: 'テスト' })
    expect(remove).toHaveBeenCalledWith(TAB_ID)
  })

  it('既存タブからの応答がタイムアウトした場合は新規タブへ再送せず、未確認としてfalseで解決する', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const query = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url === ADD_MUTE_KEYWORDS_URL) return [{ id: 900 }]
      return []
    })
    // コンテンツスクリプトが応答しない（sendMessageが解決しない）ケース。
    // 既存タブ内で処理が継続している可能性があるため、新規タブへの再送は二重登録になりうる
    const sendMessage = vi.fn().mockReturnValue(new Promise(() => {}))
    const { create, remove } = stubChrome({ sendMessage, query })

    vi.useFakeTimers()
    const resultPromise = addMuteKeywordToX('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(result).toBe(false)
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()

    consoleErrorSpy.mockRestore()
  })

  it('既存タブが見つからない場合は新規タブ方式で送信する（フォールバック）', async () => {
    const query = vi.fn().mockResolvedValue([])
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { create } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toBe(true)
    expect(create).toHaveBeenCalledWith({ url: ADD_MUTE_KEYWORDS_URL, active: false })
  })

  it('既存タブ再利用時はtimingsログへreusedTab=trueを出す（キーワード本文は含めない）', async () => {
    const query = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url === ADD_MUTE_KEYWORDS_URL) return [{ id: 900 }]
      return []
    })
    const sendMessage = vi.fn().mockResolvedValue({
      success: true,
      timings: { inputFoundMs: 1, saveClickedMs: 2, settledMs: 3 },
    })
    stubChrome({ sendMessage, query })
    const consoleInfoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})

    await addMuteKeywordToX('ひみつのキーワード')

    const loggedLine = consoleInfoSpy.mock.calls[0][0] as string
    expect(loggedLine).toContain('reusedTab=true')
    expect(loggedLine).not.toContain('ひみつのキーワード')

    consoleInfoSpy.mockRestore()
  })

  it('空文字はタブを作らずfalseで解決する', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { create, remove } = stubChrome({ sendMessage })

    const result = await addMuteKeywordToX('   ')

    expect(result).toBe(false)
    expect(create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(sendMessage).not.toHaveBeenCalled()

    consoleErrorSpy.mockRestore()
  })

  it('一時タブの作成に失敗（id未定義）した場合はfalseで解決し閉じない', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const create = vi.fn().mockResolvedValue({})
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const remove = vi.fn().mockResolvedValue(undefined)
    const query = vi.fn().mockResolvedValue([])
    vi.stubGlobal('chrome', { tabs: { create, sendMessage, remove, query } })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toBe(false)
    expect(sendMessage).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()

    consoleErrorSpy.mockRestore()
  })

  it('一時タブの作成自体が失敗した場合はfalseで解決する', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const create = vi.fn().mockRejectedValue(new Error('タブを作成できません'))
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const remove = vi.fn().mockResolvedValue(undefined)
    const query = vi.fn().mockResolvedValue([])
    vi.stubGlobal('chrome', { tabs: { create, sendMessage, remove, query } })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toBe(false)
    expect(sendMessage).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()

    consoleErrorSpy.mockRestore()
  })

  it('既存タブ検索が失敗した場合は新規タブ方式へフォールバックする', async () => {
    const query = vi.fn().mockRejectedValue(new Error('queryに失敗'))
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { create } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toBe(true)
    expect(create).toHaveBeenCalledWith({ url: ADD_MUTE_KEYWORDS_URL, active: false })
  })
})
