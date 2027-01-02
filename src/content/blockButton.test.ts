import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  extractTweetAuthorUsername,
  getCurrentUsername,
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

const appendMenuItem = (username: string) => {
  const menuItem = document.createElement('div')
  menuItem.setAttribute('role', 'menuitem')
  menuItem.textContent = `Block @${username}`
  document.body.appendChild(menuItem)
  return menuItem
}

const createConfirmButton = (username: string) => {
  const confirmButton = document.createElement('button')
  confirmButton.dataset.testid = 'confirmationSheetConfirm'
  confirmButton.textContent = `Block @${username}`
  confirmButton.addEventListener('click', () => {
    confirmButton.remove()
    showBlocked(username)
  })
  return confirmButton
}

const appendGlobalMenuAndConfirm = (username: string) => {
  const menuItem = appendMenuItem(username)
  const confirmButton = createConfirmButton(username)
  menuItem.addEventListener('click', () => document.body.append(confirmButton))
  return { menuItem, confirmButton }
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

describe('insertBlockButton', () => {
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
    expect(button?.closest('article')).toBe(article)
    expect(article.querySelectorAll('.block-button')).toHaveLength(1)
  })

  it.each([
    ['0個', []],
    ['1個', ['Grok']],
    ['2個', ['Grok', 'Grok']],
    ['名前違い', ['AIアシスタント']],
  ] as const)('Grokが%sでも「…」の直前に1つだけ挿入する', (_, labels) => {
    const article = buildTweetArticle('alice')
    const slot = article.querySelector('.grok-action-slot')!
    slot.replaceChildren()
    for (const [i, label] of labels.entries()) {
      const action = document.createElement('button')
      action.textContent = label
      const parent = i === 0 ? slot : article.querySelector('[role="group"]')!
      parent.append(action)
    }
    document.body.append(article)
    const caret = article.querySelector('[data-testid="caret"]')!
    const button = insertBlockButton(article)
    expect(button).not.toBeNull()
    expect(caret.previousElementSibling).toBe(button)
    expect(insertBlockButton(article)).toBeNull()
    expect(article.querySelectorAll('.block-button')).toHaveLength(1)
  })

  it('引用投稿にしか「…」がない場合は元投稿に挿入しない', () => {
    const outer = buildTweetArticle('outer', false)
    const inner = buildTweetArticle('inner')
    outer.append(inner)
    expect(insertBlockButton(outer)).toBeNull()
    expect(inner.querySelector('.block-button')).toBeNull()
  })

  it('挿入後もReactが「…」の枠を外して再表示できる', () => {
    const article = document.createElement('article')
    document.body.appendChild(article)
    article.dataset.testid = 'tweet'
    const onUncaughtError = vi.fn()
    const root = createRoot(article, { onUncaughtError })
    const render = (showCaret: boolean) => flushSync(() => root.render(
      createElement('header', null,
        createElement('div', { 'data-testid': 'User-Name' }, createElement('a', { href: '/taro_demo' })),
        createElement('div', null, createElement('button', { 'aria-label': 'Grok' })),
        showCaret && createElement('div', null, createElement('button', { 'data-testid': 'caret' })),
      ),
    ))
    try {
      render(true)
      const caret = article.querySelector('[data-testid="caret"]')!
      const parent = caret.parentElement
      expect(insertBlockButton(article)).not.toBeNull()
      expect(caret.parentElement).toBe(parent)
      render(false)
      expect(onUncaughtError).not.toHaveBeenCalled()
      expect(article.contains(caret)).toBe(false)
      expect(article.querySelector('.block-button')).toBeNull()
      render(true)
      expect(insertBlockButton(article)).not.toBeNull()
      expect(article.querySelectorAll('.block-button')).toHaveLength(1)
    } finally {
      root.unmount()
    }
  })
})

