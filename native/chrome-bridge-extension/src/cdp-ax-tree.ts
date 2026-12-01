export type CdpAxNodeRaw = {
  nodeId: string
  ignored?: boolean
  role?: { value?: string }
  name?: { value?: string }
  value?: { value?: string }
  backendDOMNodeId?: number
  childIds?: string[]
  properties?: { name?: string; value?: { value?: unknown } }[]
}

export type NormalizedCdpAxNode = {
  refId: string
  role: string
  name: string
  value?: string
  depth: number
  focused: boolean
  disabled: boolean
  checked?: boolean
}

export class CdpAxTreeStore {
  private readonly refToBackendNode = new Map<string, { tabId: number; backendNodeId: number }>()

  clearTab(tabId: number): void {
    for (const [key, entry] of this.refToBackendNode) {
      if (entry.tabId === tabId) {
        this.refToBackendNode.delete(key)
      }
    }
  }

  resolve(tabId: number, refId: string): number | null {
    const clean = refId.replace(/^@/, '')
    const hit = this.refToBackendNode.get(`${tabId}:${clean}`)
    return hit ? hit.backendNodeId : null
  }

  build(tabId: number, rawNodes: CdpAxNodeRaw[], maxNodes = 450): NormalizedCdpAxNode[] {
    this.clearTab(tabId)
    if (rawNodes.length === 0) {
      return []
    }
    const byId = new Map<string, CdpAxNodeRaw>()
    for (const node of rawNodes) {
      byId.set(node.nodeId, node)
    }

    const out: NormalizedCdpAxNode[] = []
    let seq = 0

    const walk = (node: CdpAxNodeRaw, depth: number): void => {
      if (out.length >= maxNodes) {
        return
      }
      const role = String(node.role?.value ?? 'none')
      const name = String(node.name?.value ?? '').trim()
      const skip = node.ignored === true || ((role === 'none' || role === 'generic') && !name)
      const nextDepth = skip ? depth : Math.min(depth + 1, 10)

      if (!skip) {
        const refId = `c${++seq}`
        if (typeof node.backendDOMNodeId === 'number' && node.backendDOMNodeId > 0) {
          this.refToBackendNode.set(`${tabId}:${refId}`, {
            tabId,
            backendNodeId: node.backendDOMNodeId
          })
        }
        let focused = false
        let disabled = false
        let checked: boolean | undefined
        for (const prop of node.properties ?? []) {
          if (prop.name === 'focused' && prop.value?.value === true) {
            focused = true
          } else if (prop.name === 'disabled' && prop.value?.value === true) {
            disabled = true
          } else if (prop.name === 'checked') {
            if (prop.value?.value === 'true' || prop.value?.value === true) {
              checked = true
            } else if (prop.value?.value === 'false' || prop.value?.value === false) {
              checked = false
            }
          }
        }
        out.push({
          refId,
          role,
          name,
          value: node.value?.value ? String(node.value.value) : undefined,
          depth,
          focused,
          disabled,
          checked
        })
      }

      for (const childId of node.childIds ?? []) {
        const child = byId.get(childId)
        if (child) {
          walk(child, nextDepth)
        }
      }
    }

    walk(rawNodes[0], 0)
    return out
  }

  async resolveCenter(
    tabId: number,
    refId: string,
    send: <T>(method: string, params: Record<string, unknown>) => Promise<T>
  ): Promise<{
    x: number
    y: number
    bounds?: { x: number; y: number; width: number; height: number }
  } | null> {
    const backendNodeId = this.resolve(tabId, refId)
    if (backendNodeId === null) {
      return null
    }
    await send('DOM.scrollIntoViewIfNeeded', { backendNodeId }).catch(() => {})
    const box = await send<{ model?: { content?: number[] } }>('DOM.getBoxModel', {
      backendNodeId
    })
    const quad = box.model?.content
    if (!quad || quad.length < 8) {
      return null
    }
    const xs = [quad[0], quad[2], quad[4], quad[6]]
    const ys = [quad[1], quad[3], quad[5], quad[7]]
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    const minY = Math.min(...ys)
    const maxY = Math.max(...ys)
    return {
      x: Math.round((minX + maxX) / 2),
      y: Math.round((minY + maxY) / 2),
      bounds: {
        x: Math.round(minX),
        y: Math.round(minY),
        width: Math.round(maxX - minX),
        height: Math.round(maxY - minY)
      }
    }
  }
}
