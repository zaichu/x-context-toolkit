import { spawnSync } from 'node:child_process'
import { mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, sep } from 'node:path'
import { chromium } from '@playwright/test'
import { launchExtension } from './extension.ts'
import { checkMute } from './live-mute.ts'

function profilePath() {
  const repo = realpathSync('.')
  const profile = resolve(process.env.X_TEST_PROFILE || resolve(homedir(), '.local/share/x-context-toolkit/test-profile'))
  const inRepo = (path: string) => path === repo || path.startsWith(repo + sep)
  if (inRepo(profile)) throw new Error()
  mkdirSync(profile, { recursive: true, mode: 0o700 })
  if (inRepo(realpathSync(profile))) throw new Error()
  return profile
}

async function main() {
  if (process.env.CI) throw new Error()
  const profile = profilePath()
  if (process.argv.includes('--login')) {
    const browser = spawnSync(chromium.executablePath(), [
      `--user-data-dir=${profile}`, '--no-first-run', 'https://x.com/i/flow/login',
    ], { stdio: 'ignore' })
    if (browser.status !== 0) throw new Error()
    return
  }

  const context = await launchExtension(chromium, profile)
  try {
    context.setDefaultTimeout(20_000)
    console.log(await checkMute(context))
  } finally {
    await context.close()
  }
}

// Playwright の例外にはページの内容が含まれることがある。
main().catch(() => {
  console.error('実行に失敗しました。専用プロファイルの指定を確認し、一覧に試験用の語が残っていれば削除してください。')
  process.exitCode = 1
})
