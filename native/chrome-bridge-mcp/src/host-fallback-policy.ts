import {
  bridgeRecord,
  bridgeString
} from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import { evaluatePolicy, type PolicyConfig } from './host-fallback-engines'

export async function rejectGuardedRequest(
  policy: PolicyConfig,
  method: string,
  p: Record<string, unknown>,
  forwardToExtension: (
    method: string,
    params: Record<string, unknown>
  ) => Promise<Record<string, unknown>>
): Promise<{ code: number; message: string } | null> {
  const policyUrls: string[] = []
  const tabScoped =
    method.startsWith('ax.') ||
    (method.startsWith('page.') && method !== 'page.downloads') ||
    ['cua.input', 'tab.navigate', 'tabs.close'].includes(method)
  if (tabScoped) {
    const listed = await forwardToExtension('tabs.list', {}).catch(() => null)
    const { tabs } = bridgeRecord(listed?.result)
    const match = Array.isArray(tabs)
      ? tabs.map(bridgeRecord).find((tab) => tab.id === p.tabId)
      : undefined
    const url = bridgeString(match?.url)
    if (!url) {
      return { code: 4030, message: 'Could not verify the tab URL' }
    }
    p.checkedUrl = url
    policyUrls.push(url)
  }
  if (method === 'tabs.open' || method === 'tab.navigate') {
    const url = typeof p.url === 'string' ? p.url : 'about:blank'
    if (
      !(method === 'tab.navigate' && ['back', 'forward', 'reload'].includes(url)) &&
      !policyUrls.includes(url)
    ) {
      policyUrls.push(url)
    }
  }
  for (const policyUrl of policyUrls) {
    if (policyUrl === 'about:blank') {
      continue
    }
    if (!/^https?:\/\//.test(policyUrl)) {
      return { code: 4030, message: 'Chrome Bridge only controls web URLs' }
    }
    const mutating = [
      'ax.act',
      'cua.input',
      'page.eval',
      'page.upload',
      'tab.navigate',
      'tabs.open',
      'tabs.close'
    ].includes(method)
    const decision = evaluatePolicy(policy, policyUrl, mutating)
    if (decision === 'deny') {
      return { code: 4030, message: `Blocked by local domain policy: ${policyUrl}` }
    }
    if (decision === 'confirm_write') {
      return {
        code: 4031,
        message: `Confirmation required for mutating action on ${policyUrl}`
      }
    }
  }
  return null
}
