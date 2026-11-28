import process from 'node:process'

const AGENT_ENV_VARS = [
  'AI_AGENT',
  'AGENT',
  'ANTIGRAVITY_AGENT',
  'ORCA_AGENT_SESSION_ID',
  'CLAUDECODE',
  'CLAUDE_CODE',
  'CODEX_SANDBOX',
  'CODEX_THREAD_ID',
  'CURSOR_AGENT',
  'GEMINI_CLI',
  'OPENCODE',
  'AUGMENT_AGENT',
  'GOOSE_PROVIDER',
  'REPL_ID',
] as const

type SharedVitestReporter = 'agent' | 'github-actions'

export interface SharedVitestTestConfig {
  silent: 'passed-only'
  reporters?: SharedVitestReporter[]
}

export function isAgentOrCiEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.CI) || AGENT_ENV_VARS.some(key => Boolean(env[key]))
}

export function getSharedVitestTestConfig(env: NodeJS.ProcessEnv = process.env): SharedVitestTestConfig {
  if (env.GITHUB_ACTIONS === 'true') {
    return {
      silent: 'passed-only',
      reporters: ['agent', 'github-actions'],
    }
  }

  if (isAgentOrCiEnvironment(env)) {
    return {
      silent: 'passed-only',
      reporters: ['agent'],
    }
  }

  return {
    silent: 'passed-only',
  }
}

export const sharedVitestTestConfig: SharedVitestTestConfig = getSharedVitestTestConfig()
