export const TRAE_TUI_AGENT_CONFIG = {
  // TRAE CN's unique alias avoids unrelated trae-agent installations.
  detectCmd: 'traecli',
  preflightTrust: 'trae',
  promptInjectionMode: 'argv',
  // Keep subcommands and flags in task text as positional prompts.
  argvPromptSeparator: '--'
} as const
