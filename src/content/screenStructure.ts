import { postsWithoutButtons } from './blockButton'

const tags = new Set(('a article aside button div figure footer form h1 h2 h3 header img input label li main nav ' +
  'ol p path picture section small span strong svg textarea time ul use video').split(' '))
const tokens = new Map([
  ['role', 'article button dialog feed group heading img link list listitem menu menuitem navigation none presentation region status tab'],
  ['aria-haspopup', 'true false menu listbox tree grid dialog'],
  ['aria-expanded', 'true false'],
  ['type', 'button submit reset text search checkbox radio hidden password email'],
  ['data-testid', 'tweet tweetText Tweet-User-Avatar User-Name caret reply retweet like bookmark share AppTabBar_Profile_Link'],
  ['data-slot', 'embedded-tweet-frame xds-input xds-menu-trigger xds-menu-content xds-menu-item'],
].map(([key, values]) => [key, new Set(values.split(' '))] as const))
const references = ['id', 'for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-activedescendant']
const namesOnly = ['class', 'aria-label', 'aria-hidden',
  'hidden', 'disabled', 'tabindex', 'alt', 'src', 'name', 'value', 'data-icon', 'data-app-frame-nav']
const attributes = [...tokens.keys(), ...references, 'href', 'data-href', ...namesOnly]

function linkShape(href: string) {
  if (/^(?:https:\/\/(?:x|twitter)\.com)?\/\w+\/status\/\d+(?:[/?#]|$)/i.test(href)) return '/<名前>/status/<番号>'
  if (/^(?:https:\/\/(?:x|twitter)\.com)?\/\w+\/?(?:[?#]|$)/i.test(href)) return '/<名前>'
  return '<リンク>'
}

export function screenStructure() {
  if (!document.body || /^\/(?:settings|login|i\/flow\/login)(?:\/|$)/.test(location.pathname)) return null
  const posts = postsWithoutButtons(document.body, 3)
  if (!posts.length) return null

  const ids = new Map<string, string>()
  const symbol = (id: string) => {
    if (!ids.has(id)) ids.set(id, '#' + (ids.size + 1))
    return ids.get(id)
  }
  const attribute = (node: Element, key: string) => {
    if (namesOnly.includes(key)) return key
    const raw = node.getAttribute(key)
    if (!raw) return key
    if (tokens.get(key)?.has(raw)) return key + '=' + raw
    if (references.includes(key)) return key + '=' + raw.trim().split(/\s+/, 12).map(symbol).join(' ')
    if (key === 'href' || key === 'data-href') return key + '=' + linkShape(raw)
    return key
  }
  const lang = document.documentElement.lang
  const language = /^[a-z]{2,3}(-[a-z]{2,4})?$/i.test(lang) ? lang : chrome.i18n.getUILanguage()
  let text = `v${chrome.runtime.getManifest().version} lang=${language}\n`
  const nav = document.querySelector('[data-app-frame-nav]') ??
    document.querySelector(':is(nav, [role="navigation"]):not(main *, article *, [role="article"] *)')
  for (const root of [nav, ...posts]) {
    if (!root) continue
    // 先頭の大きなメニューや投稿で残りの枠が消えないよう、見出しと省略記号を除いた予算を4等分する。
    const limit = text.length + (20_000 - 200) / 4
    const visit = (node: Element, depth: number) => {
      const tag = tags.has(node.localName) ? node.localName : 'other'
      const attrs = attributes.filter(key => node.hasAttribute(key)).map(key => attribute(node, key))
      const line = '  '.repeat(depth) + [tag, ...attrs].join(' ') + '\n'
      if (text.length + line.length > limit) return false
      text += line
      for (const child of node.children) if (!visit(child, depth + 1)) return false
      return true
    }
    if (!visit(root, 0)) text += '…\n'
  }
  return text
}
