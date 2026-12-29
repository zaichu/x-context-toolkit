import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  RESERVED_PROFILE_PATHS,
  extractUsernameFromProfileUrl,
  findBlockMenuItem,
  findBlockConfirmButton,
  pressBlockConfirmButton,
} from './xAccountActions'

describe('extractUsernameFromProfileUrl', () => {
  it('プロフィールURLからユーザー名を抽出する', () => {
    expect(extractUsernameFromProfileUrl('https://x.com/testuser')).toBe('testuser')
    expect(extractUsernameFromProfileUrl('https://twitter.com/testuser')).toBe('testuser')
  })

  it('ツイート詳細やリプライなどプロフィール系サブパスも許可する', () => {
    expect(extractUsernameFromProfileUrl('https://x.com/testuser/status/12345')).toBe('testuser')
    expect(extractUsernameFromProfileUrl('https://x.com/testuser/with_replies')).toBe('testuser')
  })

  it('クエリ文字列があってもユーザー名を抽出する', () => {
    expect(extractUsernameFromProfileUrl('https://x.com/testuser?ref=abc')).toBe('testuser')
  })

  it('予約パスは拒否する', () => {
    for (const path of RESERVED_PROFILE_PATHS) {
      expect(extractUsernameFromProfileUrl(`https://x.com/${path}`)).toBeNull()
    }
  })

  it('不明なサブパスを含む曖昧なリンクは拒否する', () => {
    expect(extractUsernameFromProfileUrl('https://x.com/testuser/unknown/more')).toBeNull()
  })

  it('Xドメイン以外は拒否する', () => {
    expect(extractUsernameFromProfileUrl('https://evil.com/testuser')).toBeNull()
  })

  it('相対hrefはx.com基準で解決してユーザー名を抽出する', () => {
    expect(extractUsernameFromProfileUrl('/testuser')).toBe('testuser')
    expect(extractUsernameFromProfileUrl('/testuser/status/12345')).toBe('testuser')
  })

  it('不正なURLは拒否する', () => {
    expect(extractUsernameFromProfileUrl('javascript:alert(1)')).toBeNull()
    expect(extractUsernameFromProfileUrl('not a url')).toBeNull()
  })

  it('ユーザー名が存在しないパスは拒否する', () => {
    expect(extractUsernameFromProfileUrl('https://x.com/')).toBeNull()
  })

  it('不正な文字を含むユーザー名は拒否する', () => {
    expect(extractUsernameFromProfileUrl('https://x.com/invalid-user!')).toBeNull()
  })
})

