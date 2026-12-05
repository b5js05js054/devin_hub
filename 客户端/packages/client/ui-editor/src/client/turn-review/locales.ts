/** Checkpoint history, file impact and confirmed restore messages. */
export const zh = {
  title: '工作区检查点', refresh: '刷新检查点', idle: '刷新以查看本会话保留的检查点。',
  empty: '本会话还没有可用的检查点。', unavailable: '主机上没有此会话的检查点记录。', loading: '正在读取检查点…', applying: '正在恢复文件…',
  previewTurn: '预览第 {turn} 轮', counts: '该轮涉及 {count} 个文件', preview: '恢复到第 {turn} 轮开始前',
  scope: '只恢复列出的磁盘文件。Shell 命令、网络请求和外部系统的副作用需另行处理。',
  cancel: '取消预览', confirm: '确认恢复文件', dirty: '请先保存或放弃当前文件中尚未保存的编辑。',
  incomplete: '记录不完整或会话正在执行。无法确认此次恢复。',
  unavailablePlan: '没有可确认的文件改动。', failure: '无法读取检查点。请刷新后重试。',
  unknown: '未收到主机的确认结果。请刷新检查点查看上次恢复结果并核对磁盘文件。',
  applied: '文件恢复完成。', blocked: '恢复已停止。请核对每个文件的结果。', partial: '部分文件已恢复。请核对每个文件的结果。',
  restore: '将恢复', unchanged: '内容相同', conflict: '文件已被外部修改', unsupported: '缺少可验证的文件历史',
  failed: '无法确认结果，请核对磁盘文件', restored: '已恢复', denied: '权限不足', skipped: '已跳过', writer: '写入会话 {id}', bytes: '{before} → {after} 字节',
  last: '上次恢复结果',
}

/** Typed keys shared by both locales. */
export type CheckpointLocaleKey = keyof typeof zh

/** English checkpoint review messages. */
export const en: Record<CheckpointLocaleKey, string> = {
  title: 'Workspace checkpoints', refresh: 'Refresh checkpoints', idle: 'Refresh to view checkpoints retained for this session.',
  empty: 'This session has no checkpoints yet.', unavailable: 'The host has no checkpoint history for this session.', loading: 'Reading checkpoints…', applying: 'Restoring files…',
  previewTurn: 'Preview turn {turn}', counts: '{count} files in this turn', preview: 'Restore to before turn {turn}',
  scope: 'Only the listed files on disk can be restored. Shell commands, network requests and changes in external systems require separate handling.',
  cancel: 'Cancel preview', confirm: 'Confirm file restore', dirty: 'Save or discard your edits to the current file before restoring.',
  incomplete: 'The history is incomplete or the session is running. This restore cannot be confirmed.',
  unavailablePlan: 'There are no file changes to confirm.', failure: 'Cannot read checkpoints. Refresh and try again.',
  unknown: 'The host did not return a confirmation result. Refresh checkpoints to check the last restore and inspect the files on disk.',
  applied: 'File restore complete.', blocked: 'Restore stopped. Check each file’s result.', partial: 'Some files were restored. Check each file’s result.',
  restore: 'Will restore', unchanged: 'Already matches', conflict: 'Changed externally', unsupported: 'No verifiable file history',
  failed: 'Could not verify the result. Check the file on disk.', restored: 'Restored', denied: 'Permission denied', skipped: 'Skipped', writer: 'Writer session {id}', bytes: '{before} → {after} bytes',
  last: 'Last restore result',
}
