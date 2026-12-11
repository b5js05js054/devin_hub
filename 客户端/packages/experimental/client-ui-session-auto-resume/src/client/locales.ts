/** `sessionAutoResume` namespace dictionaries for the Session recovery card. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'sessionAutoResume'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'panel.label': '会话恢复',
  'ask.heading.one': '{count} 个会话因重启中断',
  'ask.heading.other': '{count} 个会话因重启中断',
  'ask.hint.settled': '继续时会告知模型发生过重启',
  'ask.hint.unsettled': '上次启动后很快就退出了，因此没有自动继续会话。请选择要继续的会话',
  'ask.resume': '继续所选（{count}）',
  'ask.selectAll': '全选',
  'ask.bulkHint': '会话较多，只能全部继续或全部不继续',
  'ask.resumeAll': '全部继续',
  'ask.dismiss': '全部不继续',
  'progress.running': '正在继续会话 {done}/{total}',
  'progress.done.one': '已继续 {count} 个会话',
  'progress.done.other': '已继续 {count} 个会话',
  'progress.partial': '已继续 {resumed}/{total} 个会话，{failed} 个失败',
  'progress.close': '关闭',
  'earlier.title': '{time} 重启后的恢复',
  'status.queued': '等待中',
  'status.resuming': '正在继续',
  'status.resumed': '已继续',
  'status.failed': '继续失败',
  'failure.session/agent-busy': '会话正忙，请稍后再继续',
  'failure.session/writer-held': '另一个应用实例正在使用此会话',
  'failure.SESSION_AUTO_RESUME_UNFLUSHED': '继续消息可能未保存',
  'failure.other': '无法继续：{message}',
  'failure.decision': '无法保存恢复决定，请重试',
  'session.untitled': '未命名会话',
  'session.open': '打开会话：{title}',
} satisfies Record<string, string>

/** The namespace key union. */
export type SessionAutoResumeKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Session recovery card copy. */
    sessionAutoResume: SessionAutoResumeKey
  }
}

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'panel.label': 'Session recovery',
  'ask.heading.one': '{count} session was interrupted by a restart',
  'ask.heading.other': '{count} sessions were interrupted by a restart',
  'ask.hint.settled': 'The model in each continued session is told about the restart.',
  'ask.hint.unsettled': 'The app quit soon after it last started, so sessions were not continued automatically. Choose which to continue.',
  'ask.resume': 'Continue selected ({count})',
  'ask.selectAll': 'Select all',
  'ask.bulkHint': 'With this many sessions, you can only continue all or none.',
  'ask.resumeAll': 'Continue all',
  'ask.dismiss': 'Don\'t continue',
  'progress.running': 'Continuing sessions {done}/{total}',
  'progress.done.one': 'Continued {count} session',
  'progress.done.other': 'Continued {count} sessions',
  'progress.partial': '{resumed} of {total} sessions continued, {failed} failed',
  'progress.close': 'Close',
  'earlier.title': 'Restart at {time}',
  'status.queued': 'Waiting',
  'status.resuming': 'Continuing',
  'status.resumed': 'Continued',
  'status.failed': 'Failed',
  'failure.session/agent-busy': 'The session is busy. Try continuing it later.',
  'failure.session/writer-held': 'Another instance of the app is using this session.',
  'failure.SESSION_AUTO_RESUME_UNFLUSHED': 'The continuation message may not have been saved.',
  'failure.other': 'Could not continue: {message}',
  'failure.decision': 'Could not save the recovery decision. Try again.',
  'session.untitled': 'Untitled session',
  'session.open': 'Open session: {title}',
} satisfies Record<SessionAutoResumeKey, string>
