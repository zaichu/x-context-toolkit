import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  extractTweetAuthorUsername,
  getCurrentUsername,
  hasBlockButton,
  insertBlockButton,
  observeTweetArticles,
} from './blockButton'

const buildTweetArticle = (username: string, withCaret = true): HTMLElement => {
  const article = document.createElement('article')
  article.setAttribute('data-testid', 'tweet')
  article.innerHTML = `
    <div data-testid="Tweet-User-Avatar"><a href="/${username}" role="link">avatar</a></div>
    <div data-testid="User-Name">
      <a href="/${username}" role="link">表示名</a>
      <a href="/${username}" role="link">@${username}</a>
    </div>
    <div class="tweet-header-actions">
      <div class="grok-action-slot"><button aria-label="Grokのアクション" class="x-action-button x-round-button">Grok</button></div>
      <div>${withCaret ? '<button data-testid="caret" aria-label="More">...</button>' : ''}</div>
    </div>
    <div role="group">
      <div><button data-testid="reply">reply</button></div>
      <div><button data-testid="retweet">retweet</button></div>
      <div><button data-testid="like">like</button></div>
    </div>
  `
  return article
}

const showBlocked = (username: string) => {
  document.body.insertAdjacentHTML('beforeend', `<div role="status">@${username}さんをブロックしました</div>`)
}

const stubSendMessage = () => {
  const sendMessage = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('chrome', { runtime: { sendMessage } })
  return sendMessage
}

describe('extractTweetAuthorUsername', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('articleのアバターリンクから投稿者usernameを抽出する', () => {
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)

    expect(extractTweetAuthorUsername(article)).toBe('testuser')
  })

  it('引用ポストなど別articleのリンクは対象にしない', () => {
    const article = buildTweetArticle('outeruser')
    const quoted = buildTweetArticle('quoteduser')
    article.appendChild(quoted)
    document.body.appendChild(article)

    expect(extractTweetAuthorUsername(article)).toBe('outeruser')
    expect(extractTweetAuthorUsername(quoted)).toBe('quoteduser')
  })

  it('プロフィールリンクが見つからない場合はnullを返す', () => {
    const article = document.createElement('article')
    article.setAttribute('data-testid', 'tweet')
    document.body.appendChild(article)

    expect(extractTweetAuthorUsername(article)).toBeNull()
  })

  it('再描画中に投稿者リンクが食い違っていたら特定しない', () => {
    const article = buildTweetArticle('alice')
    article.querySelector('a')!.href = '/bob'
    expect(extractTweetAuthorUsername(article)).toBeNull()
  })
})

describe('getCurrentUsername', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('プロフィールリンクから自分のusernameを取得する', () => {
    document.body.innerHTML = '<a data-testid="AppTabBar_Profile_Link" href="/myself"></a>'
    expect(getCurrentUsername()).toBe('myself')
  })

  it('見つからない場合はnullを返す', () => {
    document.body.innerHTML = ''
    expect(getCurrentUsername()).toBeNull()
  })
})

