/** Typed copy for user-operated MCP settings. */
export const en = {
  title: 'MCP connections', endpoint: 'Local server URL', clientId: 'OAuth public client ID (optional)',
  scope: 'Use a loopback HTTP endpoint. OAuth servers must accept an ephemeral loopback redirect for the public client ID.',
  connect: 'Connect', reconnect: 'Reconnect', disconnect: 'Disconnect', revoke: 'Revoke access',
  authorize: 'Open authorization page', refresh: 'Refresh status', disconnected: 'Disconnected', connecting: 'Connecting…',
  authorization: 'Waiting for authorization', connected: 'Connected', failed: 'Connection failed', error: 'Operation failed. Refresh the connection status before retrying.',
  unconfirmed: 'Local grant removed. The issuer did not confirm revocation. Check access at the issuer.',
  listTemplates: 'List templates', template: 'Template', preview: 'Preview', add: 'Add to conversation', destination: 'Conversation', choose: 'Select…',
  untrusted: 'Review this remote content before adding it as your message.', added: 'Added to the selected conversation.',
  root: 'Workspace root to share', share: 'Share selected root', clear: 'Stop sharing root', none: 'No root shared',
  resources: 'List resources', resource: 'Resource URI', subscribe: 'Subscribe', unsubscribe: 'Unsubscribe', updates: 'Updates received',
  tasks: 'List tasks', cancelTask: 'Cancel task', form: 'Question from the server', warning: 'Your answer goes to the connected server. Keep passwords and credentials out of this form.',
  accept: 'Send answer', decline: 'Decline', cancel: 'Cancel', templates: 'Prompt templates', sharing: 'Shared workspace root', subscriptions: 'Resource subscriptions',
  taskTitle: 'Server tasks', noItems: 'No items returned.', yes: 'Yes', no: 'No', loading: 'Loading…', state: 'Connection status',
} as const
/** Localized settings message identifier. */
export type Copy = keyof typeof en
/** Chinese controls and feedback for the MCP settings section. */
export const zh: Record<Copy, string> = {
  title: 'MCP 连接', endpoint: '本地服务 URL', clientId: 'OAuth 公共客户端 ID（可选）', scope: '使用回环地址的 HTTP 服务。授权服务须允许此公共客户端使用临时回环回调端口。',
  connect: '连接', reconnect: '重新连接', disconnect: '断开连接', revoke: '撤销授权', authorize: '打开授权页面', refresh: '刷新状态',
  disconnected: '已断开', connecting: '正在连接…', authorization: '等待授权', connected: '已连接', failed: '连接失败', error: '操作失败。请先刷新连接状态，再决定是否重试。',
  unconfirmed: '本地授权已移除，授权服务未确认撤权。请在授权服务中检查。',
  listTemplates: '列出模板', template: '模板', preview: '预览', add: '加入会话', destination: '会话', choose: '请选择…', untrusted: '请审阅远端内容，确认后会以你的消息加入会话。', added: '已加入选定会话。',
  root: '要共享的工作区根目录', share: '共享选定根目录', clear: '停止共享根目录', none: '尚未共享根目录', resources: '列出资源', resource: '资源 URI',
  subscribe: '订阅', unsubscribe: '取消订阅', updates: '已收到更新', tasks: '列出任务', cancelTask: '取消任务', form: '来自服务的问题',
  warning: '答案会发送给当前服务。请勿填写密码或凭据。', accept: '发送答案', decline: '拒绝', cancel: '取消', templates: '提示模板', sharing: '共享工作区根目录',
  subscriptions: '资源订阅', taskTitle: '服务任务', noItems: '没有可用条目。', yes: '是', no: '否', loading: '正在读取…', state: '连接状态',
}
