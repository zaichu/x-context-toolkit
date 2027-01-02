import type { BrowserContext } from '@playwright/test'
import { addUrl, listUrl } from './extension.ts'

type Layout = 'form' | 'separate' | 'missing-save' | 'renamed-save' | 'list-error' | 'slow' | 'reject' | 'deferred' | 'new' | 'new-error' | 'invalid'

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
  const modern = ['new', 'new-error', 'invalid'].includes(layout)
  const controls = modern ? `<form aria-label="追加"><label for="x">キーワード</label>
    <input name="keyword" id="x" data-slot="xds-input">
    <button type="submit" disabled>${layout === 'new' ? 'Save' : '保存'}</button></form>`
    : layout === 'missing-save' ? input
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
        save.onclick = event => {
          event.preventDefault()
          localStorage.attempts = Number(localStorage.attempts || 0) + 1
          if ('${layout}' === 'invalid') {
            input.setAttribute('aria-invalid', 'true')
            return
          }
          if ('${layout}' === 'new-error') {
            showList()
            setTimeout(() => main.insertAdjacentHTML('beforeend',
              '<section aria-live="polite"><div data-sonner-toast>保存できませんでした</div></section>'), 100)
            return
          }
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
        main.innerHTML = ${modern} ? '<button>追加</button>' : '<a href="/settings/add_muted_keyword">追加</a>'
        main.firstElementChild.onclick = event => {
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
    for (const [author, count] of [['alice', 1], ['bob', 2], ['carol', 0]]) {
      const post = document.createElement('article')
      post.dataset.testid = 'tweet'
      const grok = '<div><button aria-label="Grok">Grok</button></div>'
      post.innerHTML = '<header><div data-testid="User-Name"><a href="/' + author + '">@' + author + '</a></div>' +
        (count ? grok : '') + '<div><button aria-label="その他">…</button></div></header>' +
        (count === 2 ? '<footer>' + grok + '</footer>' : '')
      const caret = post.querySelector('[aria-label="その他"]')
      if (mode === 'deferred') setTimeout(() => caret.dataset.testid = 'caret', 400)
      else caret.dataset.testid = 'caret'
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
      caret.onclick = () => {
        if (mode === 'slow') setTimeout(openMenu, 850)
        else openMenu()
      }
      document.querySelector('main').append(post)
    }
  </script>`
