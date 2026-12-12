import { zoomEn, zoomZh } from '../zoom/locales.ts'

/** Locale-owned image renderer labels and status text. */
export const zh = {
  ...zoomZh,
  title: '图片',
  preview: '图片预览：{name}',
  loading: '文档渲染中...',
  failed: '无法显示这张图片',
  copyImage: '复制图片',
  dragImage: '拖入输入框添加原图',
  dragOriginal: '拖出原文件',
  exportFailed: '无法准备原文件，请重新加载图片后重试',
  imageDragUnavailable: '当前会话无法接收原图，请在主聊天输入框可用时重试',
  imageCopied: '图片已复制，可粘贴到输入框',
  imageCopyFailed: '无法复制图片，请重新加载图片或使用下载',
  unsupported: '图片预览需要完整文件内容',
} satisfies Record<string, string>

/** Image renderer dictionary keys. */
export type ImagePreviewKey = keyof typeof zh

/** English dictionary with the same keys as the Chinese dictionary. */
export const en = {
  ...zoomEn,
  title: 'Image',
  preview: 'Image preview: {name}',
  loading: 'Rendering document...',
  failed: 'This image could not be displayed.',
  copyImage: 'Copy image',
  dragImage: 'Drag to the message box to attach the original',
  dragOriginal: 'Drag original file out',
  exportFailed: 'Unable to prepare the original. Reload the image and try again.',
  imageDragUnavailable: 'This conversation cannot accept the original image. Try again when the main message box is available.',
  imageCopied: 'Image copied. Paste it into the message box.',
  imageCopyFailed: 'Could not copy the image. Reload it or download the original.',
  unsupported: 'Image preview requires the complete file contents.',
} satisfies Record<ImagePreviewKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Image preview selection, accessible name, and status text. */
    sidebarImage: ImagePreviewKey
  }
}
