// @vitest-environment node
import { describe, expect, it } from 'vitest'
import muteTabsSource from './muteTabs.ts?raw'
import muteFormSource from './muteForm.ts?raw'
import sharedSource from './xMuteKeywords.ts?raw'
import {
  ADD_BUTTON_TIMEOUT_MS,
  ADD_KEYWORD_LINK_TIMEOUT_MS,
  CONNECT_TIMEOUT_MS,
  KEYWORD_INPUT_TIMEOUT_MS,
  RESPONSE_TIMEOUT_MS,
  SAVE_SETTLE_FALLBACK_TIMEOUT_MS,
} from './xMuteKeywords'

describe('mute background/content boundary', () => {
  it('background module does not touch the DOM', () => {
    expect(muteTabsSource).not.toMatch(/\bdocument\b/)
    expect(muteTabsSource).not.toMatch(/\bwindow\b/)
    expect(muteTabsSource).not.toContain('querySelector')
    expect(muteTabsSource).not.toContain('HTMLElement')
    expect(muteTabsSource).not.toContain('./muteForm')
  })

  it('content module does not touch chrome.tabs', () => {
    expect(muteFormSource).not.toMatch(/\bchrome\b/)
    expect(muteFormSource).not.toContain('backgroundTab')
    expect(muteFormSource).not.toContain('./muteTabs')
  })

  it('shared module stays dependency-free', () => {
    expect(sharedSource).not.toMatch(/^import /m)
    expect(sharedSource).not.toMatch(/\bdocument\b/)
    expect(sharedSource).not.toMatch(/\bwindow\b/)
    expect(sharedSource).not.toMatch(/\bchrome\b/)
  })

  it('response timeout covers the content-side max processing time', () => {
    const contentMaxMs =
      ADD_KEYWORD_LINK_TIMEOUT_MS +
      KEYWORD_INPUT_TIMEOUT_MS +
      ADD_BUTTON_TIMEOUT_MS +
      SAVE_SETTLE_FALLBACK_TIMEOUT_MS
    expect(RESPONSE_TIMEOUT_MS).toBeGreaterThan(contentMaxMs)
    expect(CONNECT_TIMEOUT_MS).toBeGreaterThan(0)
  })
})