describe('insertBlockButton / hasBlockButton', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('アクション列にブロックボタンを挿入する', () => {
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)

    const button = insertBlockButton(article)

    expect(button).not.toBeNull()
    expect(button?.classList.contains('block-button')).toBe(true)
    expect(button?.getAttribute('aria-label')).toBe('ブロック')
    expect(button?.getAttribute('title')).toBe('このユーザーをブロック')
    expect(button?.type).toBe('button')
    expect(button?.textContent).toBe('🚫')
    expect(hasBlockButton(article)).toBe(true)
  })

  it('二重挿入を防止する', () => {
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)

    insertBlockButton(article)
    const second = insertBlockButton(article)

    expect(second).toBeNull()
    expect(article.querySelectorAll('.block-button')).toHaveLength(1)
  })

  it('識別子がない場合は同じ投稿の見えるGrok候補が一つのときだけ使う', () => {
    const article = buildTweetArticle('alice')
    const other = document.createElement('button')
    other.textContent = 'Grok'
    article.querySelector('[role="group"] div')!.append(other)
    article.append(buildTweetArticle('bob'))
    document.body.append(article)
    expect(insertBlockButton(article)).toBeNull()
    other.hidden = true
    expect(insertBlockButton(article)).not.toBeNull()
  })

  it('アクション列が見つからない場合は挿入しない', () => {
    const article = document.createElement('article')
    article.setAttribute('data-testid', 'tweet')
    document.body.appendChild(article)

    expect(insertBlockButton(article)).toBeNull()
  })

  it('X既存のアクション列を大きく崩さないよう、他のアクションボタンと並んで挿入される', () => {
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)

    const button = insertBlockButton(article)!

    expect(button.closest('.tweet-header-actions')).not.toBeNull()
  })

  it('Grokボタンの左側に記事内で挿入される', () => {
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)

    const button = insertBlockButton(article)!

    const grokButton = article.querySelector('button[aria-label="Grokのアクション"]')!
    expect(article.contains(button)).toBe(true)
    expect(button.compareDocumentPosition(grokButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('挿入後もReactがGrok枠を外して再表示できる', () => {
    const article = document.createElement('article')
    document.body.appendChild(article)
    const onUncaughtError = vi.fn()
    const root = createRoot(article, { onUncaughtError })
    const render = (showGrok: boolean) => flushSync(() => root.render(
      createElement('header', null,
        showGrok && createElement('div', null, createElement('button', { 'aria-label': 'Grok' })),
        createElement('button', { 'data-testid': 'caret' }),
      ),
    ))
    try {
      render(true)
      const caret = article.querySelector('[data-testid="caret"]')!
      expect(insertBlockButton(article)).not.toBeNull()
      render(false)
      expect(onUncaughtError).not.toHaveBeenCalled()
      expect(article.contains(caret)).toBe(true)
      render(true)
      expect(article.querySelector('[aria-label="Grok"]')).not.toBeNull()
      expect(article.contains(caret)).toBe(true)
    } finally {
      root.unmount()
    }
  })

  it('元投稿のGrok枠に引用側のボタンしかなければ挿入を待つ', () => {
    const outer = buildTweetArticle('outer')
    const slot = outer.querySelector('.grok-action-slot')!
    slot.innerHTML = '<div data-testid="Grok"></div>'
    slot.append(buildTweetArticle('inner'))
    expect(insertBlockButton(outer)).toBeNull()
  })

  it('識別子がGrokのアイコンにあるときはボタンの外に置く', () => {
    const article = buildTweetArticle('alice')
    const grok = article.querySelector('button')!
    grok.innerHTML = '<span data-testid="Grok"></span>'
    expect(insertBlockButton(article)?.parentElement).toBe(grok.parentElement)
  })

  it('Grok領域がまだ生成されていない場合は下部アクション列へフォールバックしない', () => {
    const article = buildTweetArticle('testuser')
    article.querySelector('.tweet-header-actions')?.remove()
    document.body.appendChild(article)

    expect(insertBlockButton(article)).toBeNull()
    expect(article.querySelector('.block-button')).toBeNull()
  })
})

describe('ブロックボタンの状態別スタイル', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('処理中(processing)はidleと視覚的に区別できる', async () => {
    vi.useFakeTimers()
    stubSendMessage()

    const article = buildTweetArticle('testuser', false)
    document.body.appendChild(article)
    const button = insertBlockButton(article)!
    const idleOpacity = button.style.opacity
    const idleCursor = button.style.cursor

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    expect(button.style.opacity).not.toBe(idleOpacity)
    expect(button.style.cursor).not.toBe(idleCursor)

    await vi.runAllTimersAsync()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('完了(done)は🚫から✅に表示が変わり視覚的に区別できる', async () => {
    stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      const menuItem = document.createElement('div')
      menuItem.setAttribute('role', 'menuitem')
      menuItem.textContent = 'Block @testuser'
      document.body.appendChild(menuItem)

      const confirmButton = document.createElement('button')
      confirmButton.setAttribute('data-testid', 'confirmationSheetConfirm')
      confirmButton.textContent = 'Block @testuser'
      document.body.appendChild(confirmButton)

      confirmButton.addEventListener('click', () => {
        confirmButton.remove()
        showBlocked('testuser')
      })
    })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => {
      expect(button.textContent).toBe('✅')
    })

    vi.unstubAllGlobals()
  })
})

