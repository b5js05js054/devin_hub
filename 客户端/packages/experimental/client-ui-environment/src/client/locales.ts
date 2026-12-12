/** Typed copy for the optional execution-environment selector. */
export const en = {
  title: 'Execution environment', hosts: 'Execution host', directory: 'Working directory',
  description: 'Choose where future tool calls run. This does not move the workspace, sign in, or change permissions.',
  confirm: 'Confirm environment', cancel: 'Cancel', close: 'Close', retry: 'Reload environments',
  loading: 'Loading environments…', saving: 'Confirming environment…', empty: 'No execution hosts are registered. Reload after a host is configured.',
  local: 'Local', unselected: 'Choose a host', directoryHint: 'Enter a directory on the selected host',
  unavailable: 'The environment could not be read or confirmed. Reload to check the current selection before trying again.',
  refused: 'The directory or saved selection is invalid. Enter a valid directory and confirm again.',
  denied: 'Only the Host owner can select execution environments.',
  sessionUnavailable: 'Open the main conversation before selecting its execution environment.',
  current: 'Current selection',
} as const

/** Dictionary keys owned by this feature. */
export type EnvironmentLocaleKey = keyof typeof en

/** Chinese copy has exactly the English dictionary keys. */
export const zh: Record<EnvironmentLocaleKey, string> = {
  title: '执行环境', hosts: '执行主机', directory: '工作目录',
  description: '选择后续工具调用的执行位置。此操作不会移动工作区、登录账号或更改权限。',
  confirm: '确认环境', cancel: '取消', close: '关闭', retry: '重新加载环境',
  loading: '正在加载环境…', saving: '正在确认环境…', empty: '尚未注册执行主机，请在配置主机后重新加载。',
  local: '本地', unselected: '选择主机', directoryHint: '输入所选主机上的目录',
  unavailable: '无法读取或确认环境。请先重新加载以核对当前选择，再重试。',
  refused: '目录或已保存的环境无效，请输入有效目录后再次确认。',
  denied: '只有主机所有者可以选择执行环境。',
  sessionUnavailable: '请先打开主会话，再选择执行环境。',
  current: '当前选择',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Optional execution-host selector copy. */
    environmentSelector: EnvironmentLocaleKey
  }
}
