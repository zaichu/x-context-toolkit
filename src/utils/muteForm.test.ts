import { afterEach, describe, expect, it, vi } from 'vitest'
import { ADD_MUTE_KEYWORDS_URL, MUTED_KEYWORDS_URL } from './xMuteKeywords'
import {
  fillMuteKeywordForm,
  isMuteKeywordPage,
  isMuteKeywordsListPage,
  prepareAndFillMuteKeywordForm,
} from './muteForm'

// jsdomはレイアウトを計算しないため、offsetParentは明示的に与えないと常にnullになる
const makeVisible = (element: HTMLElement): void => {
  Object.defineProperty(element, 'offsetParent', { get: () => document.body, configurable: true })
}

const renderMuteKeywordForm = (): { input: HTMLInputElement; button: HTMLButtonElement } => {
  document.body.innerHTML = `
    <div data-testid="primaryColumn">
      <form>
        <input name="keyword" />
        <button type="button" data-testid="settingsDetailSave">保存</button>
      </form>
    </div>
  `
  const input = document.querySelector('input[name="keyword"]') as HTMLInputElement
  const button = document.querySelector('button[data-testid="settingsDetailSave"]') as HTMLButtonElement
  makeVisible(input)
  makeVisible(button)
  return { input, button }
}

describe('isMuteKeywordPage', () => {
  const originalLocation = window.location

  afterEach(() => {
    Object.defineProperty(window, 'location', { value: originalLocation, configurable: true, writable: true })
  })

  const setHref = (href: string) => {
    Object.defineProperty(window, 'location', { value: { href }, configurable: true, writable: true })
  }

  it('URLがミュートキーワード設定ページなら true を返す', () => {
    setHref(ADD_MUTE_KEYWORDS_URL)
    expect(isMuteKeywordPage()).toBe(true)
  })

  it('URLがミュートキーワード設定ページでなければ false を返す', () => {
    setHref(MUTED_KEYWORDS_URL)
    expect(isMuteKeywordPage()).toBe(false)
  })
})

describe('isMuteKeywordsListPage', () => {
  const originalLocation = window.location

  afterEach(() => {
    Object.defineProperty(window, 'location', { value: originalLocation, configurable: true, writable: true })
  })

  const setHref = (href: string) => {
    Object.defineProperty(window, 'location', { value: { href }, configurable: true, writable: true })
  }

  it('URLがミュートキーワード一覧ページなら true を返す', () => {
    setHref(MUTED_KEYWORDS_URL)
    expect(isMuteKeywordsListPage()).toBe(true)
  })

  it('URLがミュートキーワード一覧ページでなければ false を返す', () => {
    setHref(ADD_MUTE_KEYWORDS_URL)
    expect(isMuteKeywordsListPage()).toBe(false)
  })
})

describe('prepareAndFillMuteKeywordForm', () => {
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  const ADD_LINK_SELECTOR_TEXT = 'ミュートする単語またはフレーズを追加'

  it('追加リンクをクリックしてからフォームへ入力する', async () => {
    document.body.innerHTML = `<a aria-label="${ADD_LINK_SELECTOR_TEXT}" href="/settings/add_muted_keyword">追加</a>`
    const link = document.querySelector('a') as HTMLAnchorElement
    let clicked = false
    link.addEventListener('click', (event) => {
      // jsdomは実ナビゲーションを実装していないため、SPA遷移を模すのみでデフォルト動作は止める
      event.preventDefault()
      clicked = true
      // SPA遷移によりフォームが後から出現する様子を再現
      const { input, button } = renderMuteKeywordForm()
      void input
      void button
    })

    vi.useFakeTimers()
    const resultPromise = prepareAndFillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(clicked).toBe(true)
    // jsdomでは保存ボタンに反応するX側JSが存在せず成功の兆候を検知できないため、保存は未確認となる
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })

  it('追加リンクが見つからない場合はsuccess:falseで解決する', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.useFakeTimers()
    const resultPromise = prepareAndFillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(result.success).toBe(false)
    consoleErrorSpy.mockRestore()
  })
})