describe('observeTweetArticles', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('読み上げ名だけが後から付いても挿入する', async () => {
    const article = buildTweetArticle('alice')
    const grok = article.querySelector('button')!
    grok.removeAttribute('aria-label')
    grok.textContent = '✦'
    document.body.append(article)
    const observer = observeTweetArticles()
    try {
      expect(hasBlockButton(article)).toBe(false)
      grok.setAttribute('aria-label', 'Grok')
      await Promise.resolve()
      expect(hasBlockButton(article)).toBe(true)
    } finally {
      observer.disconnect()
    }
  })

  it('既存のarticleへ初期スキャンでボタンを挿入する', () => {
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)

    const observer = observeTweetArticles(document.body)

    expect(hasBlockButton(article)).toBe(true)
    observer.disconnect()
  })

  it('動的に追加されたarticleにもボタンを挿入する', async () => {
    const observer = observeTweetArticles(document.body)

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)

    await vi.waitFor(() => {
      expect(hasBlockButton(article)).toBe(true)
    })

    observer.disconnect()
  })

  it('一括追加も投稿内の複数の更新も各投稿を1回だけ調べ、ボタン追加を再処理しない', async () => {
    const observer = observeTweetArticles()
    const articles = [buildTweetArticle('user1'), buildTweetArticle('user2')]
    const searches = articles.map((article) => vi.spyOn(article, 'querySelector'))
    try {
      document.body.append(...articles)
      await new Promise((resolve) => setTimeout(resolve, 0))
      for (const [i, article] of articles.entries()) {
        const button = article.getElementsByClassName('block-button')[0]
        expect.soft(searches[i].mock.calls.filter(([selector]) => button.matches(selector))).toHaveLength(1)
        searches[i].mockClear()
        for (let j = 0; j < 5; j++) article.appendChild(document.createElement('span'))
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
      for (const search of searches) expect(search).toHaveBeenCalledOnce()
    } finally {
      observer.disconnect()
      vi.restoreAllMocks()
    }
  })

  it('article追加後にGrok領域が遅延生成されてもボタンを挿入する', async () => {
    const article = buildTweetArticle('testuser')
    const headerActions = article.querySelector('.tweet-header-actions')!
    headerActions.remove()
    document.body.appendChild(article)
    const observer = observeTweetArticles(document.body)

    article.prepend(headerActions)

    await vi.waitFor(() => expect(hasBlockButton(article)).toBe(true))
    observer.disconnect()
  })

  it('引用側が先に描画されても、後から追加された元投稿の操作欄にボタンを付ける', async () => {
    const outer = buildTweetArticle('outer')
    const inner = buildTweetArticle('inner')
    const actions = outer.querySelector('.tweet-header-actions')!
    actions.replaceWith(inner)
    document.body.append(outer)
    const observer = observeTweetArticles()
    try {
      expect(hasBlockButton(inner)).toBe(true)
      expect.soft(hasBlockButton(outer)).toBe(false)
      outer.append(actions)
      await Promise.resolve()
      expect(actions.querySelectorAll('.block-button')).toHaveLength(1)
      expect(inner.querySelectorAll('.block-button')).toHaveLength(1)
    } finally {
      observer.disconnect()
    }
  })

  it('複数articleそれぞれに1つずつボタンを挿入する（重複処理しない）', () => {
    const article1 = buildTweetArticle('user1')
    const article2 = buildTweetArticle('user2')
    document.body.appendChild(article1)
    document.body.appendChild(article2)

    const observer = observeTweetArticles(document.body)

    expect(article1.querySelectorAll('.block-button')).toHaveLength(1)
    expect(article2.querySelectorAll('.block-button')).toHaveLength(1)
    observer.disconnect()
  })
})

