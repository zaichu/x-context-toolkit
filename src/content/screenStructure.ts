import { extractUsernameFromProfileUrl } from '../utils/xAccountActions'
import { postsWithoutButtons } from './blockButton'

const languages = ('ar bg bn ca cs da de el en en-GB en-US es eu fa fi fil fr gl gu he hi hr hu id it ja ja-JP ' +
  'kn ko mr ms nb nl no pl pt pt-BR pt-PT ro ru sk sr sv ta th tr uk ur vi zh zh-CN zh-Hans zh-Hant zh-TW').split(' ')
const tags = new Set(('a article aside button div figure footer form h1 h2 h3 header img input label li main nav ' +
  'ol p path picture section small span strong svg textarea time ul use video').split(' '))
const markers = ['role', 'data-testid', 'data-slot', 'data-icon']
const tokens = new Map([
  ['aria-haspopup', 'true false menu listbox tree grid dialog'],
  ['aria-expanded', 'true false'],
  ['type', 'button submit reset text search checkbox radio hidden password email'],
].map(([key, values]) => [key, new Set(values.split(' '))] as const))
const references = ['id', 'for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-activedescendant']
const namesOnly = ['class', 'aria-label', 'aria-hidden',
  'hidden', 'disabled', 'tabindex', 'alt', 'src', 'name', 'value', 'data-app-frame-nav']
const attributes = [...markers, ...tokens.keys(), ...references, 'href', 'data-href', ...namesOnly]

function linkShape(href: string) {
  if (/^(?:https:\/\/(?:x|twitter)\.com)?\/\w+\/status\/\d+(?:[/?#]|$)/i.test(href)) return '/<名前>/status/<番号>'
  if (/^(?:https:\/\/(?:x|twitter)\.com)?\/\w+\/?(?:[?#]|$)/i.test(href)) return '/<名前>'
  return '<リンク>'
}

function documentReference(href: string) {
  try {
    const url = new URL(href, document.baseURI)
    if (!url.hash || url.href.split('#', 1)[0] !== location.href.split('#', 1)[0]) return null
    return decodeURIComponent(url.hash.slice(1))
  } catch {
    return null
  }
}

function profileName(href: string) {
  let url: URL | undefined
  try {
    url = new URL(href, document.baseURI)
    url.pathname = decodeURI(url.pathname)
  } catch {
    if (!url) return null
  }
  return extractUsernameFromProfileUrl(url.href)
}

export function screenStructure() {
  if (!document.body || /^\/(?:settings|login|i\/flow\/login)(?:\/|$)/.test(location.pathname)) return null
  const posts = postsWithoutButtons(document.body, 3)
  if (!posts.length) return null

  const names = new Set<string>()
  for (const link of document.querySelectorAll('a[href], [data-href]')) {
    for (const key of ['href', 'data-href']) {
      const href = link.getAttribute(key)
      const name = href !== null && profileName(href)
      if (name) names.add(name.toLowerCase())
    }
  }
  const safeMarker = (value: string) => {
    if (!/^[a-zA-Z_-]{1,40}$/.test(value)) return false
    const lower = value.toLowerCase()
    for (const name of names) if (lower.includes(name)) return false
    return true
  }
  const ids = new Map<string, string>()
  const symbol = (id: string) => {
    if (!ids.has(id)) ids.set(id, '#' + (ids.size + 1))
    return ids.get(id)
  }
  const attribute = (node: Element, key: string) => {
    if (namesOnly.includes(key)) return key
    const raw = node.getAttribute(key)
    if (!raw) return key
    if (tokens.get(key)?.has(raw) || (markers.includes(key) && safeMarker(raw))) return key + '=' + raw
    if (references.includes(key)) return key + '=' + raw.trim().split(/\s+/, 12).map(symbol).join(' ')
    if (key === 'href' || key === 'data-href') {
      const id = raw.includes('#') && documentReference(raw)
      if (!id) return key + '=' + linkShape(raw)
      const icon = key === 'href' && node.localName === 'use' && raw === '#' + id && safeMarker(id)
      return key + '=' + symbol(id) + (icon ? ' (#' + id + ')' : '')
    }
    return key
  }
  const lang = document.documentElement.lang.toLowerCase()
  const language = languages.find(code => code.toLowerCase() === lang) ?? chrome.i18n.getUILanguage()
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
