/** `goal` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'recovery.loading': '正在读取目标…',
  'recovery.unavailable': '无法读取此会话的目标，请重新打开会话后再试。',
  'recovery.empty': '此会话没有目标。',
  'recovery.complete': '目标已完成',
  'recovery.disarmed': '等待你重新授权续跑',
  'recovery.unknown': '尚未确认续跑授权。可重新打开此页查看。',
  'recovery.rounds': '已启动 {count} / {limit} 轮',
  'recovery.exhausted': '轮数已用尽。请先在会话中提高轮数上限。',
  'recovery.denied': '你没有查看此目标的权限。',
  'recovery.readOnly': '你可以查看此目标。续跑需要恢复权限。',
  'recovery.authorize': '授权目标继续运行',
  'recovery.pending': '正在授权…',
  'recovery.accepted': '已提交授权',
  'recovery.failed': '无法确认授权结果。请核对此目标的最新状态后再试。',
  'phase.active': '进行中的目标',
  'phase.active.disarmed': '已暂停的目标',
  'phase.paused': '已暂停的目标',
  'phase.blocked': '受阻的目标',
  'objective.aria': '目标内容',
  'commandInput.aria': '指令输入',
  'action.save': '保存目标',
  'action.cancel': '取消编辑',
  'action.pause': '暂停目标',
  'action.resume': '恢复目标',
  'action.edit': '编辑目标',
  'action.clear': '清除目标',
} satisfies Record<string, string>

/** The goal namespace key union. */
export type GoalKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'recovery.loading': 'Reading the goal…',
  'recovery.unavailable': 'Could not read this session’s goal. Reopen the session to try again.',
  'recovery.empty': 'This session has no goal.',
  'recovery.complete': 'Goal complete',
  'recovery.disarmed': 'Waiting for your authorization to continue',
  'recovery.unknown': 'Continuation status is unconfirmed. Reopen this page to check again.',
  'recovery.rounds': '{count} of {limit} rounds started',
  'recovery.exhausted': 'The round limit was reached. Increase it in the conversation before continuing.',
  'recovery.denied': 'You do not have permission to view this goal.',
  'recovery.readOnly': 'You can view this goal. Continuing requires resume permission.',
  'recovery.authorize': 'Authorize goal continuation',
  'recovery.pending': 'Authorizing…',
  'recovery.accepted': 'Authorization sent',
  'recovery.failed': 'Could not confirm authorization. Check the latest goal state before trying again.',
  'phase.active': 'Ongoing Goal',
  'phase.active.disarmed': 'Inactive Goal',
  'phase.paused': 'Paused Goal',
  'phase.blocked': 'Blocked Goal',
  'objective.aria': 'Goal objective',
  'commandInput.aria': 'Command input',
  'action.save': 'Save goal',
  'action.cancel': 'Cancel edit',
  'action.pause': 'Pause goal',
  'action.resume': 'Resume goal',
  'action.edit': 'Edit goal',
  'action.clear': 'Clear goal',
} satisfies Record<GoalKey, string>