const clickAndWaitForFailure = async (button: HTMLButtonElement) => {
  vi.useFakeTimers()
  button.click()
  await vi.runAllTimersAsync()
  expect(button.disabled).toBe(false)
}

describe('ブロックボタンのクリック挙動', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  const appendGlobalMenuAndConfirm = (username: string) => {
    const menuItem = document.createElement('div')
    menuItem.setAttribute('role', 'menuitem')
    menuItem.textContent = `Block @${username}`
    document.body.appendChild(menuItem)

    const confirmButton = document.createElement('button')
    confirmButton.setAttribute('data-testid', 'confirmationSheetConfirm')
    confirmButton.textContent = `Block @${username}`
    menuItem.addEventListener('click', () => {
      document.body.appendChild(confirmButton)
      confirmButton.addEventListener('click', () => {
        confirmButton.remove()
        showBlocked(username)
      })
    })

    return { menuItem, confirmButton }
  }

  const appendMenuAndPersistentDialog = (
    article: HTMLElement,
    onConfirm?: (context: { confirmButton: HTMLButtonElement; dialog: HTMLDivElement }) => void,
  ) => {
    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      const menuItem = document.createElement('div')
      menuItem.setAttribute('role', 'menuitem')
      menuItem.textContent = 'Block @testuser'
      document.body.appendChild(menuItem)

      const dialog = document.createElement('div')
      dialog.setAttribute('role', 'alertdialog')
      const confirmButton = document.createElement('button')
      confirmButton.setAttribute('data-testid', 'confirmationSheetConfirm')
      confirmButton.textContent = 'Block @testuser'
      dialog.appendChild(confirmButton)
      menuItem.addEventListener('click', () => {
        document.body.appendChild(dialog)
      })
      if (onConfirm) {
        confirmButton.addEventListener('click', () => {
          onConfirm({ confirmButton, dialog })
        })
      }
    })
  }

  it('1クリックでcaretメニューを開き、block項目と確認ボタンを押して完了表示になる', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    const caretClickSpy = vi.fn()
    caretButton.addEventListener('click', () => {
      caretClickSpy()
      appendGlobalMenuAndConfirm('testuser')
    })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => {
      expect(button.textContent).toBe('✅')
    })

    expect(caretClickSpy).toHaveBeenCalledOnce()
    expect(button.disabled).toBe(true)
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('確認シートが描画される前に確定ボタンを押す', async () => {
    stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!
    let confirmedBeforePaint = false
    let painted = false
    const animationCallbacks: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      animationCallbacks.push(callback)
      return animationCallbacks.length
    })

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      const { menuItem, confirmButton } = appendGlobalMenuAndConfirm('testuser')
      menuItem.addEventListener('click', () => {
        confirmButton.addEventListener('click', () => {
          confirmedBeforePaint = !painted
        }, { once: true })
      }, { once: true })
    })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    animationCallbacks.forEach((callback) => callback(0))
    painted = true

    await vi.waitFor(() => expect(button.textContent).toBe('✅'))
    expect(confirmedBeforePaint).toBe(true)
  })

  it.each([40, 850])('公式メニューが%dms遅れても一度だけ確定する', async (delay) => {
    vi.useFakeTimers()
    const sendMessage = stubSendMessage()
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const confirm = vi.fn()
    article.querySelector('[data-testid="caret"]')!.addEventListener('click', () => {
      setTimeout(() => {
        appendGlobalMenuAndConfirm('testuser').confirmButton.addEventListener('click', confirm)
      }, delay)
    })
    insertBlockButton(article)!.click()
    await vi.runAllTimersAsync()
    expect(confirm).toHaveBeenCalledOnce()
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it.each(['メニュー', '確認'])('%sを待つ間に投稿者が変わったら先に進まない', async (stage) => {
    vi.useFakeTimers()
    stubSendMessage()
    const article = buildTweetArticle('alice')
    document.body.append(article)
    const click = vi.fn()
    const changeAuthor = () => {
      for (const link of article.querySelectorAll('a')) link.href = '/bob'
    }
    article.querySelector('[data-testid="caret"]')!.addEventListener('click', () => {
      setTimeout(() => {
        const { menuItem, confirmButton } = appendGlobalMenuAndConfirm('alice')
        if (stage === 'メニュー') {
          changeAuthor()
          menuItem.addEventListener('click', click)
        } else {
          menuItem.addEventListener('click', changeAuthor)
          confirmButton.addEventListener('click', click)
        }
      }, 100)
    })
    insertBlockButton(article)!.click()
    await vi.runAllTimersAsync()
    expect(click).not.toHaveBeenCalled()
  })

  it('確認ボタンがメニュー押下より遅れて出現しても待って押す', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      const menuItem = document.createElement('div')
      menuItem.setAttribute('role', 'menuitem')
      menuItem.textContent = 'Block @testuser'
      document.body.appendChild(menuItem)
      menuItem.addEventListener('click', () => {
        setTimeout(() => {
          const confirmButton = document.createElement('button')
          confirmButton.setAttribute('data-testid', 'confirmationSheetConfirm')
          confirmButton.textContent = 'Block @testuser'
          document.body.appendChild(confirmButton)
          confirmButton.addEventListener('click', () => {
            confirmButton.remove()
            showBlocked('testuser')
          })
        }, 10)
      }, { once: true })
    })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => expect(button.textContent).toBe('✅'))
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('メニュー押下後に確認ボタンが出ない場合は再操作可能に戻し通知する', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      const menuItem = document.createElement('div')
      menuItem.setAttribute('role', 'menuitem')
      menuItem.textContent = 'Block @testuser'
      document.body.appendChild(menuItem)
    })

    await clickAndWaitForFailure(button)

    expect(button.textContent).toBe('⚠️')
    expect(button.title).toContain('@testuser')
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it.each([0, 100])('別人の確認ダイアログが%dms後に出ても確定しない', async (delay) => {
    vi.useFakeTimers()
    const sendMessage = stubSendMessage()
    const article = buildTweetArticle('alice')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menuitem')
    menu.textContent = 'Block @alice'
    document.body.appendChild(menu)
    const confirm = vi.fn()
    const showDialog = () => {
      const dialog = document.createElement('div')
      dialog.setAttribute('role', 'alertdialog')
      dialog.innerHTML = 'Block @alice2? <button data-testid="confirmationSheetConfirm">Block</button>'
      dialog.querySelector('button')!.addEventListener('click', confirm)
      document.body.appendChild(dialog)
    }
    menu.addEventListener('click', () => {
      if (delay) setTimeout(showDialog, delay)
      else showDialog()
    })

    button.click()
    await vi.advanceTimersByTimeAsync(2200)

    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull()
    expect(confirm).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ action: 'notifyFailure' }))
  })

  it('別ユーザー向けのメニュー項目は操作しない', async () => {
    const sendMessage = stubSendMessage()

    const articleA = buildTweetArticle('userA')
    document.body.appendChild(articleA)
    const buttonA = insertBlockButton(articleA)!

    const caretButton = articleA.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      // userA向けのcaretを開いたのに、間違って別ユーザー向けの項目しか無い状況を再現する
      appendGlobalMenuAndConfirm('userB')
    })

    const wrongMenuClickSpy = vi.fn()
    document.addEventListener('click', (event) => {
      const target = event.target as HTMLElement
      if (target.getAttribute?.('role') === 'menuitem') {
        wrongMenuClickSpy(target.textContent)
      }
    })

    await clickAndWaitForFailure(buttonA)

    expect(wrongMenuClickSpy).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it('caretボタンが見つからない場合は再操作可能に戻し通知する', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser', false)
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => {
      expect(button.disabled).toBe(false)
    })

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it('block項目が見つからない場合は再操作可能に戻し通知する', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    await clickAndWaitForFailure(button)

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it('確認ボタンのクリック後にシートが閉じない場合は再操作可能に戻し通知する', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    appendMenuAndPersistentDialog(article)

    await clickAndWaitForFailure(button)

    expect(button.textContent).toBe('⚠️')
    expect(button.title).toContain('@testuser')
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it('確認ボタンが送信中にdisabled化してもシートが残れば成功にしない', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    appendMenuAndPersistentDialog(article, ({ confirmButton }) => {
      confirmButton.disabled = true
    })

    await clickAndWaitForFailure(button)

    expect(button.textContent).toBe('⚠️')
    expect(button.title).toContain('@testuser')
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it('確認ボタンがdisabledな別ボタンへ置き換わってもシートが残れば成功にしない', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    appendMenuAndPersistentDialog(article, ({ confirmButton, dialog }) => {
      confirmButton.remove()
      const replacement = document.createElement('button')
      replacement.textContent = 'Block'
      replacement.disabled = true
      dialog.appendChild(replacement)
      const error = document.createElement('div')
      error.textContent = '通信に失敗しました'
      dialog.appendChild(error)
    })

    await clickAndWaitForFailure(button)

    expect(button.textContent).toBe('⚠️')
    expect(button.title).toContain('@testuser')
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it('確認を閉じた後に英語の短縮形で失敗が出たら1回だけ通知し再試行できる', async () => {
    const sendMessage = stubSendMessage()
    const article = buildTweetArticle('testuser')
    document.body.append(article)
    const button = insertBlockButton(article)!
    appendMenuAndPersistentDialog(article, ({ dialog }) => {
      dialog.remove()
      setTimeout(() => {
        document.body.insertAdjacentHTML('beforeend', '<div role="alert">Couldn\'t block this user.</div>')
      }, 110)
    })

    await clickAndWaitForFailure(button)
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'notifyFailure' }))
  })

  it.each(['エラー', '再確認'])('同じ投稿者のシートが%s付きで再描画されたら通知し再試行できる', async (state) => {
    vi.useFakeTimers()
    const sendMessage = stubSendMessage()
    const article = buildTweetArticle('testuser')
    document.body.append(article)
    const button = insertBlockButton(article)!
    appendMenuAndPersistentDialog(article, ({ dialog }) => {
      const replacement = dialog.cloneNode(true) as HTMLElement
      replacement.prepend('Block @TestUser?')
      if (state === 'エラー') {
        replacement.insertAdjacentHTML('beforeend', '<div role="alert">通信エラー</div>')
        setTimeout(() => replacement.remove(), 200)
      }
      dialog.replaceWith(replacement)
    })

    button.click()
    await vi.advanceTimersByTimeAsync(3000)
    expect(button.disabled).toBe(false)
    expect(sendMessage).toHaveBeenCalledOnce()
  })

  it.each(['完了後', '確認中'])('%sに投稿者が変わったら前の結果を残さず操作できる', async (timing) => {
    vi.useFakeTimers()
    stubSendMessage()
    const article = buildTweetArticle('testuser')
    document.body.append(article)
    const observer = observeTweetArticles()
    try {
      const button = article.querySelector<HTMLButtonElement>('.block-button')!
      const idle = button.textContent
      const caret = vi.fn()
      article.querySelector('[data-testid="caret"]')!.addEventListener('click', caret)
      appendMenuAndPersistentDialog(article, ({ dialog }) => {
        setTimeout(() => {
          dialog.remove()
          showBlocked('testuser')
        }, 300)
      })
      button.click()
      await vi.advanceTimersByTimeAsync(timing === '完了後' ? 800 : 100)
      expect(button.disabled).toBe(true)
      for (const link of article.querySelectorAll('a')) link.href = '/nextuser'
      await vi.advanceTimersByTimeAsync(500)

      expect(button.disabled).toBe(false)
      expect(button.textContent).toBe(idle)
      button.click()
      expect(caret).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(3000)
    } finally {
      observer.disconnect()
    }
  })

  it('自分自身の投稿では操作しない', async () => {
    const sendMessage = stubSendMessage()

    const profileLink = document.createElement('a')
    profileLink.setAttribute('data-testid', 'AppTabBar_Profile_Link')
    profileLink.setAttribute('href', '/testuser')
    document.body.appendChild(profileLink)

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    const caretClickSpy = vi.fn()
    caretButton.addEventListener('click', caretClickSpy)

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => {
      expect(sendMessage).toHaveBeenCalled()
    })

    expect(caretClickSpy).not.toHaveBeenCalled()
    expect(button.disabled).toBe(false)
  })

  it('クリックのデフォルト動作と伝播を止め、ポストへ遷移させない', () => {
    stubSendMessage()

    const article = buildTweetArticle('testuser', false)
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const parentClickSpy = vi.fn()
    article.addEventListener('click', parentClickSpy)

    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault')
    button.dispatchEvent(event)

    expect(preventDefaultSpy).toHaveBeenCalled()
    expect(parentClickSpy).not.toHaveBeenCalled()
  })

  it('同じ投稿者の別投稿から操作しても一度だけ確定し、失敗後は再試行できる', async () => {
    vi.useFakeTimers()
    stubSendMessage()
    const first = buildTweetArticle('testuser')
    const second = buildTweetArticle('TestUser')
    document.body.append(first, second)
    const menu = document.createElement('button')
    menu.setAttribute('role', 'menuitem')
    menu.textContent = 'Block @testuser'
    const confirm = vi.fn()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'alertdialog')
    dialog.innerHTML = 'Block @testuser?<button>Block</button>'
    dialog.querySelector('button')!.onclick = confirm
    menu.addEventListener('click', () => {
      setTimeout(() => document.body.append(dialog), 300)
    }, { once: true })
    const open = vi.fn(() => document.body.append(menu))
    for (const article of [first, second]) {
      article.querySelector('[data-testid="caret"]')!.addEventListener('click', open)
    }

    insertBlockButton(first)!.click()
    await vi.advanceTimersByTimeAsync(180)
    const other = insertBlockButton(second)!
    other.click()
    await vi.advanceTimersByTimeAsync(3000)
    expect(confirm).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledOnce()
    other.click()
    expect(open).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(3000)
  })

  it('処理中の二重クリックは無視しcaretメニューを多重に開かない', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    const caretClickSpy = vi.fn()
    caretButton.addEventListener('click', () => {
      caretClickSpy()
      appendGlobalMenuAndConfirm('testuser')
    })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => {
      expect(button.textContent).toBe('✅')
    })

    expect(caretClickSpy).toHaveBeenCalledOnce()
    expect(sendMessage).not.toHaveBeenCalled()
  })
})

