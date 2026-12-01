import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translateSearchKeyword } from '../../search/settings-search-keywords'

export const CHROME_BRIDGE_SETTINGS_TARGET_ID = 'chrome-bridge'

export const getChromeBridgeSearchEntries = createLocalizedCatalog(() => [
  {
    targetSectionId: CHROME_BRIDGE_SETTINGS_TARGET_ID,
    title: translate(
      'settings.browser.chromeBridge.searchTitle',
      'Chrome Bridge (External Browser)'
    ),
    description: translate(
      'settings.browser.chromeBridge.searchDescription',
      'Control your logged-in Chrome tabs in the background with dual-lane scripting, CDP input, persistent JS REPL MCP, and local domain policies.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.browser.chromeBridge.kw.bridge', 'chrome bridge'),
      ...translateSearchKeyword('settings.browser.chromeBridge.kw.extension', 'chrome extension'),
      ...translateSearchKeyword('settings.browser.chromeBridge.kw.cdp', 'cdp'),
      ...translateSearchKeyword('settings.browser.chromeBridge.kw.mcp', 'mcp'),
      ...translateSearchKeyword('settings.browser.chromeBridge.kw.repl', 'repl'),
      ...translateSearchKeyword('settings.browser.chromeBridge.kw.cursor', 'virtual cursor'),
      ...translateSearchKeyword('settings.browser.chromeBridge.kw.policy', 'domain policy'),
      ...translateSearchKeyword('settings.browser.chromeBridge.kw.background', 'background click')
    ]
  }
])
