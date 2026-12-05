/** User-facing labels for explicit language operations, diff review and conflict recovery. */
export const languageEditEn = {
  editCompletion: 'Completions', editRename: 'Preview rename', editName: 'New symbol name', editActions: 'Code actions',
  editPreview: 'Preview changes', editConfirm: 'Apply to drafts', editDismiss: 'Dismiss preview', editNone: 'No applicable edits at this position.',
  editIncomplete: 'Some suggestions are unavailable. Only complete text edits can be applied.',
  editMoved: 'The cursor or editor text changed. Request a new preview.',
  editConflict: 'A document changed. Review the current text and request a new preview.',
  editUnsupported: 'The configured language server does not offer this text edit.', editApplied: 'Changes applied to editor drafts. Save the files to write them to disk.',
  editChanges: '{count} files', editBefore: 'Remove', editAfter: 'Insert', editChoose: 'Choose a suggestion', editApplying: 'Checking document versions…',
  editBuffer: 'Language edits use the current editor text. Review changes before applying them to drafts.',
} as const

export const languageEditZh: Record<keyof typeof languageEditEn, string> = {
  editCompletion: '代码补全', editRename: '预览重命名', editName: '新的符号名', editActions: '代码操作',
  editPreview: '更改预览', editConfirm: '应用到草稿', editDismiss: '关闭预览', editNone: '当前位置没有可应用的编辑。',
  editMoved: '光标或编辑器内容已变化。请重新请求预览。',
  editIncomplete: '部分建议不可用。仅可应用完整的文本更改。', editConflict: '文档已更改。请核对当前内容，然后重新请求预览。',
  editUnsupported: '已配置的语言服务器不提供这项文本编辑。', editApplied: '更改已应用到编辑器草稿。保存文件即可写入磁盘。',
  editChanges: '{count} 个文件', editBefore: '移除', editAfter: '插入', editChoose: '选择建议', editApplying: '正在核对文档版本…',
  editBuffer: '语言编辑使用当前编辑器的内容。核对预览后可将更改应用到草稿。',
}
