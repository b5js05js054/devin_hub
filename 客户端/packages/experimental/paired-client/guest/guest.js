/** Private, per-page guest credentials. No persistent browser storage or owner API. */
const en = {
  "title": "Paired conversation",
  "appearance": "Appearance",
  "system": "System",
  "light": "Light",
  "dark": "Dark",
  "code": "Connection code",
  "connect": "Connect this browser",
  "reconnect": "Reconnect",
  "disconnect": "Disconnect",
  "invited": "Connect, then compare the code with the owner.",
  "missing": "Open the private invitation from the conversation owner.",
  "pending": "Waiting for the owner to grant access.",
  "connected": "Connected to the selected conversation.",
  "connecting": "Connecting…",
  "offline": "Disconnected. Reconnect to request access again.",
  "ended": "Pairing ended. Ask the owner for a new invitation.",
  "history": "Shared chat text",
  "empty": "No shared messages yet.",
  "text": "Text for the owner",
  "submit": "Submit text",
  "submitted": "Submitted for owner review.",
  "refused": "Could not submit. Check access and the pending text.",
  "failed": "Chat is unavailable. Reconnect to check access.",
  "user": "User",
  "assistant": "Assistant",
  "unknown": "Delivery could not be confirmed. Check with the owner before submitting again.",
  "unreadable": "Text must fit within 8 KiB."
}
const zh = {
  "title": "已配对会话",
  "appearance": "外观",
  "system": "跟随系统",
  "light": "浅色",
  "dark": "深色",
  "code": "连接码",
  "connect": "连接此浏览器",
  "reconnect": "重新连接",
  "disconnect": "断开连接",
  "invited": "连接后，请与所有者核对连接码。",
  "missing": "请打开会话所有者私下发给您的邀请。",
  "pending": "正在等待所有者授权。",
  "connected": "已连接至指定会话。",
  "connecting": "正在连接…",
  "offline": "连接已断开。请重新连接并再次请求授权。",
  "ended": "配对已结束。请向所有者索取新邀请。",
  "history": "分享的聊天正文",
  "empty": "暂无可分享的消息。",
  "text": "提交给所有者的文本",
  "submit": "提交文本",
  "submitted": "已提交，等待所有者审阅。",
  "refused": "无法提交。请检查输入权限和待审阅文本。",
  "failed": "聊天正文暂不可用。请重新连接以检查授权状态。",
  "user": "用户",
  "assistant": "助手",
  "unknown": "无法确认是否送达。请先与所有者核对，再决定是否重新提交。",
  "unreadable": "文本不能超过 8 KiB。"
}
const chinese = navigator.language.toLowerCase().startsWith('zh')
const t = chinese ? zh : en
const get = id => document.getElementById(id)
document.documentElement.lang = chinese ? 'zh' : 'en'
document.title = t.title
for (const node of document.querySelectorAll('[data-copy]')) node.textContent = t[node.dataset.copy]
get('theme').addEventListener('change', e => { document.documentElement.dataset.theme = e.target.value })
let invitation = ''
let resume = ''
let socket
let heartbeat
let rights = { view: false, input: false }
let sending = false

function status(key) { get('status').textContent = t[key] }
function clearRights() {
  rights = { view: false, input: false }
  get('history').hidden = true
  get('lines').replaceChildren()
  get('input').hidden = true
  get('text').value = ''
  get('receipt').textContent = sending ? t.unknown : ''
  sending = false
  get('submit').disabled = false
}
function idle(key) {
  clearRights()
  get('code-row').hidden = true
  get('code').textContent = ''
  get('disconnect').hidden = true
  get('connect').hidden = !(invitation || resume)
  get('connect').textContent = resume ? t.reconnect : t.connect
  status(key)
}
function readInvitation() {
  const fragment = location.hash.slice(1)
  if (location.hash) history.replaceState(null, '', location.pathname)
  if (socket || resume) return
  invitation = /^[A-Za-z0-9_-]{43}$/u.test(fragment) ? fragment : ''
  idle(invitation ? 'invited' : 'missing')
}
function armHeartbeat(ws) {
  clearTimeout(heartbeat)
  heartbeat = setTimeout(() => {
    if (ws !== socket) return
    socket = undefined
    ws.close()
    idle(resume ? 'offline' : 'ended')
  }, 25_000)
}
function connect() {
  if (socket || !(resume || invitation)) return
  const url = new URL('./paired-client/socket', location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const ws = new WebSocket(url)
  socket = ws
  status('connecting')
  get('connect').hidden = true
  armHeartbeat(ws)
  ws.onopen = () => {
    if (socket === ws && (resume || invitation)) ws.send(JSON.stringify({ type: resume ? 'resume' : 'join', secret: resume || invitation }))
  }
  ws.onmessage = event => {
    if (socket !== ws || ws.readyState !== WebSocket.OPEN) return
    armHeartbeat(ws)
    const frame = JSON.parse(event.data)
    if (frame.type === 'connected') {
      resume = frame.secret
      invitation = ''
      get('code-row').hidden = false
      get('code').textContent = frame.code
      get('disconnect').hidden = false
      get('disconnect').focus()
    } else if (frame.type === 'rights') {
      rights = { view: frame.view === true, input: frame.input === true }
      status(rights.view || rights.input ? 'connected' : 'pending')
      get('history').hidden = !rights.view
      if (!rights.view) get('lines').replaceChildren()
      get('input').hidden = !rights.input
      if (!rights.input) { get('text').value = ''; get('receipt').textContent = '' }
      get('submit').disabled = !rights.input || frame.pending || sending
    } else if (frame.type === 'snapshot' && rights.view) {
      const frag = document.createDocumentFragment()
      for (const line of frame.lines) {
        const row = document.createElement('li'), role = document.createElement('strong'), text = document.createElement('p')
        role.textContent = line.role === 'assistant' ? t.assistant : t.user
        text.textContent = line.text
        row.append(role, text)
        frag.append(row)
      }
      get('lines').replaceChildren(frag)
      get('empty').hidden = frame.lines.length !== 0
    } else if (frame.type === 'unavailable') {
      get('lines').replaceChildren(); get('empty').hidden = true; status('failed')
    } else if (frame.type === 'receipt') {
      sending = false
      get('receipt').textContent = frame.accepted ? t.submitted : t.refused
      if (frame.accepted) get('text').value = ''
      else get('submit').disabled = !rights.input
    }
  }
  ws.onclose = event => {
    if (socket !== ws) return
    clearTimeout(heartbeat)
    socket = undefined
    if (event.code === 4003 || event.code === 1008) { resume = ''; invitation = '' }
    idle(resume || invitation ? 'offline' : 'ended')
  }
}
get('connect').onclick = connect
get('disconnect').onclick = () => { socket?.close(1000); clearRights() }
get('input').onsubmit = event => {
  event.preventDefault()
  const text = get('text').value
  if (sending || !rights.input || socket?.readyState !== WebSocket.OPEN || !text.trim()) return
  if (new TextEncoder().encode(text).length > 8192) { get('receipt').textContent = t.unreadable; return }
  sending = true
  get('submit').disabled = true
  socket.send(JSON.stringify({ type: 'input', text }))
}
window.addEventListener('offline', () => { socket?.close(); clearRights() })
window.addEventListener('pagehide', () => {
  invitation = ''; resume = ''
  const closing = socket
  socket = undefined
  clearTimeout(heartbeat)
  closing?.close()
  idle('ended')
})
window.addEventListener('hashchange', readInvitation)
readInvitation()
