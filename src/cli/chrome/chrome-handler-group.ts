import type { HandlerGroup } from '../dispatch/handler-group-manifest'
import { CHROME_BRIDGE_COMMAND_SPECS } from '../specs/chrome'

export const CHROME_BRIDGE_HANDLER_GROUP: HandlerGroup = {
  name: 'chrome',
  keys: CHROME_BRIDGE_COMMAND_SPECS.map((spec) => spec.path.join(' ')),
  load: async () => (await import('./chrome.js')).CHROME_BRIDGE_HANDLERS
}
