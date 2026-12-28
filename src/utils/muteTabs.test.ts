// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ADD_MUTE_KEYWORDS_URL, MUTED_KEYWORDS_URL } from './xMuteKeywords'
import { addMuteKeywordToX } from './muteTabs'

const TAB_ID = 200
const RECEIVING_END_MISSING = new Error('Could not establish connection. Receiving end does not exist.')

const stubChrome = (overrides: {
  sendMessage: ReturnType<typeof vi.fn>
  remove?: ReturnType<typeof vi.fn>
  get?: ReturnType<typeof vi.fn>
  query?: ReturnType<typeof vi.fn>
}) => {
  const create = vi.fn().mockResolvedValue({ id: TAB_ID })
  const remove = overrides.remove ?? vi.fn().mockResolvedValue(undefined)
  const get = overrides.get ?? vi.fn().mockResolvedValue({ active: false, url: ADD_MUTE_KEYWORDS_URL, status: 'complete' })
  // 既定では既存タブなし（=常に新規タブ方式へフォールバック）とする
  const query = overrides.query ?? vi.fn().mockResolvedValue([])

  vi.stubGlobal('chrome', {
    tabs: { create, sendMessage: overrides.sendMessage, remove, get, query },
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
    expect(result).toMatchObject({ success: true })
  })

  it('成功時は一時タブを閉じる', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { remove } = stubChrome({ sendMessage })

    const result = await addMuteKeywordToX('テスト')

    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toMatchObject({ success: true })
  })

  it.each([
    { active: true },
    { url: 'https://x.com/alice/status/1' },
    { url: 'https://x.com/settings/profile' },
    { url: undefined },
    { pendingUrl: 'https://x.com/home' },
    { status: 'loading' },
  ])('終了時の状態が %o なら一時タブを残す', async state => {
    const get = vi.fn().mockResolvedValue({ active: false, url: ADD_MUTE_KEYWORDS_URL, status: 'complete', ...state })
    const sendMessage = vi.fn().mockResolvedValue({ success: false })
    const { remove } = stubChrome({ get, sendMessage })
    await addMuteKeywordToX('テスト')
    expect(remove).not.toHaveBeenCalled()
  })

  it('応答エラーの内容に入力が混ざってもログに出さない', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubChrome({ sendMessage: vi.fn().mockRejectedValue(new Error('◇')) })
    await addMuteKeywordToX('◇')
    expect(log.mock.calls.flat().join(' ')).not.toContain('◇')
    log.mockRestore()
  })

  it('失敗時も一時タブを閉じる', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendMessage = vi.fn().mockResolvedValue({ success: false })
    const { remove } = stubChrome({ sendMessage })

    const result = await addMuteKeywordToX('テスト')

    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toEqual({ success: false })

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
    expect(result).toMatchObject({ success: true })
  })

  it('受信先未準備エラー以外は再試行せず未確認を返して一時タブを閉じる', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendMessage = vi.fn().mockRejectedValue(new Error('拡張機能のコンテキストが無効です'))
    const { remove } = stubChrome({ sendMessage })

    const result = await addMuteKeywordToX('テスト')

    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toMatchObject({ success: false, unconfirmed: true })

    consoleErrorSpy.mockRestore()
  })

  it('コンテンツスクリプトがいつまでも準備できなくても一時タブを閉じ、失敗を返す（永久に「追加中」にならない）', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendMessage = vi.fn().mockRejectedValue(RECEIVING_END_MISSING)
    const { remove } = stubChrome({ sendMessage })

    vi.useFakeTimers()
    const resultPromise = addMuteKeywordToX('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toEqual({ success: false })

    consoleErrorSpy.mockRestore()
  })

  it('コンテンツスクリプトの応答がいつまでも返らなくても一時タブを閉じ、未確認を返す（永久に「追加中」にならない）', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    // sendMessageが永久に解決しないケース（コンテンツスクリプトが応答しない）を再現
    const sendMessage = vi.fn().mockReturnValue(new Promise(() => {}))
    const { remove } = stubChrome({ sendMessage })

    vi.useFakeTimers()
    const resultPromise = addMuteKeywordToX('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(remove).toHaveBeenCalledWith(TAB_ID)
    expect(result).toMatchObject({ success: false, unconfirmed: true })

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

    expect(result).toMatchObject({ success: true })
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

    expect(result).toMatchObject({ success: false, unconfirmed: true })
    expect(create).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledTimes(1)

    consoleErrorSpy.mockRestore()
  })

  it('同時に複数回呼ばれても互いに競合せず、それぞれ正しいタブに送信・クローズする', async () => {
    let nextTabId = 300
    const create = vi.fn().mockImplementation(async () => ({ id: nextTabId++ }))
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const remove = vi.fn().mockResolvedValue(undefined)
    const get = vi.fn().mockResolvedValue({ active: false, url: MUTED_KEYWORDS_URL, status: 'complete' })
    vi.stubGlobal('chrome', { tabs: { create, sendMessage, remove, get } })

    const [resultA, resultB] = await Promise.all([
      addMuteKeywordToX('キーワードA'),
      addMuteKeywordToX('キーワードB'),
    ])

    expect(resultA).toMatchObject({ success: true })
    expect(resultB).toMatchObject({ success: true })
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
    const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    await addMuteKeywordToX('ひみつのキーワード')

    expect(consoleInfoSpy).toHaveBeenCalledTimes(1)
    const loggedLine = consoleInfoSpy.mock.calls[0][0] as string
    expect(loggedLine).toMatch(
      /tabCreated=\d+ contentReady=\d+ inputFound=\d+ saveClicked=\d+ settled=\d+ total=\d+/,
    )
    expect(loggedLine).not.toContain('ひみつのキーワード')
    expect(loggedLine).toContain('reusedTab=false')

    expect(JSON.stringify(consoleLogSpy.mock.calls)).not.toContain('ひみつのキーワード')
    consoleLogSpy.mockRestore()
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

    expect(result).toMatchObject({ success: true })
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

    expect(result).toMatchObject({ success: true })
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
    [ADD_MUTE_KEYWORDS_URL, 'fillMuteKeyword', { inputOccupied: true }],
    [MUTED_KEYWORDS_URL, 'prepareAndFillMuteKeyword', { inputOccupied: true }],
    [MUTED_KEYWORDS_URL, 'prepareAndFillMuteKeyword', { addLinkMissing: true }],
  ])('既存の%sで%sが%jを返したら一時タブで一度だけ保存し、一時タブだけ閉じる', async (url, action, reason) => {
    const query = vi.fn().mockImplementation(async (filter) => filter.url === url ? [{ id: 900 }] : [])
    const sendMessage = vi.fn()
      .mockResolvedValueOnce({ success: false, ...reason })
      .mockResolvedValueOnce({ success: true })
    const { create, remove } = stubChrome({ sendMessage, query })

    await expect(addMuteKeywordToX('テスト')).resolves.toMatchObject({ success: true })
    expect(create).toHaveBeenCalledOnce()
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

    expect(result).toEqual({ success: false })
    expect(create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledTimes(1)

    consoleErrorSpy.mockRestore()
  })

  it.each([ADD_MUTE_KEYWORDS_URL, MUTED_KEYWORDS_URL])('既存の%sで保存未確認なら新規タブへ再試行しない', async (url) => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const query = vi.fn().mockImplementation(async (filter) => filter.url === url ? [{ id: 900 }] : [])
    const sendMessage = vi.fn().mockResolvedValue({
      success: false,
      unconfirmed: true,
      timings: { inputFoundMs: 1, saveClickedMs: 2, settledMs: 3 },
    })
    const { create, remove } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toMatchObject({ success: false, unconfirmed: true })
    expect(create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledTimes(1)

    consoleErrorSpy.mockRestore()
  })

  it.each([
    'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received',
    '拡張機能のコンテキストが無効です',
  ])('既存タブで送達の可能性が残る場合は再送せず保存未確認にする（%s）', async (message) => {
    const query = vi.fn().mockResolvedValue([{ id: 900 }])
    const sendMessage = vi.fn().mockRejectedValueOnce(new Error(message)).mockResolvedValue({ success: true })
    const { create, remove } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(sendMessage).toHaveBeenCalledOnce()
    expect(create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })

  it.each([undefined, null])('既存タブの応答が%sなら再送せず保存未確認にする', async (response) => {
    const query = vi.fn().mockResolvedValue([{ id: 900 }])
    const sendMessage = vi.fn().mockResolvedValue(response)
    const { create } = stubChrome({ sendMessage, query })

    await expect(addMuteKeywordToX('テスト')).resolves.toMatchObject({ success: false, unconfirmed: true })
    expect(create).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledOnce()
  })

  it('既存タブの受信先が準備されないまま期限を迎えたら一時タブで送信する', async () => {
    vi.useFakeTimers()
    const query = vi.fn().mockImplementation(async ({ url }: { url: string }) => {
      if (url === ADD_MUTE_KEYWORDS_URL) return [{ id: 900 }]
      return []
    })
    const sendMessage = vi.fn().mockImplementation(async (tabId: number) => {
      if (tabId === 900) throw RECEIVING_END_MISSING
      return { success: true }
    })
    const { create, remove } = stubChrome({ sendMessage, query })

    const request = addMuteKeywordToX('テスト')
    await vi.runAllTimersAsync()
    const result = await request

    expect(result).toMatchObject({ success: true })
    expect(create).toHaveBeenCalledWith({ url: ADD_MUTE_KEYWORDS_URL, active: false })
    expect(sendMessage).toHaveBeenCalledWith(TAB_ID, { action: 'fillMuteKeyword', keyword: 'テスト' })
    expect(remove).toHaveBeenCalledWith(TAB_ID)
  })

  it('既存タブからの応答がタイムアウトした場合は新規タブへ再送せず、未確認を返す', async () => {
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

    expect(result).toMatchObject({ success: false, unconfirmed: true })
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

    expect(result).toMatchObject({ success: true })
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

  it('空文字はタブを作らず失敗を返す', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { create, remove } = stubChrome({ sendMessage })

    const result = await addMuteKeywordToX('   ')

    expect(result).toEqual({ success: false })
    expect(create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(sendMessage).not.toHaveBeenCalled()

    consoleErrorSpy.mockRestore()
  })

  it('一時タブの作成に失敗（id未定義）した場合は失敗を返し閉じない', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const create = vi.fn().mockResolvedValue({})
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const remove = vi.fn().mockResolvedValue(undefined)
    const query = vi.fn().mockResolvedValue([])
    vi.stubGlobal('chrome', { tabs: { create, sendMessage, remove, query } })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toEqual({ success: false })
    expect(sendMessage).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()

    consoleErrorSpy.mockRestore()
  })

  it('一時タブの作成自体が失敗した場合は失敗を返す', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const create = vi.fn().mockRejectedValue(new Error('タブを作成できません'))
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const remove = vi.fn().mockResolvedValue(undefined)
    const query = vi.fn().mockResolvedValue([])
    vi.stubGlobal('chrome', { tabs: { create, sendMessage, remove, query } })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toEqual({ success: false })
    expect(sendMessage).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()

    consoleErrorSpy.mockRestore()
  })

  it('既存タブ検索が失敗した場合は新規タブ方式へフォールバックする', async () => {
    const query = vi.fn().mockRejectedValue(new Error('queryに失敗'))
    const sendMessage = vi.fn().mockResolvedValue({ success: true })
    const { create } = stubChrome({ sendMessage, query })

    const result = await addMuteKeywordToX('テスト')

    expect(result).toMatchObject({ success: true })
    expect(create).toHaveBeenCalledWith({ url: ADD_MUTE_KEYWORDS_URL, active: false })
  })
})
