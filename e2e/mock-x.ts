import type { BrowserContext } from '@playwright/test'
import { addUrl, listUrl } from './extension.ts'

type Layout = 'form' | 'separate' | 'missing-save' | 'renamed-save' | 'list-error' | 'slow' | 'reject' | 'rename' | 'deferred'

export async function mockX(context: BrowserContext, layout: Layout = 'form') {
  await context.route(/^https?:/, route => {
    const url = route.request().url()
    if (!url.startsWith('https://x.com/')) return route.abort()
    const body = url === addUrl || url === listUrl ? settings(layout) : timeline(layout)
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body })
  })
}

function settings(layout: Layout) {
  const input = '<input name="keyword">'
  const save = `<button type="button" data-testid="${layout === 'renamed-save' ? 'changed' : 'settingsDetailSave'}" disabled>保存</button>`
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
          localStorage.attempts = Number(localStorage.attempts || 0) + 1
          if ('${layout}' === 'list-error') {
            showList()
            main.insertAdjacentHTML('beforeend', '<div role="alert">保存できませんでした</div>')
            return
          }
          localStorage.words = JSON.stringify([...words(), input.value])
          showList()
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
          row.textContent = word
          main.append(row)
        }
      }

      location.pathname === '/settings/add_muted_keyword' ? showForm() : showList()
    </script>`
}

const timeline = (layout: Layout) => `
  <main></main>
  <script>
    const mode = '${layout}'
    for (const author of ['alice', 'bob']) {
      const post = document.createElement('article')
      post.dataset.testid = 'tweet'
      post.innerHTML = '<div data-testid="User-Name"><a href="/' + author + '">@' + author + '</a></div>' +
        '<div><button data-testid="Grok">Grok</button></div><button data-testid="caret">その他</button>'
      const grok = post.querySelector('button')
      if (mode === 'rename') grok.dataset.testid = 'renamed'
      if (mode === 'deferred') {
        grok.removeAttribute('data-testid')
        grok.textContent = '✦'
        setTimeout(() => grok.dataset.testid = 'Grok', 400)
      }
      function openMenu() {
        const block = document.createElement('button')
        block.dataset.testid = 'block'
        block.textContent = 'Block @' + author
        block.onclick = () => {
          block.remove()
          const dialog = document.createElement('dialog')
          dialog.innerHTML = 'Block @' + author + '?<button data-testid="confirmationSheetConfirm">Block</button>'
          dialog.querySelector('button').onclick = () => {
            dialog.remove()
            if (mode === 'reject') {
              setTimeout(() => {
                document.body.insertAdjacentHTML('afterbegin', '<div role="alert">この投稿者をブロックできませんでした。もう一度お試しください。</div>')
              }, 110)
              return
            }
            localStorage.blocked = JSON.stringify([...JSON.parse(localStorage.blocked || '[]'), author])
            const status = document.createElement('div')
            status.role = 'status'
            status.textContent = '@' + author + 'さんをブロックしました'
            document.body.prepend(status)
          }
          document.body.append(dialog)
          dialog.showModal()
        }
        document.body.append(block)
      }
      post.querySelector('[data-testid="caret"]').onclick = () => {
        if (mode === 'slow') setTimeout(openMenu, 850)
        else openMenu()
      }
      document.querySelector('main').append(post)
    }
  </script>`