describe('findBlockMenuItem', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('対象ユーザーのブロック項目を選ぶ', () => {
    document.body.innerHTML = `
      <div role="menuitem">Block @otheruser</div>
      <div role="menuitem">Block @testuser</div>
    `
    const item = findBlockMenuItem('testuser')
    expect(item?.textContent).toBe('Block @testuser')
  })

  it('識別子と操作が合うメニュー項目は対象名がなくても選ぶ', () => {
    document.body.innerHTML = '<div role="menuitem" data-testid="block">ブロック</div>'
    expect(findBlockMenuItem('testuser')).toBe(document.body.firstElementChild)
  })

  it('data-testid付きでも解除ラベルの項目は返さない', () => {
    document.body.innerHTML =
      '<div role="menuitem" data-testid="block">@testuser のブロックを解除</div>'
    expect(findBlockMenuItem('testuser')).toBeNull()
  })

  it('data-testid付き解除項目があっても文言経路の正規項目に進む', () => {
    document.body.innerHTML = `
      <div role="menuitem" data-testid="block">Unblock @testuser</div>
      <div role="menuitem">Block @testuser</div>
    `
    expect(findBlockMenuItem('testuser')?.textContent).toBe('Block @testuser')
  })

  it('ユーザー名にunblockを含む正常な項目はtestid経路で返す', () => {
    document.body.innerHTML =
      '<div role="menuitem" data-testid="block">Block @unblockme</div>'
    expect(findBlockMenuItem('unblockme')?.dataset.testid).toBe('block')

    document.body.innerHTML =
      '<div role="menuitem" data-testid="block">Block @UNBLOCK_USER</div>'
    expect(findBlockMenuItem('UNBLOCK_USER')?.dataset.testid).toBe('block')
  })

  it('文言経路では対象メンションのない項目を選ばない', () => {
    document.body.innerHTML = '<div role="menuitem">Block</div>'
    expect(findBlockMenuItem('testuser')).toBeNull()
  })

  it('文言経路でもユーザー名のunblockは解除操作とみなさない', () => {
    document.body.innerHTML = '<div role="menuitem">Block @unblockme</div>'
    expect(findBlockMenuItem('unblockme')).toBe(document.body.firstElementChild)
  })

  it('ユーザー名のblockを含むフォローやミュートを飛ばしてブロックを選ぶ', () => {
    document.body.innerHTML = `
      <div role="menuitem">@blocknewsをフォロー</div>
      <div role="menuitem">Mute @blocknews</div>
      <div role="menuitem">@blocknewsをブロック</div>
    `
    expect(findBlockMenuItem('blocknews')).toBe(document.body.lastElementChild)
  })

  it('data-testid付きでも別操作は選ばない', () => {
    document.body.innerHTML = '<div role="menuitem" data-testid="block">Follow @blocknews</div>'
    expect(findBlockMenuItem('blocknews')).toBeNull()
  })

  it.each(['aria-label="Block @bob"', 'aria-label="Unblock @alice"', 'data-testid="unblock"'])(
    '再描画で表示と操作が食い違う項目は選ばない %s', (attribute) => {
      document.body.innerHTML = `<div role="menuitem" ${attribute}>Block @alice</div>`
      expect(findBlockMenuItem('alice')).toBeNull()
    },
  )

  it('日本語表記の項目も対象にする', () => {
    document.body.innerHTML = `
      <div role="menuitem">@testuser をブロック</div>
    `
    expect(findBlockMenuItem('testuser')?.textContent).toBe('@testuser をブロック')
  })

  it('ブロック解除の項目は誤って選ばない', () => {
    document.body.innerHTML = `
      <div role="menuitem">@testuser のブロックを解除</div>
    `
    expect(findBlockMenuItem('testuser')).toBeNull()
  })

  it('別ユーザーの項目は選ばない', () => {
    document.body.innerHTML = `
      <div role="menuitem">Block @otheruser</div>
    `
    expect(findBlockMenuItem('testuser')).toBeNull()
  })

  it.each([
    '<div role="menuitem">Block @alice2</div>',
    '<div role="menuitem" data-testid="block">@ALICE_2をブロック</div>',
    '<div role="menuitem">Block @alice2 (@alice)</div>',
  ])('別人のメンションを含む項目は選ばない %s', (html) => {
    document.body.innerHTML = html
    expect(findBlockMenuItem('alice')).toBeNull()
  })

  it('大文字小文字を区別せず直後に日本語が続くメンションを照合する', () => {
    document.body.innerHTML = '<div role="menuitem">@ALIceをブロック</div>'
    expect(findBlockMenuItem('alice')).toBe(document.body.firstElementChild)
  })

  it('data-testid付きでも別ユーザーの項目は選ばない', () => {
    document.body.innerHTML =
      '<div role="menuitem" data-testid="block">Block @otheruser</div>'
    expect(findBlockMenuItem('testuser')).toBeNull()
  })

  it('data-testid付きが別ユーザーでも文言経路の正規項目に進む', () => {
    document.body.innerHTML = `
      <div role="menuitem" data-testid="block">Block @otheruser</div>
      <div role="menuitem">Block @testuser</div>
    `
    expect(findBlockMenuItem('testuser')?.textContent).toBe('Block @testuser')
  })
})

