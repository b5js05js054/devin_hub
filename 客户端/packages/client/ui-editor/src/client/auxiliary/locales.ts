/** Copy owned by the read-only IDE auxiliary tools. */
import { gitReviewEn, gitReviewZh } from './GitTools/locales.ts'
import { languageEditEn, languageEditZh } from './LanguageTools/locales.ts'

export const zh = {
  ...languageEditZh,
  ...gitReviewZh,
  title: '工作区工具', git: 'Git', language: '语言工具',
  refreshGit: '刷新 Git 状态', gitIdle: '刷新以查看磁盘上的 Git 状态',
  staged: '已暂存（{count}）', unstaged: '未暂存（{count}）', untracked: '未跟踪（{count}）',
  openFile: '打开 {path}', clean: '工作区没有 Git 改动', detached: '分离的 HEAD', unborn: '尚无提交',
  gitTruncated: '仅显示部分工作区文件，刷新不会扩大查询范围',
  untrackedNote: '未跟踪文件没有 Git 基准，不提供差异预览',
  viewDiff: '查看 {path} 的差异', diff: '差异', stagedDiff: '已暂存差异：{path}', unstagedDiff: '未暂存差异：{path}',
  emptyPatch: '没有可显示的文本差异', binaryPatch: '二进制文件，无法预览文本差异',
  loading: '正在查询…', cancel: '取消查询',
  savedOnly: '定义、引用和诊断查询使用磁盘上已保存的文件',
  dirty: '请先保存文件，再查询定义、引用或诊断', noFile: '先打开一个文件以使用语言工具',
  noCursor: '移动光标以查询定义或引用', languageIdle: '选择一项语言查询',
  definition: '转到定义', references: '查找引用', diagnostics: '检查诊断',
  noDefinition: '没有找到定义', noReferences: '没有找到引用', noDiagnostics: '没有诊断问题',
  languageTruncated: '部分结果已省略（超出工作区或主机上限）',
  error: '错误', warning: '警告', information: '信息', hint: '提示',
  notRepository: '当前工作区不是 Git 仓库', gitUnavailable: '主机未提供可用的 Git',
  sessionUnavailable: '会话尚未就绪，请稍后刷新', languageUnavailable: '当前文件没有可用的语言服务',
  denied: '没有权限读取当前工作区', outsideWorkspace: '文件不在当前工作区内',
  notFound: '文件已不存在，请刷新文件列表', notFile: '请选择普通文件，不能查询目录或符号链接',
  timeout: '查询超时，请重试', tooLarge: '结果超过主机读取上限',
  readFailed: '查询失败，请重试',
} as const

/** Typed dictionary keys shared by both languages. */
export type AuxiliaryLocaleKey = keyof typeof zh

/** English auxiliary tool copy. */
export const en: Record<AuxiliaryLocaleKey, string> = {
  ...languageEditEn,
  ...gitReviewEn,
  title: 'Workspace tools', git: 'Git', language: 'Language tools',
  refreshGit: 'Refresh Git status', gitIdle: 'Refresh to inspect Git status on disk.',
  staged: 'Staged ({count})', unstaged: 'Unstaged ({count})', untracked: 'Untracked ({count})',
  openFile: 'Open {path}', clean: 'No Git changes in the workspace.', detached: 'Detached HEAD', unborn: 'No commits yet',
  gitTruncated: 'Only some workspace files are shown; refreshing does not widen the query.',
  untrackedNote: 'Untracked files have no Git baseline; no diff preview is offered.',
  viewDiff: 'View diff for {path}', diff: 'Diff', stagedDiff: 'Staged diff: {path}', unstagedDiff: 'Unstaged diff: {path}',
  emptyPatch: 'No text diff to display.', binaryPatch: 'Binary file; no text diff preview is available.',
  loading: 'Querying…', cancel: 'Cancel query',
  savedOnly: 'Definition, reference and diagnostic queries use saved files on disk.',
  dirty: 'Save the file before querying definitions, references or diagnostics.', noFile: 'Open a file to use language tools.',
  noCursor: 'Move the cursor to query definitions or references.', languageIdle: 'Choose a language query.',
  definition: 'Go to definition', references: 'Find references', diagnostics: 'Check diagnostics',
  noDefinition: 'No definitions found.', noReferences: 'No references found.', noDiagnostics: 'No diagnostics.',
  languageTruncated: 'Some results were omitted (outside the workspace or over the Host limit).',
  error: 'Error', warning: 'Warning', information: 'Information', hint: 'Hint',
  notRepository: 'The current workspace is not a Git repository.', gitUnavailable: 'Git is not available on this Host.',
  sessionUnavailable: 'The session is not ready. Refresh shortly.', languageUnavailable: 'No language service is available for this file.',
  denied: 'Permission to read the workspace was denied.', outsideWorkspace: 'The file is outside this workspace.',
  notFound: 'The file no longer exists. Refresh the file list.', notFile: 'Select a regular file, not a directory or symbolic link.',
  timeout: 'The query timed out. Try again.', tooLarge: 'The result exceeds the Host read limit.',
  readFailed: 'The query failed. Try again.',
}
