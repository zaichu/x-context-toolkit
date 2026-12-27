import type { BrowserContext } from '@playwright/test'
import { addUrl, listUrl } from './extension.ts'

type Layout = 'form' | 'separate' | 'missing-save' | 'login' | 'duplicate'

export async function mockX(context: BrowserContext, layout: Layout = 'form') {
  await context.route(/^https?:/, route => {
    const url = route.request().url()
    if (!url.startsWith('https://x.com/')) return route.abort()
    const body = layout === 'login' ? '<a data-testid="loginButton" href="/login">Login</a>'
      : url === addUrl || url === listUrl ? settings(layout)
      : timeline
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body })
  })
}

function settings(layout: Layout) {
  const input = '<input name="keyword">'
  const save = '<button type="button" data-testid="settingsDetailSave" disabled>保存</button>'
  const controls = layout === 'missing-save' ? input
    : layout === 'separate' ? `<section>${input}</section><footer>${save}</footer>`
    : `<form>${input}${save}</form>`

  return `
    <main></main>
    <template>${controls}</template>
    <script>
      const main = document.querySelector('main')
      const words = () => JSON.parse(localStorage.words || '[]')

      function showForm() {
        history.pushState(null, '', '/settings/add_muted_keyword')
        main.replaceChildren(document.querySelector('template').content.cloneNode(true))
        const input = main.querySelector('input')
        const save = main.querySelector('button')
        if (!save) return
        input.oninput = () => save.disabled = !input.value
        save.onclick = () => {
          localStorage.words = JSON.stringify([...words(), input.value])
          showList()
          if (${layout === 'duplicate'}) main.append(main.lastElementChild.cloneNode(true))
        }
      }

      function showList() {
        history.pushState(null, '', '/settings/muted_keywords')
        main.innerHTML = '<a href="/settings/add_muted_keyword">追加</a>'
        main.querySelector('a').onclick = event => {
          event.preventDefault()
          showForm()
        }
        for (const word of words()) {
          const row = document.createElement('div')
          row.role = 'link'
          row.innerHTML = '<span></span><button>ミュートを解除</button>'
          row.querySelector('span').textContent = word
          row.querySelector('button').onclick = () => {
            const dialog = document.createElement('dialog')
            dialog.innerHTML = '<button data-testid="confirmationSheetConfirm">ミュートを解除</button>'
            dialog.querySelector('button').onclick = () => {
              localStorage.words = JSON.stringify(words().filter(value => value !== word))
              dialog.remove()
              showList()
            }
            document.body.append(dialog)
            dialog.showModal()
          }
          main.append(row)
        }
      }

      location.pathname === '/settings/add_muted_keyword' ? showForm() : showList()
    </script>`
}

const timeline = `
  <main></main>
  <script>
    for (const author of ['alice', 'bob']) {
      const post = document.createElement('article')
      post.dataset.testid = 'tweet'
      post.innerHTML = '<div data-testid="User-Name"><a href="/' + author + '">@' + author + '</a></div>' +
        '<div><button data-testid="Grok">Grok</button></div><button data-testid="caret">その他</button>'
      post.querySelector('[data-testid="caret"]').onclick = () => {
        const block = document.createElement('button')
        block.dataset.testid = 'block'
        block.textContent = 'Block @' + author
        block.onclick = () => {
          block.remove()
          const dialog = document.createElement('dialog')
          dialog.innerHTML = 'Block @' + author + '?<button data-testid="confirmationSheetConfirm">Block</button>'
          dialog.querySelector('button').onclick = () => {
            localStorage.blocked = JSON.stringify([...JSON.parse(localStorage.blocked || '[]'), author])
            dialog.remove()
          }
          document.body.append(dialog)
          dialog.showModal()
        }
        document.body.append(block)
      }
      document.querySelector('main').append(post)
    }
  </script>`
