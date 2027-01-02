import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { screenStructure } from './screenStructure'

const post = `<article role="article" aria-labelledby="secret-name secret-time" data-testid="tweet">
  <a id="secret-name" href="/secret_user">@secret_user</a>
  <a id="secret-time" href="/secret_user/status/87654321">secret-time</a>
  <input class="secret-class" value="secret-value" aria-label="secret-label" data-secret="secret-attr">
  <secret-tag data-testid="UserAvatar-Container-secret_user" data-slot="secret-slot" role="secret-role"></secret-tag>
</article>`

beforeEach(() => {
  vi.stubGlobal('chrome', { runtime: { getManifest: () => ({ version: '1.0.28' }) }, i18n: { getUILanguage: () => 'ja' } })
  document.body.innerHTML = post.repeat(2)
})

afterEach(() => {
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
