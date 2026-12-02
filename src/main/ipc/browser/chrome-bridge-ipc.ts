import { ipcMain } from 'electron'
import type {
  ChromeBridgeAgentTargetId,
  ChromeBridgeApprovalDecision,
  ChromeBridgePolicyConfig
} from '../../../shared/browser/chrome-bridge/chrome-bridge-types'
import {
  controlChromeBridgeTab,
  getChromeBridgeStatus,
  installChromeBridgeNativeHost,
  openChromeBridgeExtensionFolder,
  resolveChromeBridgeApproval,
  resolveChromeBridgeHandoff,
  setChromeBridgeAgentIntegration,
  uninstallChromeBridgeNativeHost,
  updateChromeBridgePolicy
} from '../../browser/chrome-bridge/chrome-bridge-service'
import { isTrustedBrowserRenderer } from './browser-renderer-trust'

function handle<T extends unknown[]>(channel: string, run: (...args: T) => unknown): void {
  ipcMain.handle(channel, (event, ...args: T) => {
    if (!isTrustedBrowserRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Chrome Bridge requires the main Orca window')
    }
    return run(...args)
  })
}

export function registerChromeBridgeHandlers(): void {
  handle('chromeBridge:getStatus', getChromeBridgeStatus)
  handle('chromeBridge:installHost', installChromeBridgeNativeHost)
  handle('chromeBridge:uninstallHost', uninstallChromeBridgeNativeHost)
  handle('chromeBridge:updatePolicy', (policy: ChromeBridgePolicyConfig) =>
    updateChromeBridgePolicy(policy)
  )
  handle(
    'chromeBridge:setAgentIntegration',
    (args: { agentId: ChromeBridgeAgentTargetId; enabled: boolean }) =>
      setChromeBridgeAgentIntegration(args.agentId, args.enabled)
  )
  handle('chromeBridge:controlTab', controlChromeBridgeTab)
  handle(
    'chromeBridge:resolveApproval',
    (args: { approvalId: string; decision: ChromeBridgeApprovalDecision }) =>
      resolveChromeBridgeApproval(args.approvalId, args.decision)
  )
  handle('chromeBridge:resolveHandoff', (args: { handoffId: string; resumed: boolean }) =>
    resolveChromeBridgeHandoff(args.handoffId, args.resumed)
  )
  handle('chromeBridge:openExtensionFolder', openChromeBridgeExtensionFolder)
}
