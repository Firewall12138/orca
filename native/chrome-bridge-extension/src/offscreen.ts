// Offscreen keepalive keeps the MV3 service worker awake while native messaging is active.
setInterval(() => {
  chrome.runtime.sendMessage({ type: 'orca_sw_keepalive' }).catch(() => {})
}, 20_000)