describe('fillMuteKeywordForm', () => {
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it.each(['編集中', '  '])('入力済みの値「%s」を変更せず保存もしない', async (draft) => {
    const { input, button } = renderMuteKeywordForm()
    input.value = draft
    const onInput = vi.fn()
    const onSave = vi.fn()
    input.addEventListener('input', onInput)
    button.addEventListener('click', onSave)

    vi.useFakeTimers()
    const result = fillMuteKeywordForm('追加する語')
    await vi.runAllTimersAsync()

    expect(input.value).toBe(draft)
    expect(onInput).not.toHaveBeenCalled()
    expect(onSave).not.toHaveBeenCalled()
    await expect(result).resolves.toEqual({ success: false, inputOccupied: true })
  })

  it('キーワードをネイティブsetterで一括設定し、input/changeイベントを1回ずつ発火する（1文字ごとの入力をしない）', async () => {
    const { input } = renderMuteKeywordForm()
    let inputEvents = 0
    let changeEvents = 0
    input.addEventListener('input', () => { inputEvents++ })
    input.addEventListener('change', () => { changeEvents++ })

    vi.useFakeTimers()
    const resultPromise = fillMuteKeywordForm('テストキーワード')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(input.value).toBe('テストキーワード')
    expect(inputEvents).toBe(1)
    expect(changeEvents).toBe(1)
    // jsdomではクリックに反応するX側JSがないため保存の兆候を検知できず、未確認となる
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })

  it('保存ボタンが有効になるまで条件待ちしてからクリックする（固定スリープではない）', async () => {
    const { input, button } = renderMuteKeywordForm()
    button.disabled = true
    let clicked = false
    input.addEventListener('input', () => {
      // Reactの非同期な再描画を模した遅延つきの有効化
      setTimeout(() => { button.disabled = false }, 20)
    })
    button.addEventListener('click', () => {
      // まだ無効な時点でクリックされていたら不正
      if (button.disabled) throw new Error('無効なボタンがクリックされた')
      clicked = true
    })

    vi.useFakeTimers()
    const resultPromise = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(clicked).toBe(true)
    // jsdomではクリック後に兆候が起きないため保存は未確認となる
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })

  it('保存後は妥当な成功の兆候（ボタンの再有効化）を検知し次第完了し、固定1000ms待機をしない', async () => {
    const { input, button } = renderMuteKeywordForm()
    button.addEventListener('click', () => {
      button.disabled = true
      // 保存リクエストが片付いたことを模す
      setTimeout(() => { button.disabled = false }, 30)
    })
    void input

    vi.useFakeTimers()
    let resolved = false
    const resultPromise = fillMuteKeywordForm('テスト').then((r) => { resolved = true; return r })

    // 元実装は入力後500ms・保存後1000msの固定待機だけで1500ms以上かかっていたが、
    // 新実装は条件待ちのため、それより十分短い時間で完了するはず
    await vi.advanceTimersByTimeAsync(300)
    expect(resolved).toBe(true)

    const result = await resultPromise
    expect(result.success).toBe(true)
  })

  it('保存後、URLがミュートキーワード追加ページから離れたら即座に完了する（disabledトグルを検知できなくてもよい）', async () => {
    const { button } = renderMuteKeywordForm()
    button.addEventListener('click', () => {
      // disabledはトグルされないが、保存成功後にXがページ遷移するケースを模す
      setTimeout(() => {
        window.history.pushState({}, '', '/settings/muted_keywords')
      }, 30)
    })

    vi.useFakeTimers()
    let resolved = false
    const resultPromise = fillMuteKeywordForm('テスト').then((r) => { resolved = true; return r })

    // 要素検出の最初のポーリング(約100ms)+クリック後30msの遷移+ポーリング間隔を見込んでも、
    // フォールバック上限(500ms)より十分早く完了するはず
    await vi.advanceTimersByTimeAsync(250)
    expect(resolved).toBe(true)

    const result = await resultPromise
    expect(result.success).toBe(true)
  })

  it('保存後、キーワード入力欄がDOMから消えたら即座に完了する（disabledトグルを検知できなくてもよい）', async () => {
    const { input, button } = renderMuteKeywordForm()
    button.addEventListener('click', () => {
      // disabledはトグルされないが、保存成功後にフォームが再描画され入力欄が消えるケースを模す
      setTimeout(() => { input.remove() }, 30)
    })

    vi.useFakeTimers()
    let resolved = false
    const resultPromise = fillMuteKeywordForm('テスト').then((r) => { resolved = true; return r })

    await vi.advanceTimersByTimeAsync(250)
    expect(resolved).toBe(true)

    const result = await resultPromise
    expect(result.success).toBe(true)
  })

  it('【仮説再現】保存後に成功の兆候(disabled再有効化・URL遷移・フォーム消失)を何も検知できない実機ケースでは、短い猶予で「保存未確認」として完了する', async () => {
    const { button } = renderMuteKeywordForm()
    // 実機のXでは保存クリックしてもbutton.disabledがトグルされないケースがあり、
    // その場合sawSubmittingが立たず、waitForSaveToSettleは兆候を一切検知できない。
    // URL遷移もフォーム消失も起きない状態を再現する。
    void button

    vi.useFakeTimers()
    let resolved = false
    const resultPromise = fillMuteKeywordForm('テスト').then((r) => { resolved = true; return r })

    // 兆候を検知できない場合でも、3秒ではなく十分短い猶予（900ms未満）で完了すべき
    await vi.advanceTimersByTimeAsync(900)
    expect(resolved).toBe(true)

    const result = await resultPromise
    // 暗黙に成功扱いせず、フォーム処理の失敗とは区別して「未確認」を返す
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })

  it('保存ボタンが見つからない場合はsuccess:falseで解決する', async () => {
    renderMuteKeywordForm()
    document.querySelector('button[data-testid="settingsDetailSave"]')?.remove()

    vi.useFakeTimers()
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const resultPromise = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(result.success).toBe(false)
    consoleErrorSpy.mockRestore()
  })

  it('keyword inputのform外に表示中の「保存」ボタンがあっても、それをクリックしない', async () => {
    document.body.innerHTML = `
      <div data-testid="primaryColumn">
        <button type="button" id="decoy">保存</button>
        <form>
          <input name="keyword" />
          <button type="submit">Save</button>
        </form>
      </div>
    `
    const input = document.querySelector('input[name="keyword"]') as HTMLInputElement
    const decoy = document.getElementById('decoy') as HTMLButtonElement
    const formButton = document.querySelector('form button[type="submit"]') as HTMLButtonElement
    makeVisible(input)
    makeVisible(decoy)
    makeVisible(formButton)

    let decoyClicked = false
    let formButtonClicked = false
    decoy.addEventListener('click', () => { decoyClicked = true })
    // jsdomはHTMLFormElement.requestSubmitを未実装のため、submitボタンの既定動作（フォーム送信）を止める
    formButton.addEventListener('click', (event) => { event.preventDefault(); formButtonClicked = true })

    vi.useFakeTimers()
    const resultPromise = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(decoyClicked).toBe(false)
    expect(formButtonClicked).toBe(true)
    // jsdomではクリック後に兆候が起きないため保存は未確認となる
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })

  it('keyword inputと同じform内のbutton[type="submit"]は英語ラベルSaveでも検出してクリックする', async () => {
    document.body.innerHTML = `
      <div data-testid="primaryColumn">
        <form>
          <input name="keyword" />
          <button type="submit">Save</button>
        </form>
      </div>
    `
    const input = document.querySelector('input[name="keyword"]') as HTMLInputElement
    const button = document.querySelector('button[type="submit"]') as HTMLButtonElement
    makeVisible(input)
    makeVisible(button)

    let clicked = false
    // jsdomはHTMLFormElement.requestSubmitを未実装のため、submitボタンの既定動作（フォーム送信）を止める
    button.addEventListener('click', (event) => { event.preventDefault(); clicked = true })

    vi.useFakeTimers()
    const resultPromise = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(clicked).toBe(true)
    // jsdomではクリック後に兆候が起きないため保存は未確認となる
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })

  it('formが無い場合はprimaryColumn内の唯一の保存ボタンを押す', async () => {
    document.body.innerHTML = `
      <div data-testid="primaryColumn">
        <input name="keyword" />
        <button type="submit">保存</button>
      </div>
    `
    const input = document.querySelector('input[name="keyword"]') as HTMLInputElement
    const button = document.querySelector('button[type="submit"]') as HTMLButtonElement
    makeVisible(input)
    makeVisible(button)

    let clicked = false
    button.addEventListener('click', (event) => { event.preventDefault(); clicked = true })

    vi.useFakeTimers()
    const resultPromise = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(clicked).toBe(true)
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })

  it('formが無い場合に保存ボタン候補が複数あるときは誤操作せずsuccess:falseで解決する', async () => {
    document.body.innerHTML = `
      <div data-testid="primaryColumn">
        <input name="keyword" />
        <button type="submit">保存</button>
        <button type="submit">保存</button>
      </div>
    `
    const input = document.querySelector('input[name="keyword"]') as HTMLInputElement
    const buttons = Array.from(document.querySelectorAll('button[type="submit"]')) as HTMLButtonElement[]
    makeVisible(input)
    buttons.forEach((button) => makeVisible(button))

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.useFakeTimers()
    const resultPromise = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(result.success).toBe(false)
    consoleErrorSpy.mockRestore()
  })

  it('aria-disabled="true"の保存ボタンは有効になるまで待ってからクリックする', async () => {
    const { input, button } = renderMuteKeywordForm()
    button.setAttribute('aria-disabled', 'true')
    let clicked = false
    input.addEventListener('input', () => {
      setTimeout(() => { button.removeAttribute('aria-disabled') }, 20)
    })
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') === 'true') throw new Error('無効なボタンがクリックされた')
      clicked = true
    })

    vi.useFakeTimers()
    const resultPromise = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(clicked).toBe(true)
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })
})
