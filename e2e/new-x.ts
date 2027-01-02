import type { BrowserContext } from '@playwright/test'

export const markers = ['data-testid', 'data-slot', 'data-href', 'data-icon', 'use', 'id', 'class', 'aria-label'] as const
type Variant = typeof markers[number] | 'all' | 'wrap' | 'unwrap' | 'english' | 'wrong-menu' | 'wrong-dialog'
  | 'grok' | 'replace' | 'reject' | 'broken' | 'normal'

export async function mockNewX(context: BrowserContext, variant: Variant = 'normal') {
  const omit = ['all', 'wrap', 'unwrap'].includes(variant) ? markers : [variant]
  const en = variant === 'english'
  const trigger = (label: string) =>
    `<button type="button" class="x-button" aria-label="${label}" data-slot="xds-menu-trigger"
      aria-haspopup="menu" aria-expanded="false"><svg width="16" height="16"><use href="#icon-more-dots-hor"></use></svg></button>`
  const posts = ['taro_demo', 'hanako_demo', 'self_demo'].map((author, i) => {
    const path = `/${author}/status/${100 + i}`
    const more = trigger(en ? 'More' : 'もっと見る')
    const actions = variant === 'unwrap' ? more : `<div class="actions">${more}</div>`
    return `<li><div role="article" tabindex="0" data-href="${path}" aria-labelledby="_r_${i}_-author _r_${i}_-time">
      <a aria-hidden="true" href="${path}" tabindex="-1"></a>
      <article role="none">
        <div><a tabindex="-1" href="/${author}"><img alt="@${author}"></a>
          <div id="_r_${i}_-author"><a href="/${author}">${['太郎','花子','自分'][i]}</a>
          <a tabindex="-1" href="/${author}"><span>@${author}</span></a></div>
          <a id="_r_${i}_-time" href="${path}">${en ? '1h' : '1時間'}</a></div>
        ${variant === 'grok' ? '<div><button aria-haspopup="menu">Grok</button></div>' : ''}
        ${variant === 'wrap' ? `<div>${actions}</div>` : actions}
        <span id="_r_${i}_-text">本文</span>
        ${i === 0 ? `<div role="link" data-slot="embedded-tweet-frame" data-href="/hanako_demo/status/90">
          <article>@hanako_demo<div role="link"><article>@self_demo</article></div></article></div>
          <div><video></video>${trigger('設定')}</div>` : ''}
        <div ${i === 1 ? '' : `role="group" id="_r_${i}_-counts"`}>
          <div>${trigger('リポスト')}</div><button>説明</button>${trigger('共有')}
        </div>
      </article>
    </div></li>`
  }).join('')

  const body = `<!doctype html><body>
    <div data-app-frame-nav><nav><a aria-label="Profile" href="/self_demo"></a></nav>
      <button aria-haspopup="menu"><img alt="@self_demo"><span dir="ltr">@self_demo</span></button></div>
    <main><div>${trigger('もっと見る')}${trigger('もっと見る')}</div><ul>${posts}</ul></main>
    <div role="status">30件のポストを表示</div>
    <script>
    const mode = '${variant}'
    const omit = ${JSON.stringify(omit)}
    function strip(root) {
      for (const attr of omit) {
        if (attr === 'use') root.querySelectorAll('use').forEach(icon => icon.removeAttribute('href'))
        else root.querySelectorAll('[' + attr + ']').forEach(node => node.removeAttribute(attr))
      }
    }
    const frames = document.querySelectorAll('li > div')
    const main = document.querySelector('main')
    localStorage.events = '[]'
    function record(event) {
      localStorage.events = JSON.stringify([...JSON.parse(localStorage.events), event])
    }
    document.querySelectorAll('button').forEach(button => button.onclick = () => record('unexpected'))
    frames.forEach((frame, i) => {
      const author = frame.querySelector('span').textContent
      const caret = frame.querySelector('button.x-button')
      caret.id = '_r_trigger_' + i
      if (mode === 'broken') {
        frame.querySelectorAll('a').forEach(a => a.removeAttribute('href'))
        caret.removeAttribute('aria-haspopup')
      }
      caret.onclick = function openMenu() {
        record('open ' + author)
        const before = document.createElement('span')
        before.setAttribute('aria-hidden', 'true')
        before.setAttribute('data-base-ui-focus-guard', '')
        const after = before.cloneNode()
        caret.before(before)
        caret.after(after)
        main.setAttribute('data-base-ui-inert', '')
        document.body.style.overflow = 'hidden'
        caret.setAttribute('aria-expanded', 'true')
        const portal = document.createElement('div')
        portal.setAttribute('data-base-ui-portal', '')
        portal.innerHTML = '<div role="presentation"><div id="_r_menu_" role="menu" data-slot="xds-menu-content">' +
          '<div role="menuitem" tabindex="-1">' + author + 'さんをミュート</div>' +
          '<div role="menuitem" tabindex="-1" data-slot="xds-menu-item"><span><svg data-icon="icon-block"></svg></span><div>' +
          (${en} ? 'Block ' + author : author + 'さんをブロック') + '</div></div></div></div>'
        strip(portal)
        const menu = portal.querySelector('[role=menu]')
        if (menu.id) caret.setAttribute('aria-controls', menu.id)
        if (caret.id) menu.setAttribute('aria-labelledby', mode === 'wrong-menu' ? frames[1].querySelector('[aria-haspopup]').id : caret.id)
        document.body.append(portal)
        function close() {
          before.remove()
          after.remove()
          portal.remove()
          caret.onclick = openMenu
          caret.setAttribute('aria-expanded', 'false')
          caret.removeAttribute('aria-controls')
          main.removeAttribute('data-base-ui-inert')
          document.body.style.overflow = ''
        }
        caret.onclick = close
        menu.firstElementChild.onclick = () => record('mute')
        menu.lastElementChild.onclick = () => {
          record('item ' + author)
          close()
          if (mode === 'replace') frame.querySelector('article a[href*="/status/"]').href = '/taro_demo/status/999'
          const target = mode === 'wrong-dialog' ? '@hanako_demo' : author
          const dialog = document.createElement('div')
          dialog.role = ${en} ? 'alertdialog' : 'dialog'
          dialog.innerHTML = '<h2 id="_r_title_">' + (${en} ? 'Block ' + target + '?' : target + 'さんをブロックしますか？') +
            '</h2><p>' + author + '</p><button>${en ? 'Cancel' : 'キャンセル'}</button><button>${en ? 'Block' : 'ブロック'}</button>'
          strip(dialog)
          if (dialog.firstElementChild.id) dialog.setAttribute('aria-labelledby', dialog.firstElementChild.id)
          dialog.querySelector('button').onclick = () => {
            record('cancel')
            dialog.remove()
          }
          dialog.lastElementChild.onclick = () => {
            record('confirm ' + target)
            dialog.remove()
            if (mode === 'reject') setTimeout(() => document.body.insertAdjacentHTML('beforeend',
              '<section aria-live="polite"><div data-sonner-toast>ブロックできませんでした</div></section>'), 100)
          }
          document.body.append(dialog)
        }
      }
    })
    strip(document)
    </script>`

  await context.route(/^https?:/, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body }))
}