describe('ブロックボタンの状態別スタイル', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('処理中(processing)はidleと視覚的に区別できる', async () => {
    vi.useFakeTimers()
    stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!
    const idleOpacity = button.style.opacity
    const idleCursor = button.style.cursor

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    expect(button.style.opacity).not.toBe(idleOpacity)
    expect(button.style.cursor).not.toBe(idleCursor)

    await vi.runAllTimersAsync()
  })

  it('完了(done)は🚫から✅に表示が変わり視覚的に区別できる', async () => {
    vi.useFakeTimers()
    stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      appendGlobalMenuAndConfirm('testuser')
    })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.runAllTimersAsync()
    expect(button.textContent).toBe('✅')
  })
})

describe('observeTweetArticles', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('Reactが操作枠を残して「…」を描き直しても、その直前だけにボタンを置く', async () => {
    const article = document.createElement('article')
    article.dataset.testid = 'tweet'
    document.body.append(article)
    const root = createRoot(article)
    const render = (side: 'left' | 'right' | null) => flushSync(() => root.render(
      createElement('header', null,
        createElement('div', { 'data-testid': 'User-Name' }, createElement('a', { href: '/taro_demo' })),
        ['left', 'right'].map(key =>
          createElement('div', { key }, side === key && createElement('button', { 'data-testid': 'caret' })),
        ),
      ),
    ))
    render('left')
    const observer = observeTweetArticles()
    try {
      const button = article.querySelector('.block-button')!
      render('right')
      await Promise.resolve()
      expect(article.querySelectorAll('.block-button')).toHaveLength(1)
      expect(article.querySelector('[data-testid="caret"]')!.previousElementSibling).toBe(button)

      render(null)
      await Promise.resolve()
      expect(article.querySelector('.block-button')).toBeNull()

      render('left')
      await Promise.resolve()
      expect(article.querySelectorAll('.block-button')).toHaveLength(1)
      expect(article.querySelector('[data-testid="caret"]')!.previousElementSibling)
        .toBe(article.querySelector('.block-button'))
    } finally {
      observer.disconnect()
      root.unmount()
    }
  })

  it('「…」の識別子だけが後から付いても挿入する', async () => {
    const article = buildTweetArticle('alice')
    const caret = article.querySelector('[data-testid="caret"]')!
    caret.removeAttribute('data-testid')
    document.body.append(article)
    const observer = observeTweetArticles()
    try {
      expect(article.querySelector('.block-button')).toBeNull()
      caret.setAttribute('data-testid', 'caret')
      await Promise.resolve()
      expect(article.querySelectorAll('.block-button')).toHaveLength(1)
    } finally {
      observer.disconnect()
    }
  })

  it('既存のarticleへ初期スキャンでボタンを挿入する', () => {
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)

    const observer = observeTweetArticles(document.body)

    expect(article.querySelectorAll('.block-button')).toHaveLength(1)
    observer.disconnect()
  })

  it('動的に追加されたarticleにもボタンを挿入する', async () => {
    const observer = observeTweetArticles(document.body)

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)

    await vi.waitFor(() => expect(article.querySelectorAll('.block-button')).toHaveLength(1))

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

  it('投稿に「…」が遅れて現れたらその直前に挿入する', async () => {
    const article = buildTweetArticle('testuser')
    const caret = article.querySelector('[data-testid="caret"]')!
    const parent = caret.parentElement!
    caret.remove()
    document.body.appendChild(article)
    const observer = observeTweetArticles(document.body)

    try {
      expect(article.querySelector('.block-button')).toBeNull()
      parent.append(caret)
      await Promise.resolve()
      expect(caret.previousElementSibling).toBe(article.querySelector('.block-button'))
      expect(article.querySelectorAll('.block-button')).toHaveLength(1)
    } finally {
      observer.disconnect()
    }
  })

  it('引用側が先に描画されても、後から追加された元投稿の操作欄にボタンを付ける', async () => {
    const outer = buildTweetArticle('outer')
    const inner = buildTweetArticle('inner')
    const actions = outer.querySelector('.tweet-header-actions')!
    actions.replaceWith(inner)
    document.body.append(outer)
    const observer = observeTweetArticles()
    try {
      expect(inner.querySelectorAll('.block-button')).toHaveLength(1)
      expect(outer.querySelectorAll('.block-button')).toHaveLength(1)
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

  const appendMenuAndPersistentDialog = (
    article: HTMLElement,
    onConfirm: (context: { confirmButton: HTMLButtonElement; dialog: HTMLDivElement }) => void,
  ) => {
    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      const menuItem = appendMenuItem('testuser')

      const dialog = document.createElement('div')
      dialog.setAttribute('role', 'alertdialog')
      const confirmButton = document.createElement('button')
      confirmButton.setAttribute('data-testid', 'confirmationSheetConfirm')
      confirmButton.textContent = 'Block @testuser'
      dialog.appendChild(confirmButton)
      menuItem.addEventListener('click', () => {
        document.body.appendChild(dialog)
      })
      confirmButton.addEventListener('click', () => onConfirm({ confirmButton, dialog }))
    })
  }

  it.each([1, 2])('%d回クリックしてもメニューと確認を一度だけ押して完了する', async count => {
    vi.useFakeTimers()
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    const clicks: string[] = []
    caretButton.addEventListener('click', () => {
      clicks.push('caret')
      const { menuItem, confirmButton } = appendGlobalMenuAndConfirm('testuser')
      menuItem.addEventListener('click', () => clicks.push('block'))
      confirmButton.addEventListener('click', () => clicks.push('confirm'))
    })

    for (let i = 0; i < count; i++) {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    }
    await vi.runAllTimersAsync()
    expect(button.textContent).toBe('✅')
    expect(clicks).toEqual(['caret', 'block', 'confirm'])
    expect(button.disabled).toBe(true)
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('確認シートが描画される前に確定ボタンを押す', async () => {
    vi.useFakeTimers()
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
      const { confirmButton } = appendGlobalMenuAndConfirm('testuser')
      confirmButton.addEventListener('click', () => {
        confirmedBeforePaint = !painted
      })
    })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    animationCallbacks.forEach((callback) => callback(0))
    painted = true

    await vi.runAllTimersAsync()
    expect(button.textContent).toBe('✅')
    expect(confirmedBeforePaint).toBe(true)
  })

  it.each(['維持', '一時削除'])('メニュー待ちに「…」が消えても同じ投稿者の状態を引き継ぐ（投稿者リンクを%s）', async (links) => {
    vi.useFakeTimers()
    const sendMessage = stubSendMessage()
    const article = buildTweetArticle('alice')
    document.body.append(article)
    const observer = observeTweetArticles()
    const button = () => article.querySelector<HTMLButtonElement>('.block-button')!
    const redraw = async (nextAuthor = 'alice') => {
      const caret = article.querySelector('[data-testid="caret"]')!
      const parent = caret.parentElement!
      caret.remove()
      if (links === '一時削除') {
        for (const link of article.querySelectorAll('a')) link.removeAttribute('href')
      }
      await Promise.resolve()
      expect(button()).toBeNull()
      for (const link of article.querySelectorAll('a')) link.href = '/' + nextAuthor
      parent.append(caret.cloneNode(true))
      await Promise.resolve()
      expect(article.querySelectorAll('.block-button')).toHaveLength(1)
    }
    try {
      const idle = button().textContent
      button().click()
      await redraw()
      expect(button().disabled).toBe(true)

      const confirm = vi.fn()
      appendGlobalMenuAndConfirm('alice').confirmButton.addEventListener('click', confirm)
      await vi.runAllTimersAsync()
      expect(confirm).toHaveBeenCalledOnce()
      expect(sendMessage).not.toHaveBeenCalled()
      const done = button().textContent
      expect(done).not.toBe(idle)

      await redraw()
      expect(button().disabled).toBe(true)
      expect(button().textContent).toBe(done)

      await redraw('bob')
      expect(button().disabled).toBe(false)
      expect(button().textContent).toBe(idle)
    } finally {
      observer.disconnect()
    }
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

  it.each([
    ['メニュー', '別人'],
    ['メニュー', '不明'],
    ['確認', '別人'],
    ['確認', '不明'],
  ])('%sを待つ間に投稿者が%sになったら先に進まない', async (stage, state) => {
    vi.useFakeTimers()
    stubSendMessage()
    const article = buildTweetArticle('alice')
    document.body.append(article)
    const click = vi.fn()
    const changeAuthor = () => {
      for (const link of article.querySelectorAll('a')) {
        if (state === '不明') link.removeAttribute('href')
        else link.href = '/bob'
      }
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
    vi.useFakeTimers()
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      const menuItem = appendMenuItem('testuser')
      menuItem.addEventListener('click', () => {
        setTimeout(() => document.body.append(createConfirmButton('testuser')), 10)
      }, { once: true })
    })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.runAllTimersAsync()
    expect(button.textContent).toBe('✅')
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('メニュー押下後に確認ボタンが出ない場合は再操作可能に戻し通知する', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!

    const caretButton = article.querySelector('[data-testid="caret"]') as HTMLButtonElement
    const click = vi.fn()
    caretButton.addEventListener('click', () => {
      appendMenuItem('testuser').addEventListener('click', click)
    })

    await clickAndWaitForFailure(button)

    expect(click).toHaveBeenCalledOnce()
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
    const menu = appendMenuItem('alice')
    menu.remove()
    article.querySelector('[data-testid="caret"]')!.addEventListener('click', () => document.body.append(menu))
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

  it.each(['メニュー', '確認'])('%sの直前にログイン先が変わったら中断する', async stage => {
    const notify = stubSendMessage()
    const article = buildTweetArticle('taro_demo')
    document.body.innerHTML = '<nav><a href="/self_demo"></a></nav><button aria-haspopup="menu">@self_demo</button>'
    document.body.append(article)
    const switchAccount = () => {
      document.querySelector('nav a')!.setAttribute('href', '/other_demo')
      document.querySelector('[aria-haspopup]')!.textContent = '@other_demo'
    }
    const choose = vi.fn()
    const confirm = vi.fn()
    article.querySelector('[data-testid="caret"]')!.addEventListener('click', () => {
      const action = appendGlobalMenuAndConfirm('taro_demo')
      action.menuItem.addEventListener('click', choose)
      action.confirmButton.addEventListener('click', confirm)
      if (stage === 'メニュー') switchAccount()
      else action.menuItem.addEventListener('click', switchAccount)
    })
    await clickAndWaitForFailure(insertBlockButton(article)!)
    expect(choose).toHaveBeenCalledTimes(stage === 'メニュー' ? 0 : 1)
    expect(confirm).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledOnce()
  })

  it.each([1, 2])('新しい確認が%d件なら一意に特定できた画面だけをキャンセルする', async count => {
    const notify = stubSendMessage()
    const article = buildTweetArticle('taro_demo')
    const cancel = vi.fn()
    const confirm = vi.fn()
    const open = () => {
      const dialog = document.createElement('div')
      dialog.role = 'alertdialog'
      dialog.innerHTML = 'Block @hanako_demo?<button>Cancel</button><button>Block</button>'
      dialog.querySelector('button')!.onclick = () => {
        cancel()
        dialog.remove()
      }
      dialog.lastElementChild!.addEventListener('click', confirm)
      document.body.append(dialog)
      return dialog
    }
    const previous = open()
    document.body.append(article)
    article.querySelector('[data-testid="caret"]')!.addEventListener('click', () => {
      appendMenuItem('taro_demo').onclick = () => {
        for (let i = 0; i < count; i++) open()
      }
    })
    await clickAndWaitForFailure(insertBlockButton(article)!)
    expect(previous.isConnected).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(count === 1 ? 1 : 0)
    expect(confirm).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledOnce()
  })

  it.each(['新規', '枠を再利用'])('待機中に別操作で開いた確認は確定もキャンセルもしない（%s）', async mode => {
    vi.useFakeTimers()
    const notify = stubSendMessage()
    const article = buildTweetArticle('taro_demo')
    document.body.append(article)
    const dialog = document.createElement('div')
    dialog.role = 'dialog'
    const select = vi.fn(() => {
      if (mode === '枠を再利用') document.body.append(dialog)
    })
    article.querySelector('[data-testid="caret"]')!.addEventListener('click', () => {
      appendMenuItem('taro_demo').onclick = select
    })
    insertBlockButton(article)!.click()
    await vi.advanceTimersByTimeAsync(100)
    expect(select).toHaveBeenCalledOnce()
    dialog.innerHTML = 'Block @hanako_demo?<button>Cancel</button><button>Block</button>'
    const click = vi.fn()
    dialog.addEventListener('click', click)
    if (!dialog.isConnected) document.body.append(dialog)
    await vi.runAllTimersAsync()
    expect(click).not.toHaveBeenCalled()
    expect(dialog.isConnected).toBe(true)
    expect(notify).toHaveBeenCalledOnce()
  })

  it('別ユーザー向けのメニュー項目は操作しない', async () => {
    const sendMessage = stubSendMessage()

    const articleA = buildTweetArticle('userA')
    document.body.appendChild(articleA)
    const buttonA = insertBlockButton(articleA)!

    const open = vi.fn()
    const wrongMenuClickSpy = vi.fn()
    const caretButton = articleA.querySelector('[data-testid="caret"]') as HTMLButtonElement
    caretButton.addEventListener('click', () => {
      open()
      appendMenuItem('userB').addEventListener('click', wrongMenuClickSpy)
    })

    await clickAndWaitForFailure(buttonA)

    expect(open).toHaveBeenCalledOnce()
    expect(wrongMenuClickSpy).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it('caretボタンが見つからない場合は再操作可能に戻し通知する', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!
    article.querySelector('[data-testid="caret"]')!.remove()

    await clickAndWaitForFailure(button)

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it('block項目が見つからない場合は再操作可能に戻し通知する', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!
    const open = vi.fn()
    article.querySelector('[data-testid="caret"]')!.addEventListener('click', open)

    await clickAndWaitForFailure(button)
    expect(open).toHaveBeenCalledOnce()
    expect(button.textContent).toBe('⚠️')
    expect(button.title).toContain('@testuser')
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })

  it.each(['残る', '無効になる', '無効な別ボタンに替わる'])('確認ボタンが%s場合にシートが残れば失敗する', async state => {
    const sendMessage = stubSendMessage()
    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!
    const confirm = vi.fn()
    appendMenuAndPersistentDialog(article, ({ confirmButton, dialog }) => {
      confirm()
      if (state === '無効になる') confirmButton.disabled = true
      if (state === '無効な別ボタンに替わる') {
        confirmButton.remove()
        dialog.insertAdjacentHTML('beforeend', '<button disabled>Block</button><div>通信に失敗しました</div>')
      }
    })

    await clickAndWaitForFailure(button)
    expect(confirm).toHaveBeenCalledOnce()
    expect(button.textContent).toBe('⚠️')
    expect(button.title).toContain('@testuser')
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'notifyFailure' }))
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

  it('古い投稿者リンクの削除で別の投稿者が確定したら再び操作できる', async () => {
    vi.useFakeTimers()
    const article = buildTweetArticle('alice')
    document.body.append(article)
    const observer = observeTweetArticles()
    try {
      const button = article.querySelector<HTMLButtonElement>('.block-button')!
      const idle = button.textContent
      const caret = article.querySelector('[data-testid="caret"]')!
      caret.addEventListener('click', () => appendGlobalMenuAndConfirm('alice'), { once: true })
      button.click()
      await vi.runAllTimersAsync()
      const done = button.textContent
      expect(done).not.toBe(idle)

      article.querySelector<HTMLAnchorElement>('[data-testid="Tweet-User-Avatar"] a')!.href = '/bob'
      await Promise.resolve()
      expect(button.disabled).toBe(true)
      expect(button.textContent).toBe(done)

      article.querySelector('[data-testid="User-Name"]')!.remove()
      await Promise.resolve()
      expect(button.disabled).toBe(false)
      expect(button.textContent).toBe(idle)

      const confirm = vi.fn()
      caret.addEventListener('click', () => {
        appendGlobalMenuAndConfirm('bob').confirmButton.addEventListener('click', confirm)
      })
      button.click()
      await vi.runAllTimersAsync()
      expect(confirm).toHaveBeenCalledOnce()
    } finally {
      observer.disconnect()
    }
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

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!
    article.querySelector('[data-testid="caret"]')!.remove()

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
})

describe('ブロック失敗のその場表示', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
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
      appendGlobalMenuAndConfirm('testuser')
    })

    button.click()
    await vi.runAllTimersAsync()
    expect(button.textContent).toBe('✅')
    expect(button.disabled).toBe(true)
  })

  it('投稿者を特定できない場合もその場で理由が分かる', async () => {
    const sendMessage = stubSendMessage()

    const article = buildTweetArticle('testuser')
    document.body.appendChild(article)
    const button = insertBlockButton(article)!
    article.querySelector('[data-testid="Tweet-User-Avatar"]')?.remove()
    article.querySelector('[data-testid="User-Name"]')?.remove()

    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => expect(button.textContent).toBe('⚠️'))
    expect(button.title).toContain('特定できません')
    expect(button.disabled).toBe(false)
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'notifyFailure' })
    )
  })
})

