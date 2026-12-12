/** Original-file action copy. */
export const zh = {
  copyImage: '复制图片', download: '下载原文件', saveAs: '原文件另存为…', saved: '原文件已保存', requested: '已向浏览器请求下载原文件',
  copied: '图片已复制', reveal: '显示文件位置', saveFailed: '无法保存原文件，请检查权限后重试',
  copyFailed: '无法复制图片，请检查剪贴板权限后重试', revealFailed: '无法定位已保存文件，请检查文件是否仍存在',
}
/** Typed action keys. */
export type FileActionKey = keyof typeof zh
/** English copy. */
export const en: Record<FileActionKey, string> = {
  copyImage: 'Copy image', download: 'Download original', saveAs: 'Save original as…', saved: 'Original file saved', requested: 'Original file download requested',
  copied: 'Image copied', reveal: 'Show file location', saveFailed: 'Unable to save the original. Check access and try again.',
  copyFailed: 'Unable to copy the image. Check clipboard access and try again.', revealFailed: 'Unable to show the saved file. Check that it still exists.',
}