describe('findBlockConfirmButton', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('識別子と操作が合う確認ボタンは対象名がなくても選ぶ', () => {
    document.body.innerHTML = '<button data-testid="confirmationSheetConfirm">Block</button>'
    expect(findBlockConfirmButton('alice')).toBe(document.querySelector('button'))
  })

  it('確認画面の読み上げ名だけに別人が書かれていても押さない', () => {
    document.body.innerHTML = '<div role="dialog" aria-label="Block @bob?"><button>Block</button></div>'
    expect(findBlockConfirmButton('alice')).toBeNull()
  })

  it.each(['<button data-testid="confirmationSheetConfirm">Block</button>', '<button>ブロック</button>'])(
    '外部の見出しが別人の確認を飛ばして本人の確認を選ぶ %s', button => {
      document.body.innerHTML = `
        <span id="action">Block</span><span id="old">@alice2?</span>
        <div role="dialog" aria-labelledby="action old">${button}</div>
      `
      expect(findBlockConfirmButton('alice')).toBeNull()
      document.body.insertAdjacentHTML('beforeend', `
        <h2 id="current">@Aliceをブロックしますか？</h2>
        <div role="dialog" aria-labelledby="current">${button}</div>
      `)
      expect(findBlockConfirmButton('alice')).toBe(document.querySelector('div:last-child button'))
    },
  )

  it.each(['', '@alice2', '@alice @bob'])('見出しの参照先がなく本文「%s」で本人を特定できなければ押さない', body => {
    document.body.innerHTML = `<div role="dialog" aria-labelledby="missing">${body}<button>ブロック</button></div>`
    expect(findBlockConfirmButton('alice')).toBeNull()
  })

  it.each(['title', 'missing title'])('参照先「%s」の見出しと本文の対象が違えば押さない', labelledBy => {
    document.body.innerHTML = `
      <h2 id="title">@bobをブロックしますか？</h2>
      <div role="dialog" aria-labelledby="${labelledBy}">@alice<button>ブロック</button></div>
    `
    expect(findBlockConfirmButton('alice')).toBeNull()
    expect(findBlockConfirmButton('bob')).toBeNull()
  })

  it('誰の確認か区別できないボタンが複数あれば押さない', () => {
    document.body.innerHTML = '<div role="dialog"><button data-testid="confirmationSheetConfirm">Block</button></div>'.repeat(2)
    expect(findBlockConfirmButton('alice')).toBeNull()
  })

  it('別人のネイティブダイアログを選ばない', () => {
    document.body.innerHTML = '<dialog open>Block @bob?<button data-testid="confirmationSheetConfirm">Block</button></dialog>'
    expect(findBlockConfirmButton('alice')).toBeNull()
  })

  it.each(['Unblock', 'ブロック解除', '削除', 'Mute @blocknews', 'Cancel block', ''])(
    'data-testidがあってもブロックと確認できない操作は選ばない %s', (label) => {
      document.body.innerHTML = `<div role="dialog"><button data-testid="confirmationSheetConfirm">${label}</button></div>`
      expect(findBlockConfirmButton('blocknews')).toBeNull()
    },
  )

  it('文言経路でもユーザー名のunblockを除いて確認操作を判定する', () => {
    document.body.innerHTML = '<div role="dialog"><button>Block @unblockme</button></div>'
    expect(findBlockConfirmButton('unblockme')).toBe(document.querySelector('button'))
  })

  it('testidがない場合はダイアログ内のブロックボタンをテキストで見つける', () => {
    document.body.innerHTML = `
      <div role="alertdialog">
        Block @alice?
        <button>Cancel</button>
        <button>Block</button>
      </div>
    `
    expect(findBlockConfirmButton('alice')?.textContent).toBe('Block')
  })

  it.each(['<button data-testid="confirmationSheetConfirm">Block</button>', '<button>ブロック</button>'])(
    '別人のダイアログ内のボタンは選ばない %s', (button) => {
      document.body.innerHTML = `<div role="alertdialog">Block @alice2? ${button}</div>`
      expect(findBlockConfirmButton('alice')).toBeNull()
    },
  )

  it('同じ名前を繰り返すダイアログでは大文字小文字を区別しない', () => {
    document.body.innerHTML = '<div role="dialog">@ALICEをブロックしますか？ @Alice <button>ブロック</button></div>'
    expect(findBlockConfirmButton('alice')).toBe(document.querySelector('button'))
  })

  it('名前と隣接するボタンの文言を連結して別人と判定しない', () => {
    document.body.innerHTML = '<div role="dialog"><h2>Block @Alice</h2><button>Block</button></div>'
    expect(findBlockConfirmButton('aliceblock')).toBeNull()
    expect(findBlockConfirmButton('alice')).toBe(document.querySelector('button'))
  })

  it('ダイアログのない#layers配下のボタンは位置だけで選ばない', () => {
    document.body.innerHTML = `
      <div id="layers">
        <div></div>
        <div><div><div><div><div><div>
          <div></div>
          <div>
            <div></div>
            <div>
              <div></div>
              <div><button id="expected-confirm"></button><button>cancel</button></div>
            </div>
          </div>
        </div></div></div></div></div></div>
      </div>
    `

    expect(findBlockConfirmButton('alice')).toBeNull()
  })

  it('ダイアログがない場合はnullを返す', () => {
    document.body.innerHTML = ''
    expect(findBlockConfirmButton('alice')).toBeNull()
  })

  it('testid・文言・XPathが共存する場合はtestidを優先する', () => {
    document.body.innerHTML = `
      <div id="layers">
        <div></div>
        <div><div><div><div><div><div>
          <div></div>
          <div>
            <div></div>
            <div>
              <div></div>
              <div><button id="xpath-confirm"></button><button>cancel</button></div>
            </div>
          </div>
        </div></div></div></div></div></div>
      </div>
      <div role="alertdialog">Block @alice?
        <button id="text-confirm">Block</button>
      </div>
      <button id="testid-confirm" data-testid="confirmationSheetConfirm">Block @alice</button>
    `
    expect(findBlockConfirmButton('alice')?.id).toBe('testid-confirm')
  })

  it('testidが無効な場合はダイアログ内の文言ボタンをXPathより優先する', () => {
    document.body.innerHTML = `
      <div id="layers">
        <div></div>
        <div><div><div><div><div><div>
          <div></div>
          <div>
            <div></div>
            <div>
              <div></div>
              <div><button id="xpath-confirm"></button><button>cancel</button></div>
            </div>
          </div>
        </div></div></div></div></div></div>
      </div>
      <div role="alertdialog">Block @alice?
        <button id="text-confirm">Block</button>
      </div>
      <button id="testid-confirm" data-testid="confirmationSheetConfirm" disabled>Block</button>
    `
    expect(findBlockConfirmButton('alice')?.id).toBe('text-confirm')
  })

  it('解除ラベルのボタンは選ばず通常のブロックボタンを選ぶ', () => {
    document.body.innerHTML = `
      <div role="alertdialog">Block @alice?
        <button>Unblock</button>
        <button id="text-confirm">Block</button>
      </div>
    `
    expect(findBlockConfirmButton('alice')?.id).toBe('text-confirm')
  })

  it.each([
    ['', ''],
    ['Block?', ''],
    ['Delete @alice?', ''],
    ['Cancel block @alice?', ''],
    ['Block? Delete @alice?', ''],
    ['Unblock @alice?', ''],
    ['Block @alice2?', ''],
    ['Block @alice?', 'Cancel'],
  ])('XPathでブロック操作と対象を確かめられない候補は選ばない %s %s', (title, label) => {
    document.body.innerHTML = `
      <div id="layers" role="dialog">
        <h2>${title}</h2>
        <div></div>
        <div><div><div><div><div><div>
          <div></div>
          <div>
            <div></div>
            <div>
              <div></div>
              <div><button id="xpath-confirm">${label}</button><button>cancel</button></div>
            </div>
          </div>
        </div></div></div></div></div></div>
      </div>
    `
    expect(findBlockConfirmButton('alice')).toBeNull()
  })

  it('対象とブロック操作を確認できる場合のみXPathを使い警告を出す', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      document.body.innerHTML = `
        <div id="layers" role="alertdialog">
          <h2>Block @Alice?</h2>
          <div></div>
          <div><div><div><div><div><div>
            <div></div>
            <div>
              <div></div>
              <div>
                <div></div>
                <div><button id="xpath-confirm"></button><button>cancel</button></div>
              </div>
            </div>
          </div></div></div></div></div></div>
        </div>
      `
      expect(findBlockConfirmButton('alice')?.id).toBe('xpath-confirm')
      expect(warn).toHaveBeenCalledOnce()
      document.body.insertAdjacentHTML('beforeend', '<h2 id="title">Block @bob?</h2>')
      document.getElementById('layers')!.setAttribute('aria-labelledby', 'title')
      expect(findBlockConfirmButton('alice')).toBeNull()
    } finally {
      warn.mockRestore()
    }
  })

  it('testidで見つけたときは警告を出さない', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      document.body.innerHTML = '<button data-testid="confirmationSheetConfirm">Block @alice</button>'
      expect(findBlockConfirmButton('alice')).not.toBeNull()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })
})

