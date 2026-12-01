export type SessionGroupState = 'idle' | 'running' | 'waiting' | 'done'

const STATE_COLOR: Record<SessionGroupState, chrome.tabGroups.ColorEnum> = {
  idle: 'grey',
  running: 'blue',
  waiting: 'red',
  done: 'green'
}

export type ManagedSession = {
  sessionId: string
  title: string
  groupId: number | null
  state: SessionGroupState
  tabs: Set<number>
}

export class TabGroupController {
  private readonly sessions = new Map<string, ManagedSession>()
  private groupLock: Promise<void> = Promise.resolve()

  getOrCreateSession(sessionId: string, title?: string): ManagedSession {
    const existing = this.sessions.get(sessionId)
    if (existing) {
      if (title) {
        existing.title = title
      }
      return existing
    }
    const created: ManagedSession = {
      sessionId,
      title: title || `Orca · ${sessionId.slice(0, 8)}`,
      groupId: null,
      state: 'idle',
      tabs: new Set()
    }
    this.sessions.set(sessionId, created)
    return created
  }

  listSessions(): {
    sessionId: string
    title: string
    groupId: number | null
    state: SessionGroupState
    tabIds: number[]
  }[] {
    return [...this.sessions.values()].map((s) => ({
      sessionId: s.sessionId,
      title: s.title,
      groupId: s.groupId,
      state: s.state,
      tabIds: [...s.tabs]
    }))
  }

  forgetTab(tabId: number): void {
    for (const session of this.sessions.values()) {
      session.tabs.delete(tabId)
    }
  }

  async addTabToSession(tabId: number, sessionId: string, title?: string): Promise<number | null> {
    const session = this.getOrCreateSession(sessionId, title)
    session.tabs.add(tabId)
    let resolvedGroupId: number | null = session.groupId
    this.groupLock = this.groupLock.then(async () => {
      try {
        const groupId = await this.groupTabWithRetry(tabId, session)
        session.groupId = groupId
        resolvedGroupId = groupId
      } catch {
        // Tab or window may be closing.
      }
    })
    await this.groupLock
    return resolvedGroupId
  }

  async setSessionState(sessionId: string, state: SessionGroupState): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) {
      return
    }
    session.state = state
    if (session.groupId === null) {
      return
    }
    await this.updateGroupWithRetry(session.groupId, {
      title: session.title,
      color: STATE_COLOR[state]
    })
  }

  async setTabState(tabId: number, state: SessionGroupState): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.tabs.has(tabId)) {
        await this.setSessionState(session.sessionId, state)
      }
    }
  }

  private async groupTabWithRetry(tabId: number, session: ManagedSession): Promise<number> {
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const groupId =
          session.groupId !== null
            ? await chrome.tabs.group({ tabIds: [tabId], groupId: session.groupId })
            : await chrome.tabs.group({ tabIds: [tabId] })
        await this.updateGroupWithRetry(groupId, {
          title: session.title,
          color: STATE_COLOR[session.state]
        })
        return groupId
      } catch (error) {
        lastError = error
        session.groupId = null
        await new Promise((r) => setTimeout(r, 250))
      }
    }
    throw lastError
  }

  private async updateGroupWithRetry(
    groupId: number,
    props: chrome.tabGroups.UpdateProperties
  ): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await chrome.tabGroups.update(groupId, props)
        return
      } catch {
        await new Promise((r) => setTimeout(r, 300))
      }
    }
  }
}
