export const isAvailable = (item: HTMLElement): boolean =>
  !item.closest('[hidden], [aria-hidden="true"], [aria-disabled="true"], :disabled') &&
  item.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false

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