describe('pressBlockConfirmButton', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('見出しの参照先がなくても本文に本人のユーザー名があれば押す', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div role="dialog" aria-labelledby="missing">@Aliceをブロックしますか？<button>ブロック</button></div>'
    const button = document.querySelector('button')!
    const click = vi.fn(() => button.parentElement!.remove())
    button.onclick = click
    const result = pressBlockConfirmButton(button, 'alice')
    await vi.runAllTimersAsync()
    expect(click).toHaveBeenCalledOnce()
    await expect(result).resolves.toBe(true)
  })

  it('検索後に確認操作が解除に変わったら押さない', async () => {
    document.body.innerHTML = '<button data-testid="confirmationSheetConfirm">Block @alice</button>'
    const button = findBlockConfirmButton('alice')!
    const click = vi.fn(() => button.remove())
    button.addEventListener('click', click)
    button.textContent = 'Unblock'
    await expect(pressBlockConfirmButton(button, 'alice')).resolves.toBe(false)
    expect(click).not.toHaveBeenCalled()
  })

  it('検索後に確認対象が変わったら押さない', async () => {
    document.body.innerHTML = '<div role="dialog"><h2>Block @alice?</h2><button>Block</button></div>'
    const button = findBlockConfirmButton('alice')!
    const click = vi.fn()
    button.addEventListener('click', click)
    document.querySelector('h2')!.textContent = 'Block @alice2?'
    await expect(pressBlockConfirmButton(button, 'alice')).resolves.toBe(false)
    expect(click).not.toHaveBeenCalled()
  })

  it('検索後に外された確認ボタンは押さない', async () => {
    document.body.innerHTML = '<div role="dialog">Block @alice?<button>Block</button></div>'
    const button = findBlockConfirmButton('alice')!
    const click = vi.fn()
    button.onclick = click
    button.remove()
    await expect(pressBlockConfirmButton(button, 'alice')).resolves.toBe(false)
    expect(click).not.toHaveBeenCalled()
  })

  it('検索後に読み上げ名の操作が解除に変わったら押さない', async () => {
    document.body.innerHTML = '<div role="dialog">Block @alice?<button>Block</button></div>'
    const button = findBlockConfirmButton('alice')!
    const click = vi.fn(() => button.parentElement!.remove())
    button.onclick = click
    button.setAttribute('aria-label', 'Unblock @alice')
    await expect(pressBlockConfirmButton(button, 'alice')).resolves.toBe(false)
    expect(click).not.toHaveBeenCalled()
  })

  it.each([
    '',
    '<div data-testid="toast">更新されました</div>',
    '<div role="status">Changes recorded</div>',
    '<div role="alert">お知らせがあります</div>',
  ])('対象名のない確認画面が閉じて350ms失敗がなければ完了する %s', async (notice) => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div role="alert">古いエラー</div><div role="dialog"><button>Block</button></div>'
    const button = document.querySelector('button')!
    button.onclick = () => {
      setTimeout(() => {
        button.parentElement!.remove()
        document.body.insertAdjacentHTML('beforeend', notice)
      }, 1_900)
    }
    const done = vi.fn()
    const result = pressBlockConfirmButton(button, 'alice').then(done)
    await vi.advanceTimersByTimeAsync(2_249)
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await result
    expect(done).toHaveBeenCalledWith(true)
  })

  it.each([
    ['role="alert"', '通信に失敗しました'],
    ['role="status"', 'ブロックできませんでした'],
    ['data-testid="toast"', 'もう一度お試しください'],
    ['role="status"', 'An error occurred'],
    ['role="alert"', 'Block failed'],
    ['role="alert"', 'Could not block @alice.'],
    ['role="status"', 'No se pudo bloquear a @alice.'],
    ['data-testid="toast"', 'Please try again'],
    ['role="status"', 'Something went wrong'],
  ])('閉じた後に新しい失敗表示を検出する %s %s', async (attribute, message) => {
    vi.useFakeTimers()
    document.body.innerHTML = `<div ${attribute}>お知らせ</div><div role="dialog">Block @alice?<button>Block</button></div>`
    const button = findBlockConfirmButton('alice')!
    button.onclick = () => {
      button.parentElement!.remove()
      setTimeout(() => { document.body.firstElementChild!.textContent = message }, 110)
    }
    const done = vi.fn()
    void pressBlockConfirmButton(button, 'alice').then(done)
    await vi.advanceTimersByTimeAsync(110)
    expect(done).toHaveBeenCalledWith(false)
  })

  it('確認後に対象の操作が解除に変わったら成功する', async () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'alertdialog')
    const confirmButton = document.createElement('button')
    confirmButton.textContent = 'Block'
    dialog.append('Block @alice?')
    dialog.appendChild(confirmButton)
    document.body.appendChild(dialog)
    confirmButton.addEventListener('click', () => {
      dialog.remove()
      document.body.insertAdjacentHTML('beforeend', '<button data-testid="unblock">Unblock @alice</button>')
    })

    await expect(pressBlockConfirmButton(confirmButton, 'alice')).resolves.toBe(true)
  })

  it.each(['alice', 'alice2'])('再描画後に @%s の確認だけが残ったら対象が同じときだけ完了を保留する', async (user) => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div role="dialog">Block @alice?<button>Block</button></div>'
    const button = findBlockConfirmButton('alice')!
    button.onclick = () => {
      document.body.innerHTML = `<div role="status">You blocked @alice</div><div role="dialog">Block @${user}?<button data-testid="confirmationSheetConfirm" disabled></button></div>`
    }
    const result = pressBlockConfirmButton(button, 'alice')
    await vi.runAllTimersAsync()
    await expect(result).resolves.toBe(user !== 'alice')
  })

  it('同じ投稿者のエラー画面に置き換わったら確認ボタンが消えていても失敗する', async () => {
    document.body.innerHTML = '<div role="dialog">Block @alice?<button>Block</button></div>'
    const button = findBlockConfirmButton('alice')!
    button.onclick = () => {
      document.body.innerHTML = '<div role="dialog">@alice<div role="alert">通信エラー</div></div>'
    }
    await expect(pressBlockConfirmButton(button, 'alice')).resolves.toBe(false)
  })

  it('対象名のない送信中の確認画面に置き換わっても完了にしない', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div role="dialog"><button>Block</button></div>'
    const button = findBlockConfirmButton('alice')!
    button.onclick = () => {
      document.body.innerHTML = '<div role="dialog"><button data-testid="confirmationSheetConfirm" disabled></button></div>'
    }
    const result = pressBlockConfirmButton(button, 'alice')
    await vi.runAllTimersAsync()
    await expect(result).resolves.toBe(false)
  })

  it('ボタンがdisabled化してもシートが残れば成功にしない', async () => {
    vi.useFakeTimers()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'alertdialog')
    const confirmButton = document.createElement('button')
    confirmButton.textContent = 'Block @alice'
    dialog.appendChild(confirmButton)
    document.body.appendChild(dialog)
    confirmButton.addEventListener('click', () => {
      confirmButton.disabled = true
    })

    const result = pressBlockConfirmButton(confirmButton, 'alice')
    await vi.advanceTimersByTimeAsync(2_100)
    await expect(result).resolves.toBe(false)
  })

  it('ボタンが差し替わっても押下時のシートが残れば成功にしない', async () => {
    vi.useFakeTimers()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'alertdialog')
    const confirmButton = document.createElement('button')
    confirmButton.textContent = 'Block @alice'
    dialog.appendChild(confirmButton)
    document.body.appendChild(dialog)
    confirmButton.addEventListener('click', () => {
      confirmButton.remove()
      const replacement = document.createElement('button')
      replacement.textContent = 'Block'
      replacement.disabled = true
      dialog.appendChild(replacement)
    })

    const result = pressBlockConfirmButton(confirmButton, 'alice')
    await vi.advanceTimersByTimeAsync(2_100)
    await expect(result).resolves.toBe(false)
  })

  it('シートが無い場合も確認ボタンが消えて失敗表示がなければ完了する', async () => {
    vi.useFakeTimers()
    const confirmButton = document.createElement('button')
    confirmButton.textContent = 'Block @alice'
    confirmButton.dataset.testid = 'confirmationSheetConfirm'
    document.body.appendChild(confirmButton)
    confirmButton.addEventListener('click', () => {
      confirmButton.remove()
    })

    const result = pressBlockConfirmButton(confirmButton, 'alice')
    await vi.runAllTimersAsync()
    await expect(result).resolves.toBe(true)
  })
})