describe('投稿のリンクとメニューの位置', () => {
  const post = (content: string) => {
    const frame = document.createElement('div')
    frame.role = 'article'
    frame.innerHTML = `
      <a aria-hidden="true" href="/taro_demo/status/100"></a>
      <article role="none">
        <div><a href="/taro_demo">@taro_demo</a><a href="/taro_demo/status/100">1時間</a></div>
        ${content}
      </article>`
    return frame
  }
  const trigger = '<button aria-haspopup="menu"></button>'

  afterEach(() => {
    document.body.replaceChildren()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('日時とプロフィールが一致する間だけ表示し、投稿の入れ替えに追従する', async () => {
    const frame = post(trigger)
    document.body.append(frame)
    const observer = observeTweetArticles()
    try {
      const time = frame.querySelector<HTMLAnchorElement>('article a:last-child')!
      const profile = frame.querySelector<HTMLAnchorElement>('article a:first-child')!
      expect(frame.querySelector('.block-button')).not.toBeNull()
      time.href = '/hanako_demo/status/101'
      await Promise.resolve()
      expect(frame.querySelector('.block-button')).toBeNull()
      profile.href = '/hanako_demo'
      profile.textContent = '@hanako_demo'
      await Promise.resolve()
      expect(frame.querySelectorAll('.block-button')).toHaveLength(1)
      time.remove()
      await Promise.resolve()
      expect(frame.querySelector('.block-button')).toBeNull()
    } finally {
      observer.disconnect()
    }
  })

  it.each([
    `<span>本文</span>${trigger}`,
    `<div role="link"><article>${trigger}</article></div>`,
    `<div><video></video>${trigger}</div>`,
    `<div role="group">${trigger}</div>`,
    `<div><div>${trigger}</div>${trigger}</div>`,
  ])('「…」がなければ後続のメニューには付けない %s', content => {
    const frame = post(content)
    document.body.append(frame)
    expect(insertBlockButton(frame)).toBeNull()
  })

  it('別の枠にあるGrokを飛ばし、「…」を区別できなければ表示しない', () => {
    const frame = post(`<div><button aria-haspopup="menu">Grok</button></div>
      <div><button aria-haspopup="menu"><svg><use href="#icon-more-dots-hor"></use></svg></button></div>本文`)
    document.body.append(frame)
    const more = frame.querySelector('svg')!.parentElement!
    const button = insertBlockButton(frame)
    expect(button).not.toBeNull()
    expect(more.previousElementSibling).toBe(button)
    frame.querySelector('use')!.removeAttribute('href')
    insertBlockButton(frame)
    expect(frame.querySelector('.block-button')).toBeNull()
  })

  it('既に開いていた同じ相手の項目には触れない', async () => {
    const notify = stubSendMessage()
    const frame = buildTweetArticle('taro_demo')
    document.body.append(frame)
    const click = vi.fn()
    appendMenuItem('taro_demo').addEventListener('click', click)
    await clickAndWaitForFailure(insertBlockButton(frame)!)
    expect(click).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledOnce()
  })

  it('空のページ・読み込み中・本人の投稿だけの間は知らせない', async () => {
    vi.useFakeTimers()
    const notify = stubSendMessage()
    const observer = observeTweetArticles()
    try {
      await vi.advanceTimersByTimeAsync(5000)
      document.body.setAttribute('aria-busy', 'true')
      document.body.append(post('本文'), post('本文'))
      await vi.advanceTimersByTimeAsync(5000)
      document.body.insertAdjacentHTML('afterbegin', `
        <nav><a href="/taro_demo"></a></nav>
        <button aria-haspopup="menu"><span>@taro_demo</span></button>`)
      document.body.removeAttribute('aria-busy')
      await vi.advanceTimersByTimeAsync(5000)
      expect(notify).not.toHaveBeenCalled()
    } finally {
      observer.disconnect()
      document.body.removeAttribute('aria-busy')
    }
  })

  const appendPosts = (list: HTMLUListElement) => {
    for (let i = 0; i < 2; i++) {
      const row = document.createElement('li')
      row.append(post('本文'))
      list.append(row)
    }
  }

  it.each([
    '<main><ul></ul><div role="progressbar"></div></main>',
    '<div role="feed"><ul></ul><section aria-label="さらに投稿を読み込む"><div role="progressbar"></div></section></div>',
  ])('一覧の直後やフィード内のフッターに進捗が出ている間は知らせない %s', async html => {
    vi.useFakeTimers()
    const notify = stubSendMessage()
    document.body.innerHTML = html
    appendPosts(document.querySelector('ul')!)
    const observer = observeTweetArticles()
    try {
      await vi.advanceTimersByTimeAsync(5000)
      expect(notify).not.toHaveBeenCalled()
    } finally {
      observer.disconnect()
    }
  })

  it('一覧の進捗が消えたら同じmain内の別パネルやサイドバーが読み込み中でも一度だけ知らせる', async () => {
    vi.useFakeTimers()
    const notify = stubSendMessage()
    document.body.innerHTML = `<aside><div role="progressbar"></div></aside>
      <main>
        <ul></ul>
        <div role="progressbar"></div><div hidden role="progressbar"></div>
        <section><div role="progressbar"></div></section>
      </main>`
    appendPosts(document.querySelector('ul')!)
    const observer = observeTweetArticles()
    try {
      await vi.advanceTimersByTimeAsync(5000)
      expect(notify).not.toHaveBeenCalled()
      document.querySelector<HTMLElement>('main > div')!.style.display = 'none'
      document.querySelector('article')!.insertAdjacentHTML('beforeend', '<video></video><div role="progressbar"></div>')
      await vi.advanceTimersByTimeAsync(5000)
      expect(notify).toHaveBeenCalledOnce()
      appendPosts(document.querySelector('ul')!)
      await vi.advanceTimersByTimeAsync(5000)
      expect(notify).toHaveBeenCalledOnce()
    } finally {
      observer.disconnect()
    }
  })
})
