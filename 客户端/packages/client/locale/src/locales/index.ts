/**
 * The eight common-namespace dictionaries. zh is the source of truth for the
 * key set (Chinese-first repo convention); en is checked complete against it
 * — a missing or extra en key is a compile error.
 */
export { zh } from './zh.ts'
export { en } from './en.ts'
export { ja } from './ja.ts'
export { es } from './es.ts'
export { fr } from './fr.ts'
export { de } from './de.ts'
export { ru } from './ru.ts'
export { pt } from './pt.ts'
export type { CommonKey } from './zh.ts'
