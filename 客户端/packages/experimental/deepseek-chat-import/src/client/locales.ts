/** Typed English and Chinese importer copy. */
export const en = { action: 'Import DeepSeek chats', file: 'Export ZIP', submit: 'Import', workspace: 'Workspace',
  title: 'Import DeepSeek chats', close: 'Close', pending: 'Importing…', progress: 'Imported {done} / {total}',
  failed: 'Import stopped. Sessions already written are kept; check the session list before importing again.',
  tooLarge: 'This ZIP exceeds the Host upload limit.', done: 'Imported sessions',
  privacy: 'Only the Host owner may import. The ZIP stays on this Host; import sends no model request.',
} as const
/** Key shared by both importer dictionaries. */
export type ImportKey = keyof typeof en
/** Simplified Chinese copy with the complete English key set. */
export const zh: Record<ImportKey, string> = { action: '导入 DeepSeek 聊天', file: '导出 ZIP', submit: '导入', workspace: '工作区',
  title: '导入 DeepSeek 聊天', close: '关闭', pending: '导入中…', progress: '已导入 {done} / {total}',
  failed: '导入已停止。已写入的会话会保留；再次导入前请先检查会话列表。',
  tooLarge: '此 ZIP 超过 Host 上传限制。', done: '已导入会话',
  privacy: '仅 Host 拥有者可导入。ZIP 只在此 Host 处理；导入不会发送模型请求。',
}