describe('ブロック失敗のその場表示', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('失敗時はその場で分かる表示になり再試行できる', async () => {
    stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    await clickAndWaitForFailure(button)

    expect(button.textContent).toBe('⚠️')
    expect(button.title).toContain('@testuser')
  })

  it('失敗後に再試行して成功できる', async () => {
    stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    await clickAndWaitForFailure(button)
    expect(button.textContent).toBe('⚠️')

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      const menuItem = document.createElement('div')
      menuItem.setAttribute('role', 'menuitem')
      menuItem.textContent = 'Block @testuser'
      document.body.appendChild(menuItem)

      const confirmButton = document.createElement('button')
      confirmButton.setAttribute('data-testid', 'confirmationSheetConfirm')
      confirmButton.textContent = 'Block @testuser'
      document.body.appendChild(confirmButton)

      confirmButton.addEventListener('click', () => {
        confirmButton.remove()
        showBlocked('testuser')
      })
    })

    button.click()
    await vi.runAllTimersAsync()
    expect(button.textContent).toBe('✅')
    expect(button.disabled).toBe(true)
  })

  it('投稿者を特定できない場合もその場で理由が分かる', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    article.querySelector('[data-testid="Tweet-User-Avatar"]')?.remove()
    article.querySelector('[data-testid="User-Name"]')?.remove()
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => expect(button.textContent).toBe('⚠️'))
    expect(button.title).toContain('特定できません')
    expect(button.disabled).toBe(false)
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })
})
