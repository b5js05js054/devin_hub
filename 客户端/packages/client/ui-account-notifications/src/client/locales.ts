/** Notification lifecycle and missing-service copy. */
export const en = { unavailable: 'Account notifications are unavailable in this deployment. No notification service is connected.',
  loading: 'Reading account notifications…', failed: 'Could not read account notifications. Try again.', retry: 'Retry', close: 'Dismiss notification' }
export const zh: Record<keyof typeof en, string> = { unavailable: '此部署暂不支持账号通知，未连接通知服务。',
  loading: '正在读取账号通知…', failed: '无法读取账号通知，请重试。', retry: '重试', close: '关闭通知' }
