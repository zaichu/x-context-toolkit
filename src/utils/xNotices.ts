export type Presentation = 'visible' | 'accessible' | 'both'

export const isPresented = (item: Element, mode: Presentation = 'both'): boolean => {
  if (item.closest('[hidden]') || (mode !== 'visible' && item.closest('[aria-hidden="true"]'))) return false
  if (mode === 'both' && item.checkVisibility) return item.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  for (let node: Element | null = item; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.contentVisibility === 'hidden' ||
      style.visibility === 'hidden' || style.visibility === 'collapse') return false
    if (mode !== 'accessible' && style.opacity === '0') return false
  }
  return true
}

export const isAvailable = (item: HTMLElement): boolean =>
  !item.closest('[aria-disabled="true"], :disabled') && isPresented(item)

const NOTICE_SELECTOR = '[role="alert"], [role="status"], [data-testid="toast"], [data-sonner-toast]'
const FAILURE_PATTERN = /失敗|できません|もう一度|エラー|\b(?:error|failed|try again|something went wrong|could(?: not|n['’]t) (?:block|save)|no se pudo (?:bloquear|guardar))\b/i
export const ERROR_GRACE_MS = 350

const readFailures = () => {
  const failures = new Map<HTMLElement, string>()
  for (const node of document.querySelectorAll<HTMLElement>(NOTICE_SELECTOR)) {
    const text = `${node.textContent} ${node.getAttribute('aria-label') ?? ''}`.trim()
    if (FAILURE_PATTERN.test(text.replace(/@[a-z0-9_]+/gi, '')) && isAvailable(node)) failures.set(node, text)
  }
  return failures
}

export const createFailureCheck = () => {
  const previous = readFailures()
  return () => {
    for (const [node, text] of readFailures()) {
      if (previous.get(node) !== text) return true
    }
    return false
  }
}
