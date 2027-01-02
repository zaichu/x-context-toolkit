// @vitest-environment-options {"url":"https://x.com/"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { screenStructure } from './screenStructure'

const post = `<article role="article" aria-labelledby="secret-name secret-time" data-testid="tweet">
  <a id="secret-name" href="/secret_user">@secret_user</a>
  <a id="secret-time" href="/secret_user/status/87654321">secret-time</a>
  <input class="secret-class" value="secret-value" aria-label="secret-label" data-secret="secret-attr">
  <secret-tag data-testid="UserAvatar-Container-secret_user" data-slot="secret-slot1" role="secret role"></secret-tag>
</article>`

beforeEach(() => {
  vi.stubGlobal('chrome', { runtime: { getManifest: () => ({ version: '1.0.28' }) }, i18n: { getUILanguage: () => 'ja' } })
  document.body.innerHTML = post.repeat(2)
})

afterEach(() => {
  document.head.querySelector('base')?.remove()
  document.documentElement.removeAttribute('lang')
  document.body.replaceChildren()
  history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

it.each([['en-US', 'en-US'], ['zh-tw', 'zh-TW'], ['Zzz-Qqq', 'ja'], ['xyz', 'ja']])(
  '表示言語 %s は既知のコードだけを残し、それ以外はブラウザーの言語を使う', (lang, expected) => {
    document.documentElement.lang = lang
    expect(screenStructure()).toContain(`lang=${expected}\n`)
  },
)

it('同一文書内のSVG参照先を切り替えると対応する匿名記号も変わる', () => {
  document.body.insertAdjacentHTML('beforeend', '<a href="/secret"></a>')
  document.body.insertAdjacentHTML('afterbegin', `<nav><svg>
    <path id="secret-first"/><path id="secret-second"/><use href="#secret-second"/>
  </svg><a href="https://example.invalid/#secret-first"></a></nav>`)
  const before = screenStructure()!
  expect(before).toContain('path id=#1')
  expect(before).toContain('path id=#2')
  expect(before).toContain('use href=#2')
  expect(before).toContain('a href=<リンク>')
  document.querySelector('use')!.setAttribute('href', '#secret-first')
  const after = screenStructure()!
  expect(after).toContain('use href=#1')
  expect(before + after).not.toMatch(/secret|example\.invalid/)
})

it('同じ文書の参照は符号化や相対・絶対URLの違いにかかわらず同じ記号にする', () => {
  history.replaceState(null, '', '/home#previous')
  document.body.insertAdjacentHTML('afterbegin', `<nav id="secret-menu">
    <a href="#secret%2Dmenu"></a><a href="/home#secret-menu"></a>
    <a href="${location.origin}/home#secret-menu"></a>
    <svg><use href="#secret%2Dmenu"/></svg><div data-href="./home#secret-menu"></div>
  </nav>`)
  const text = screenStructure()!
  expect(text).toContain('nav id=#1')
  expect(text.match(/ href=#1\b/g)).toHaveLength(4)
  expect(text).toContain('data-href=#1')
  expect(text).not.toMatch(/secret|previous|%2D/)
})

it('別文書のリンクや不正な符号化は文書内参照とせずに型だけ残す', () => {
  history.replaceState(null, '', '/home?tab=one')
  document.body.insertAdjacentHTML('afterbegin', `<nav id="secret-menu">
    <a href="/home?tab=two#secret-menu"></a><a href="https://example.invalid/home?tab=one#secret-menu"></a>
    <a href="#secret%ZZ"></a><a href="https://[invalid#secret-menu"></a>
  </nav>`)
  const text = screenStructure()!
  expect(text).not.toMatch(/href=#|secret|example\.invalid|%ZZ/)
  expect(text).toContain('data-testid=tweet')
})

it('符号化されたプロフィールリンクしかない場合も目印から名前を除外する', () => {
  document.body.insertAdjacentHTML('afterbegin', `<nav><a href="/Demo%5FName"></a>
    <div data-testid="UserAvatar-Container-demo_name"></div><svg><use href="#more-DEMO_NAME"/></svg></nav>`)
  expect(screenStructure()).not.toMatch(/demo_name|%5F/i)
})

it.each(['./media', ''])('プロフィール配下の相対リンク "%s" を解決してから名前を復号して除く', href => {
  history.replaceState(null, '', '/Demo%5FName/with_replies')
  document.body.insertAdjacentHTML('afterbegin', `<nav><a href="${href}"></a>
    <div data-testid="UserAvatar-Container-demo_name" data-icon="next-more"></div></nav>`)
  const text = screenStructure()!
  expect(text).toContain('data-icon=next-more')
  expect(text).not.toMatch(/demo_name|%5F/i)
})

it('文書のbaseを基準にコピー範囲外のdata-hrefも照合する', () => {
  document.head.insertAdjacentHTML('beforeend', '<base href="https://twitter.com/Demo%5FName/">')
  document.body.insertAdjacentHTML('beforeend', `<div data-href="likes"></div>
    <nav><svg><use href="#more-DEMO_NAME"/></svg><div data-slot="demo_name-slot"></div></nav>`)
  expect(screenStructure()).not.toMatch(/demo_name|%5F/i)
})

it('新しい目印を残し、コピー範囲外のプロフィール名でも大文字小文字を問わず除く', () => {
  document.body.insertAdjacentHTML('beforeend', `<a href="https://x.com/Demo_Name?ref=nav"></a>
    <nav><div role="next-role" data-testid="next-Test" data-slot="new_slot" data-icon="more-new">
      <svg><use href="#next-icon"/><use href="#icon-demo_NAME"/></svg>
    </div><div role="DEMO_name-role" data-testid="UserAvatar-Container-demo_name"
      data-slot="slot-Demo_Name" data-icon="Demo_Name"></div></nav>`)
  const text = screenStructure()!
  for (const token of ['role=next-role', 'data-testid=next-Test', 'data-slot=new_slot', 'data-icon=more-new', '#next-icon']) {
    expect(text).toContain(token)
  }
  expect(text).not.toMatch(/demo_name/i)
})

it('目印は英字・ハイフン・下線の40字までに限る', () => {
  const limit = 'm'.repeat(40)
  document.body.insertAdjacentHTML('afterbegin', `<nav data-slot="${limit}" data-testid="${limit}x"
    data-icon="icon123" role="other.role"><svg><use href="#icon456"/></svg></nav>`)
  const text = screenStructure()!
  expect(text).toContain('data-slot=' + limit)
  expect(text).not.toMatch(/m{40}x|icon123|other\.role|icon456/)
})

it('参照先とリンクの型を残し、未許可の属性名や識別子を含めない', () => {
  const text = screenStructure()!
  expect(text).toContain('aria-labelledby=#1 #2')
  expect(text).toContain('  a id=#1 href=/<名前>\n')
  expect(text).toContain('  a id=#2 href=/<名前>/status/<番号>')
  expect(text).not.toMatch(/secret|87654321/)
})

it('大きなメニューと投稿を個別に打ち切り、全体を2万字に収める', () => {
  const large = '<span aria-hidden="true"></span>'.repeat(400)
  document.body.innerHTML = `<nav>${large}</nav>` + post.replace('</article>', large + '</article>').repeat(4)
  const text = screenStructure()!
  expect(text.match(/^article /gm)).toHaveLength(3)
  expect(text).toContain('nav')
  expect(text.length).toBeLessThanOrEqual(20_000)
})

it.each(['/settings/account', '/login', '/i/flow/login'])('%s では投稿が残っても表示しない', path => {
  history.replaceState(null, '', path)
  expect(screenStructure()).toBeNull()
})

it('読み込み中、配置済み、投稿が足りない場合は表示しない', () => {
  document.body.insertAdjacentHTML('afterbegin', '<div role="progressbar"></div>')
  expect(screenStructure()).toBeNull()
  document.body.firstElementChild!.replaceWith(Object.assign(document.createElement('button'), { className: 'block-button' }))
  expect(screenStructure()).toBeNull()
  document.body.innerHTML = post
  expect(screenStructure()).toBeNull()
})
