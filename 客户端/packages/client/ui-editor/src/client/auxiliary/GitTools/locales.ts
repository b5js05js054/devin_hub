/** Owner-visible copy for Git proposals, confirmations and refusal paths. */
export const gitReviewEn = {
  gitChanges: 'Git changes', gitOperation: 'Operation', gitStage: 'Stage saved files', gitCommit: 'Commit staged files',
  gitCreate: 'Create local branch', gitSwitch: 'Switch local branch', gitMessage: 'Commit message', gitBranchName: 'Local branch name',
  gitSelect: 'Files to include', gitNoFiles: 'No eligible files for this operation.', gitPrepare: 'Review operation', gitAccept: 'Confirm operation',
  gitDiscard: 'Cancel review', gitInspect: 'Review before confirming', gitWorkspace: 'Workspace', gitFrom: 'Current branch', gitTarget: 'Target branch',
  gitBase: 'Current commit', gitTip: 'Target commit', gitAuthor: 'Author', gitCompleted: 'Git operation completed.',
  gitNoPatch: 'This operation changes only the local branch reference.', gitReading: 'Preparing the review…', gitApplying: 'Applying the confirmation…',
  gitStale: 'Review the current Git state again.', gitExpired: 'This review expired. Prepare a new review.',
  gitDenied: 'This operation requires the owner and a writable workspace session.', gitProtected: 'This branch is protected.',
  gitDirty: 'Switching branches requires a clean worktree and index. Save your changes first.',
  gitIdentity: 'Configure the repository commit name and email before reviewing.', gitConfig: 'This repository configuration is unsupported for reviewed writes.',
  gitUnsafe: 'Git refused this selection or repository state. Refresh and review again.',
  gitUncertain: 'The operation did not return a receipt. Refresh Git status before retrying.',
  gitUnavailableReview: 'The review could not be prepared. Refresh Git status and check the repository.',
} as const

/** Chinese Git review labels in the IDE auxiliary namespace. */
export const gitReviewZh: Record<keyof typeof gitReviewEn, string> = {
  gitChanges: 'Git 更改', gitOperation: '操作', gitStage: '暂存已保存文件', gitCommit: '提交已暂存文件',
  gitCreate: '创建本地分支', gitSwitch: '切换本地分支', gitMessage: '提交说明', gitBranchName: '本地分支名',
  gitSelect: '包含的文件', gitNoFiles: '这项操作没有可选文件。', gitPrepare: '审阅操作', gitAccept: '确认执行',
  gitDiscard: '取消审阅', gitInspect: '确认前审阅', gitWorkspace: '工作区', gitFrom: '当前分支', gitTarget: '目标分支',
  gitBase: '当前提交', gitTip: '目标提交', gitAuthor: '作者', gitCompleted: 'Git 操作已完成。',
  gitNoPatch: '此操作仅更改本地分支引用。', gitReading: '正在准备审阅…', gitApplying: '正在执行确认的操作…',
  gitStale: '请重新审阅当前 Git 状态。', gitExpired: '审阅已失效，请重新审阅。', gitDenied: '此操作需要工作区所有者及可写会话。',
  gitProtected: '这个分支受保护。', gitDirty: '切换分支需要干净的工作树和暂存区，请先处理已有改动。',
  gitIdentity: '请先配置此仓库的提交用户名和邮箱。', gitConfig: '此仓库的配置不支持可审阅写入。',
  gitUnsafe: '当前选区或仓库状态不支持此操作，请刷新后重新审阅。',
  gitUncertain: '未取得操作回执，请刷新 Git 状态后再决定是否重试。', gitUnavailableReview: '无法准备审阅，请刷新 Git 状态并检查仓库。',
}
