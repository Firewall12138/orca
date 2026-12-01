import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const CHROME_BRIDGE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['chrome', 'status'],
    summary: 'Show external Chrome Bridge host status and active sessions',
    usage: 'orca chrome status [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['chrome', 'tabs'],
    summary: 'List open tabs in the connected external Chrome browser',
    usage: 'orca chrome tabs [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['chrome', 'open'],
    summary: 'Open a new tab in external Chrome inside an Orca tab group',
    usage: 'orca chrome open --url <url> [--active] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'url', 'active']
  },
  {
    path: ['chrome', 'claim'],
    summary: 'Claim an existing logged-in Chrome tab into an Orca tab group',
    usage: 'orca chrome claim --tab <tabId> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab']
  },
  {
    path: ['chrome', 'snapshot'],
    summary:
      'Capture an accessibility snapshot or diff from a Chrome tab (zero-banner light lane by default)',
    usage: 'orca chrome snapshot --tab <tabId> [--full] [--cdp] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab', 'full', 'cdp']
  },
  {
    path: ['chrome', 'click'],
    summary: 'Click an element ref or viewport coordinate in a Chrome tab in the background',
    usage: 'orca chrome click --tab <tabId> (--ref <ref> | --x <n> --y <n>) [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab', 'ref', 'x', 'y']
  },
  {
    path: ['chrome', 'fill'],
    summary: 'Fill an input element in a Chrome tab by snapshot ref',
    usage: 'orca chrome fill --tab <tabId> --ref <ref> --value <text> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab', 'ref', 'value']
  },
  {
    path: ['chrome', 'key'],
    summary: 'Press a key or chord in a Chrome tab (macOS NSResponder-aware)',
    usage: 'orca chrome key --tab <tabId> --key <chord> [--ref <ref>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab', 'key', 'ref']
  },
  {
    path: ['chrome', 'eval'],
    summary: 'Evaluate a JavaScript expression inside a Chrome tab',
    usage: 'orca chrome eval --tab <tabId> --expression <js> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab', 'expression']
  },
  {
    path: ['chrome', 'article'],
    summary: 'Extract clean main article text from a Chrome tab',
    usage: 'orca chrome article --tab <tabId> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab']
  },
  {
    path: ['chrome', 'detach'],
    summary: 'Detach CDP debugger and clear the debugging banner on a Chrome tab',
    usage: 'orca chrome detach --tab <tabId> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'tab']
  },
  {
    path: ['chrome', 'stop'],
    summary: 'Immediately stop all Chrome Bridge automation and detach every debugger session',
    usage: 'orca chrome stop [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  }
]
