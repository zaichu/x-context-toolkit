import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

const useChrome120Visibility = (button: HTMLButtonElement) => {
  button.checkVisibility = options => {
    const style = getComputedStyle(button)
    return (!options?.checkOpacity || style.opacity !== '0') &&
      (!options?.checkVisibilityCSS || style.visibility === 'visible')
  }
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

beforeEach(() => {
  vi.stubGlobal('location', new URL(ADD_MUTE_KEYWORDS_URL))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ミュート設定のURL判定', () => {
  it('追加画面と一覧画面を区別する', () => {
    expect(isMuteKeywordPage()).toBe(true)
    expect(isMuteKeywordsListPage()).toBe(false)

    window.location.href = MUTED_KEYWORDS_URL
    expect(isMuteKeywordPage()).toBe(false)
    expect(isMuteKeywordsListPage()).toBe(true)
  })

  it('別の画面のクエリに含まれる設定URLには反応しない', () => {
    window.location.href = `https://x.com/settings/profile?next=${ADD_MUTE_KEYWORDS_URL}&from=${MUTED_KEYWORDS_URL}`
    expect(isMuteKeywordPage()).toBe(false)
    expect(isMuteKeywordsListPage()).toBe(false)
  })
})

describe('prepareAndFillMuteKeywordForm', () => {
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it.each([
    'ミュートする単語またはフレーズを追加',
    'Add muted word or phrase',
  ])('追加リンクのラベルが「%s」でもクリックしてからフォームへ入力する', async (label) => {
    window.location.href = MUTED_KEYWORDS_URL
    document.body.innerHTML = `<a aria-label="${label}" href="/settings/add_muted_keyword"></a>`
    const link = document.querySelector('a') as HTMLAnchorElement
    let clicked = false
    link.addEventListener('click', (event) => {
      // jsdomは実ナビゲーションを実装していないため、SPA遷移を模すのみでデフォルト動作は止める
      event.preventDefault()
      clicked = true
      // SPA遷移によりフォームが後から出現する様子を再現
      window.location.href = ADD_MUTE_KEYWORDS_URL
      renderMuteKeywordForm()
    })

    vi.useFakeTimers()
    const resultPromise = prepareAndFillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(clicked).toBe(true)
    // jsdomでは保存ボタンに反応するX側JSが存在せず成功の兆候を検知できないため、保存は未確認となる
    expect(result).toMatchObject({ success: false, unconfirmed: true })
  })

  it('追加リンクがなければ別のリンクを押さず、リンクがないことを返す', async () => {
    window.location.href = MUTED_KEYWORDS_URL
    document.body.innerHTML = '<a aria-label="ミュートする単語またはフレーズを追加" href="/settings/profile"></a>'
    const click = vi.spyOn(document.querySelector('a')!, 'click').mockImplementation(() => {})

    vi.useFakeTimers()
    const resultPromise = prepareAndFillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await resultPromise

    expect(click).not.toHaveBeenCalled()
    expect(result).toEqual({ success: false, addLinkMissing: true })
  })

  it('追加フォームを待つ間に別のページに移ったら同名の欄にも入力しない', async () => {
    vi.useFakeTimers()
    window.location.href = MUTED_KEYWORDS_URL
    document.body.innerHTML = '<a href="/settings/add_muted_keyword"></a>'
    document.querySelector('a')!.onclick = event => {
      event.preventDefault()
      setTimeout(() => {
        window.location.href = 'https://x.com/search'
        document.body.innerHTML = '<input name="keyword">'
        makeVisible(document.querySelector('input')!)
      }, 50)
    }
    const result = prepareAndFillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    expect(document.querySelector('input')!.value).toBe('')
    await expect(result).resolves.toEqual({ success: false })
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

  it.each([
    '<form><input name="keyword" type="search"><button type="submit">検索</button></form>',
    '<form role="search"><input name="keyword"><button type="submit">検索</button></form>',
    '<form><input name="keyword" role="searchbox"><button type="submit">検索</button></form>',
    '<input name="keyword" form="search"><form id="search" role="search"><button type="submit">検索</button></form>',
  ])('先に検索欄があってもミュート欄だけに入力して保存する %s', async html => {
    vi.useFakeTimers()
    const { input, button } = renderMuteKeywordForm()
    document.body.insertAdjacentHTML('afterbegin', html)
    const search = document.querySelector('input')!
    const submit = document.querySelector('button')!
    makeVisible(search)
    makeVisible(submit)
    const onSearch = vi.fn((event: Event) => event.preventDefault())
    submit.onclick = onSearch
    button.onclick = () => { window.location.href = MUTED_KEYWORDS_URL }
    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    expect(search.value).toBe('')
    expect(onSearch).not.toHaveBeenCalled()
    expect(input.value).toBe('テスト')
    await expect(result).resolves.toMatchObject({ success: true })
  })

  it.each(['検索欄のみ', '候補が複数', 'フォーカス時に検索欄に変化'])('%sなら入力も保存もしない', async condition => {
    vi.useFakeTimers()
    const { input, button } = renderMuteKeywordForm()
    if (condition === '検索欄のみ') input.type = 'search'
    else if (condition === 'フォーカス時に検索欄に変化') input.onfocus = () => { input.type = 'search' }
    else {
      const another = input.cloneNode() as HTMLInputElement
      input.after(another)
      makeVisible(another)
    }
    const save = vi.fn()
    button.onclick = save
    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    document.querySelectorAll('input').forEach(field => expect(field.value).toBe(''))
    expect(save).not.toHaveBeenCalled()
    await expect(result).resolves.toEqual({ success: false })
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

  it.each([
    ['削除', true], ['別の設定の保存', true],
    ['削除', false], ['別の設定の保存', false],
  ])(
    '保存が有効になるまで待ち、%sを押さない（専用の識別子あり=%s）', async (action, identified) => {
      vi.useFakeTimers()
      const { button } = renderMuteKeywordForm()
      button.disabled = true
      if (!identified) delete button.dataset.testid
      const other = document.createElement('button')
      if (action === '別の設定の保存') {
        other.dataset.testid = 'settingsDetailSave'
        document.body.prepend(other)
      } else {
        other.type = 'submit'
        other.textContent = '削除'
        button.after(other)
      }
      makeVisible(other)
      const wrongClick = vi.fn((event: Event) => event.preventDefault())
      other.onclick = wrongClick
      const save = vi.fn(() => { window.location.href = MUTED_KEYWORDS_URL })
      button.onclick = save
      const result = fillMuteKeywordForm('テスト')
      await vi.advanceTimersByTimeAsync(100)
      expect(wrongClick).not.toHaveBeenCalled()
      button.disabled = false
      await vi.runAllTimersAsync()
      expect(save).toHaveBeenCalledOnce()
      await expect(result).resolves.toMatchObject({ success: true })
    },
  )

  it.each(['画面遷移', '入力欄の差し替え', '入力値の変更'])('保存待ち中の%sでクリックを中止する', async (change) => {
    const { input, button } = renderMuteKeywordForm()
    button.disabled = true
    const onSave = vi.fn()
    button.addEventListener('click', onSave)
    input.addEventListener('input', () => {
      setTimeout(() => {
        if (change === '画面遷移') window.location.href = 'https://x.com/settings/profile'
        if (change === '入力欄の差し替え') {
          const replacement = input.cloneNode() as HTMLInputElement
          makeVisible(replacement)
          input.replaceWith(replacement)
        }
        if (change === '入力値の変更') input.value = '別の語'
        button.disabled = false
      }, 25)
    })

    vi.useFakeTimers()
    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()

    expect(onSave).not.toHaveBeenCalled()
    await expect(result).resolves.toEqual({ success: false })
  })

  it('保存ボタンがないまま投稿へ移動したらボタンの待機を打ち切る', async () => {
    vi.useFakeTimers()
    const { button } = renderMuteKeywordForm()
    button.remove()
    const onResult = vi.fn()
    const result = fillMuteKeywordForm('テスト').then(onResult)
    await vi.advanceTimersByTimeAsync(100)
    expect(onResult).not.toHaveBeenCalled()
    window.location.href = 'https://x.com/alice/status/1'
    await vi.advanceTimersByTimeAsync(150)
    expect(onResult).toHaveBeenCalledWith({ success: false })
    await result
  })

  it('入力欄で改行が消えたキーワードを保存しない', async () => {
    const { button } = renderMuteKeywordForm()
    const onSave = vi.fn()
    button.addEventListener('click', onSave)

    vi.useFakeTimers()
    const result = fillMuteKeywordForm('red\nblue')
    await vi.runAllTimersAsync()

    expect(onSave).not.toHaveBeenCalled()
    await expect(result).resolves.toEqual({ success: false })
  })

  it('保存ボタンが再び有効になってもフォームにエラーが出たら失敗を返す', async () => {
    const { button } = renderMuteKeywordForm()
    button.addEventListener('click', () => {
      button.disabled = true
      setTimeout(() => {
        button.disabled = false
        button.insertAdjacentHTML('afterend', '<div role="alert">保存エラー</div>')
      }, 20)
    })

    vi.useFakeTimers()
    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()

    const response = await result
    expect(response.success).toBe(false)
    expect(response.unconfirmed).toBeUndefined()
  })

  it('保存後に入力欄がエラーになったら失敗を返す', async () => {
    const { input, button } = renderMuteKeywordForm()
    button.addEventListener('click', () => input.setAttribute('aria-invalid', 'true'))

    vi.useFakeTimers()
    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()

    const response = await result
    expect(response.success).toBe(false)
    expect(response.unconfirmed).toBeUndefined()
  })

  it.each(['フォームの警告', '入力エラー'])('再描画後の%sを検出し、一覧に戻っても失敗を返す', async (error) => {
    vi.useFakeTimers()
    const { button } = renderMuteKeywordForm()
    button.onclick = () => {
      setTimeout(() => {
        const next = renderMuteKeywordForm()
        next.input.value = 'テスト'
        if (error === '入力エラー') next.input.setAttribute('aria-invalid', 'true')
        else next.button.insertAdjacentHTML('afterend', '<div role="alert">保存エラー</div>')
      }, 100)
      setTimeout(() => { window.location.href = MUTED_KEYWORDS_URL }, 1000)
    }

    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const response = await result
    expect(response.success).toBe(false)
    expect(response.unconfirmed).toBeUndefined()
  })

  it.each(['フォーム消失', '別の語に差し替え'])('追加画面で%s後に一覧に戻っても未確認を返す', async (change) => {
    vi.useFakeTimers()
    const { button } = renderMuteKeywordForm()
    button.onclick = () => {
      button.form!.remove()
      if (change === '別の語に差し替え') renderMuteKeywordForm().input.value = '別の語'
      setTimeout(() => { window.location.href = MUTED_KEYWORDS_URL }, 1000)
    }

    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    await expect(result).resolves.toMatchObject({ success: false, unconfirmed: true })
  })

  it.each([
    '<div role="alert">保存エラー</div>',
    '<div role="status">保存できませんでした</div>',
    '<div data-testid="toast" aria-label="Save failed"></div>',
    '<div role="status">Could not save.</div>',
    '<div role="alert">Couldn\'t save this word.</div>',
    '<div role="status">Couldn’t save this word.</div>',
    '<div role="alert">No se pudo guardar.</div>',
  ])('一覧に戻ってから失敗が出たら再送せず失敗を返す %s', async notice => {
    vi.useFakeTimers()
    const { button } = renderMuteKeywordForm()
    const save = vi.fn(() => {
      window.location.href = MUTED_KEYWORDS_URL
      document.body.innerHTML = '<main></main>'
      setTimeout(() => document.body.insertAdjacentHTML('beforeend', notice), 300)
    })
    button.onclick = save
    const pending = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    const result = await pending
    expect(save).toHaveBeenCalledOnce()
    expect(result.success).toBe(false)
    expect(result.unconfirmed).toBeUndefined()
  })

  it('一覧に戻ったときに以前の警告が新しい失敗に変わったら失敗を返す', async () => {
    vi.useFakeTimers()
    const { button } = renderMuteKeywordForm()
    const alert = document.createElement('div')
    alert.role = 'alert'
    alert.textContent = '以前のエラー'
    document.body.prepend(alert)
    button.onclick = () => {
      window.location.href = MUTED_KEYWORDS_URL
      alert.textContent = '保存エラー'
    }
    const result = await fillMuteKeywordForm('テスト')
    expect(result.success).toBe(false)
    expect(result.unconfirmed).toBeUndefined()
  })

  it.each(['', '<div role="alert">ミュートしました</div>', '<div role="alert">お知らせがあります</div>'])(
    '一覧に語が表示されなくても、新しい失敗がなければ成功する %s', async notice => {
      vi.useFakeTimers()
      const { button } = renderMuteKeywordForm()
      document.body.insertAdjacentHTML('afterbegin', '<div role="alert">以前のエラー</div>')
      button.onclick = () => {
        setTimeout(() => {
          window.location.href = MUTED_KEYWORDS_URL
          button.form!.remove()
          document.body.insertAdjacentHTML('beforeend', notice)
        }, 750)
      }

      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      const onResult = vi.fn()
      const result = fillMuteKeywordForm('ひみつのキーワード').then(onResult)
      await vi.advanceTimersByTimeAsync(1050)
      expect(onResult).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(100)
      expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ success: true }))
      await result
      expect(JSON.stringify(log.mock.calls)).not.toContain('ひみつのキーワード')
      log.mockRestore()
    })

  it.each(['再有効化', 'フォーム消失', '別の画面への遷移', '変化なし'])('保存後に%sだけなら有限時間で未確認を返す', async (change) => {
    const { input, button } = renderMuteKeywordForm()
    button.addEventListener('click', () => {
      button.disabled = true
      setTimeout(() => {
        if (change === '再有効化') button.disabled = false
        if (change === 'フォーム消失') input.form?.remove()
        if (change === '別の画面への遷移') window.location.href = 'https://x.com/settings/profile'
      }, 30)
    })

    vi.useFakeTimers()
    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()

    await expect(result).resolves.toMatchObject({ success: false, unconfirmed: true })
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

  it('同じ識別子の保存ボタンが別フォームにもあれば入力欄と同じフォームだけを押す', async () => {
    vi.useFakeTimers()
    const { button } = renderMuteKeywordForm()
    const other = document.createElement('form')
    const decoy = button.cloneNode(true) as HTMLButtonElement
    other.append(decoy)
    button.form!.before(other)
    makeVisible(decoy)
    const onOtherSave = vi.fn()
    const onSave = vi.fn()
    decoy.onclick = onOtherSave
    button.onclick = onSave

    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    await result
    expect(onOtherSave).not.toHaveBeenCalled()
    expect(onSave).toHaveBeenCalledOnce()
  })

  it.each(['hidden', '透明', 'visibility: hidden'])('同じ識別子の複製が%sなら、表示中の保存ボタンが有効になるまで待って1回だけ押す', async state => {
    vi.useFakeTimers()
    const { input, button } = renderMuteKeywordForm()
    const hidden = button.cloneNode(true) as HTMLButtonElement
    if (state === 'hidden') {
      hidden.hidden = true
    } else {
      makeVisible(hidden)
      if (state === '透明') hidden.style.opacity = '0'
      else hidden.style.visibility = 'hidden'
      useChrome120Visibility(hidden)
    }
    button.before(hidden)
    button.disabled = true
    input.oninput = () => {
      setTimeout(() => { button.disabled = false }, 90)
    }
    const hiddenClick = vi.spyOn(hidden, 'click')
    const save = vi.spyOn(button, 'click')
    button.onclick = () => { window.location.href = MUTED_KEYWORDS_URL }

    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    expect(hiddenClick).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledOnce()
    await expect(result).resolves.toMatchObject({ success: true })
  })

  it.each(['Chrome 120', 'APIなし'])('保存ボタンが完全に透明なものとhiddenのものだけならどちらも押さない（%s）', async browser => {
    vi.useFakeTimers()
    const { button } = renderMuteKeywordForm()
    const hidden = button.cloneNode(true) as HTMLButtonElement
    hidden.hidden = true
    button.after(hidden)
    button.style.opacity = '0'
    if (browser === 'Chrome 120') useChrome120Visibility(button)
    const click = vi.fn()
    button.onclick = hidden.onclick = click

    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    expect(click).not.toHaveBeenCalled()
    await expect(result).resolves.toEqual({ success: false })
  })

  it.each(['同一フォームに複数', '同一フォームに複数で片方が無効', 'form属性で別フォームに所属'])('保存先が%sなら何も押さない', async (condition) => {
    vi.useFakeTimers()
    const { button } = renderMuteKeywordForm()
    if (condition !== 'form属性で別フォームに所属') {
      const copy = button.cloneNode(true) as HTMLButtonElement
      copy.disabled = condition === '同一フォームに複数で片方が無効'
      button.after(copy)
      makeVisible(copy)
    } else {
      button.form!.insertAdjacentHTML('beforebegin', '<form id="other"></form>')
      button.setAttribute('form', 'other')
    }
    const onClick = vi.fn()
    document.querySelectorAll('button').forEach(b => b.addEventListener('click', onClick))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    log.mockRestore()

    expect(onClick).not.toHaveBeenCalled()
    await expect(result).resolves.toEqual({ success: false })
  })

  it.each([
    ['formもprimaryColumnも無い画面', '<main><input name="keyword" /><button type="button" data-testid="settingsDetailSave">Guardar</button></main>'],
    ['入力欄だけがformの中にある画面', '<main><form><input name="keyword" /></form><button type="button" data-testid="settingsDetailSave">Guardar</button></main>'],
  ])('%sでも専用の識別子が付いた保存ボタンを押す', async (_, html) => {
    vi.useFakeTimers()
    document.body.innerHTML = html
    makeVisible(document.querySelector('input')!)
    const button = document.querySelector('button')!
    makeVisible(button)
    button.onclick = () => {
      window.location.href = MUTED_KEYWORDS_URL
      document.body.innerHTML = '<main><div>テスト</div></main>'
    }

    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    await expect(result).resolves.toMatchObject({ success: true })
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

  it.each(['Save', 'Guardar'])('同じフォームに送信ボタンが1つなら「%s」でも押す', async label => {
    document.body.innerHTML = `
      <div data-testid="primaryColumn">
        <form>
          <input name="keyword" />
          <button type="submit">${label}</button>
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

  it.each(['保存', 'Save'])('識別子が変わっても同じフォームの有効な「%s」が1つなら押す', async label => {
    vi.useFakeTimers()
    const { button } = renderMuteKeywordForm()
    button.dataset.testid = 'changed'
    button.textContent = label
    button.insertAdjacentHTML('afterend', '<button disabled>保存</button><button aria-disabled="true">Save</button><button hidden>保存</button>')
    button.form!.insertAdjacentHTML('afterend', '<button>保存</button>')
    document.querySelectorAll<HTMLButtonElement>('button:not([hidden])').forEach(makeVisible)
    const click = vi.spyOn(button, 'click')
    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    await result
    expect(click).toHaveBeenCalledOnce()
  })

  it.each([
    '<button type="button">一時保存</button>',
    '<button type="submit">保存</button><button type="button">Save</button>',
    '<button type="submit">Guardar</button><button type="submit">Enviar</button>',
  ])(
    '同じフォームで保存を一意に選べなければどれも押さない (%s)', async html => {
      vi.useFakeTimers()
      const { button } = renderMuteKeywordForm()
      button.outerHTML = html
      const click = vi.fn((e: Event) => e.preventDefault())
      document.querySelectorAll('button').forEach(b => {
        makeVisible(b)
        b.onclick = click
      })
      const result = fillMuteKeywordForm('テスト')
      await vi.runAllTimersAsync()
      expect(click).not.toHaveBeenCalled()
      await expect(result).resolves.toEqual({ success: false })
    })

  it.each(['保存', 'Save'])('formがない場合は同じprimaryColumn内の有効な「%s」だけを1回押す', async label => {
    vi.useFakeTimers()
    document.body.innerHTML = `
      <div data-testid="primaryColumn">
        <input name="keyword" />
        <button type="button" data-testid="changed">${label}</button>
        <button disabled>保存</button>
        <button aria-disabled="true">Save</button>
        <form><button type="button">保存</button></form>
      </div>
      <button type="button">Save</button>
    `
    makeVisible(document.querySelector('input')!)
    const clicks = vi.fn()
    document.querySelectorAll('button').forEach(button => {
      makeVisible(button)
      button.onclick = () => clicks(button)
    })

    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    await result
    expect(clicks).toHaveBeenCalledOnce()
    expect(clicks).toHaveBeenCalledWith(document.querySelector('[data-testid="changed"]'))
  })

  it.each([
    '<button type="submit">保存</button><button type="button">Save</button>',
    '<button type="submit">一時保存</button>',
    '<form id="other"></form><button form="other" type="button">Save</button>',
  ])('formがない場合に保存先を一意に特定できなければ押さない (%s)', async html => {
    vi.useFakeTimers()
    document.body.innerHTML = `<div data-testid="primaryColumn"><input name="keyword" />${html}</div>`
    makeVisible(document.querySelector('input')!)
    const click = vi.fn()
    document.querySelectorAll('button').forEach(button => {
      makeVisible(button)
      button.onclick = click
    })

    const result = fillMuteKeywordForm('テスト')
    await vi.runAllTimersAsync()
    expect(click).not.toHaveBeenCalled()
    await expect(result).resolves.toEqual({ success: false })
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
