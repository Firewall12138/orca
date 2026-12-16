function requireElement<T extends HTMLElement>(id: string, kind: new () => T): T {
  const element = document.getElementById(id)
  if (!(element instanceof kind)) {
    throw new Error(`Missing Chrome Bridge popup element: ${id}`)
  }
  return element
}

const statusPill = requireElement('status-pill', HTMLElement)
const metaEl = requireElement('meta', HTMLElement)
const policyCard = requireElement('policy-card', HTMLElement)
const domainLabel = requireElement('domain-label', HTMLElement)
const btnAllow = requireElement('pol-allow', HTMLButtonElement)
const btnConfirm = requireElement('pol-confirm', HTMLButtonElement)
const btnDeny = requireElement('pol-deny', HTMLButtonElement)
const claimBtn = requireElement('claim-btn', HTMLButtonElement)
const flowBtn = requireElement('flow-btn', HTMLButtonElement)
const stopBtn = requireElement('stop-btn', HTMLButtonElement)

type PopupStrings = {
  connected: string
  disconnected: string
  onlineMeta: (sessions: number, attached: number) => string
  offlineMeta: string
  domainPolicy: (host: string) => string
  allow: string
  confirm: string
  deny: string
  claim: string
  recordFlow: string
  stopFlow: (count: number) => string
  stopAll: string
}

function getLocaleStrings(): PopupStrings {
  const lang = (chrome.i18n?.getUILanguage?.() ?? navigator.language ?? 'en').toLowerCase()
  if (lang.startsWith('zh-tw') || lang.startsWith('zh-hk') || lang.startsWith('zh-hant')) {
    return {
      connected: '已連線',
      disconnected: '未連線',
      onlineMeta: (s, a) => `原生宿主線上 · ${s} 個會話 · ${a} 個 CDP 分頁`,
      offlineMeta: '等待 Orca 原生宿主。請在 Orca 設定 → Chrome Bridge 中啟用。',
      domainPolicy: (h) => `網域策略：${h}`,
      allow: '允許',
      confirm: '寫入確認',
      deny: '封鎖',
      claim: '認領分頁',
      recordFlow: '錄製請求',
      stopFlow: (n) => `停止錄製 (${n})`,
      stopAll: '全部急停'
    }
  }
  if (lang.startsWith('zh')) {
    return {
      connected: '已连接',
      disconnected: '未连接',
      onlineMeta: (s, a) => `原生宿主在线 · ${s} 个会话 · ${a} 个 CDP 标签页`,
      offlineMeta: '等待 Orca 原生宿主。请在 Orca 设置 → Chrome Bridge 中安装并启用。',
      domainPolicy: (h) => `域名策略：${h}`,
      allow: '允许',
      confirm: '写操作确认',
      deny: '禁止',
      claim: '认领标签页',
      recordFlow: '录制请求',
      stopFlow: (n) => `停止录制 (${n})`,
      stopAll: '全部急停'
    }
  }
  if (lang.startsWith('ja')) {
    return {
      connected: '接続済み',
      disconnected: '未接続',
      onlineMeta: (s, a) => `ホスト稼働中 · ${s} セッション · ${a} CDP タブ`,
      offlineMeta: 'Orca ホスト待機中。Orca 設定 → Chrome Bridge で有効にしてください。',
      domainPolicy: (h) => `ドメインポリシー: ${h}`,
      allow: '許可',
      confirm: '書込確認',
      deny: '拒否',
      claim: 'タブ取得',
      recordFlow: '通信記録',
      stopFlow: (n) => `記録停止 (${n})`,
      stopAll: '全停止'
    }
  }
  if (lang.startsWith('ko')) {
    return {
      connected: '연결됨',
      disconnected: '연결 끊김',
      onlineMeta: (s, a) => `네이티브 호스트 온라인 · 세션 ${s}개 · CDP 탭 ${a}개`,
      offlineMeta: 'Orca 네이티브 호스트 대기 중. Orca 설정 → Chrome Bridge에서 활성화하세요.',
      domainPolicy: (h) => `도메인 정책: ${h}`,
      allow: '허용',
      confirm: '쓰기 확인',
      deny: '차단',
      claim: '탭 연결',
      recordFlow: '요청 기록',
      stopFlow: (n) => `기록 중지 (${n})`,
      stopAll: '모두 중지'
    }
  }
  return {
    connected: 'Connected',
    disconnected: 'Disconnected',
    onlineMeta: (s, a) => `Native host online · ${s} session(s) · ${a} CDP tab(s)`,
    offlineMeta: 'Waiting for Orca native host. Enable Chrome Bridge in Orca Settings.',
    domainPolicy: (h) => `Domain policy: ${h}`,
    allow: 'Allow',
    confirm: 'Confirm',
    deny: 'Deny',
    claim: 'Claim Tab',
    recordFlow: 'Record API',
    stopFlow: (n) => `Stop (${n})`,
    stopAll: 'Stop All'
  }
}

const i18nText = getLocaleStrings()
btnAllow.textContent = i18nText.allow
btnConfirm.textContent = i18nText.confirm
btnDeny.textContent = i18nText.deny
claimBtn.textContent = i18nText.claim
flowBtn.textContent = i18nText.recordFlow
stopBtn.textContent = i18nText.stopAll

let currentHost = ''

function markPolicyButton(action: string): void {
  btnAllow.classList.toggle('active', action === 'allow')
  btnConfirm.classList.toggle('active', action === 'confirm_write')
  btnDeny.classList.toggle('active', action === 'deny')
}

async function refresh(): Promise<void> {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const url = activeTab?.url ?? ''
  const res: {
    connected: boolean
    attachedCount: number
    sessionCount: number
    host?: string
    policyAction?: string
    flowRecording?: boolean
    flowCapturedCount?: number
  } = await chrome.runtime.sendMessage({ type: 'orca_popup_status', url, tabId: activeTab?.id })
  statusPill.textContent = res.connected ? i18nText.connected : i18nText.disconnected
  statusPill.classList.toggle('connected', res.connected)
  metaEl.textContent = res.connected
    ? i18nText.onlineMeta(res.sessionCount, res.attachedCount)
    : i18nText.offlineMeta
  const isRec = res.flowRecording === true
  flowBtn.classList.toggle('recording', isRec)
  flowBtn.textContent = isRec ? i18nText.stopFlow(res.flowCapturedCount ?? 0) : i18nText.recordFlow

  if (res.host) {
    currentHost = res.host
    policyCard.style.display = 'block'
    domainLabel.textContent = i18nText.domainPolicy(res.host)
    markPolicyButton(res.policyAction ?? 'allow')
  } else {
    currentHost = ''
    policyCard.style.display = 'none'
  }
}

async function setPolicy(action: 'allow' | 'confirm_write' | 'deny'): Promise<void> {
  if (!currentHost) {
    return
  }
  await chrome.runtime.sendMessage({
    type: 'orca_set_domain_policy',
    pattern: currentHost,
    action
  })
  markPolicyButton(action)
}

btnAllow.addEventListener('click', () => void setPolicy('allow'))
btnConfirm.addEventListener('click', () => void setPolicy('confirm_write'))
btnDeny.addEventListener('click', () => void setPolicy('deny'))

claimBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id) {
    await chrome.runtime.sendMessage({ type: 'orca_claim_active_tab', tabId: tab.id })
    await refresh()
  }
})

flowBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id) {
    await chrome.runtime.sendMessage({ type: 'orca_toggle_flow_record', tabId: tab.id })
    await refresh()
  }
})

stopBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'orca_stop_all' })
  await refresh()
})

void refresh()
