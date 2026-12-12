/** Typed product copy for explicit code-review reads. */
export const en = {
  title: 'Code review', close: 'Close code review', url: 'Change request URL', read: 'Read change request',
  intro: 'Read a pull request or merge request with this Session’s permissions.',
  idle: 'Paste a supported change-request URL, then read it. Opening this panel does not contact a code host.',
  loading: 'Reading code review…', failed: 'Code review could not be read. Check the code-host CLI and sign-in, then read again.',
  ownerRequired: 'Only the Host owner can read code reviews.',
  sessionUnavailable: 'Open this Session before reading its code review.',
  unsupported: 'No configured provider supports this change-request URL.',
  stale: 'The change-request head changed. Read it again before reviewing.',
  emptyChecks: 'No checks were returned.', checks: 'Checks', discussions: 'Discussions',
  emptyDiscussions: 'No discussions were returned.', diff: 'Changes', emptyDiff: 'No diff was returned.',
  head: 'Head revision', base: 'Base revision', state: 'State', draft: 'Draft',
  'check.pending': 'Pending', 'check.success': 'Passed', 'check.failure': 'Failed', 'check.skipped': 'Skipped',
  'discussion.resolved': 'Resolved', 'discussion.open': 'Unresolved',
  writesUnsupported: 'GitHub and GitLab review writes are not supported by the installed providers.',
  writesDefault: 'External writes are disabled by default. This panel does not sign in, post, merge or change a checkout.',
}

/** Dictionary key authority for the optional Forge panel. */
export type ForgeKey = keyof typeof en

/** Simplified Chinese counterpart. */
export const zh: Record<ForgeKey, string> = {
  title: '代码评审', close: '关闭代码评审', url: '变更请求 URL', read: '读取变更请求',
  intro: '使用当前会话的权限读取拉取请求或合并请求。',
  idle: '粘贴受支持的变更请求 URL 后点击读取。打开此面板不会连接代码托管平台。',
  loading: '正在读取代码评审…', failed: '无法读取代码评审。请检查代码托管 CLI 和登录状态，再手动读取。',
  ownerRequired: '仅 Host 所有者可以读取代码评审。', sessionUnavailable: '请先打开此会话，再读取代码评审。',
  unsupported: '已配置的提供方均不支持此变更请求 URL。', stale: '变更请求的 head 已改变。请重新读取后再评审。',
  emptyChecks: '未返回检查项。', checks: '检查', discussions: '讨论', emptyDiscussions: '未返回讨论。',
  diff: '变更', emptyDiff: '未返回差异。', head: 'Head 版本', base: 'Base 版本', state: '状态', draft: '草稿',
  'check.pending': '等待中', 'check.success': '通过', 'check.failure': '失败', 'check.skipped': '已跳过',
  'discussion.resolved': '已解决', 'discussion.open': '未解决',
  writesUnsupported: '已安装的 GitHub 和 GitLab 提供方不支持评审写入。',
  writesDefault: '外部写入默认关闭。此面板不会登录、发帖、合并或更改检出目录。',
}
