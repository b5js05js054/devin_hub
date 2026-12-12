/** User-chosen interface location, independent of generated package identity. */
export type CreationLocation = 'sidebar-left' | 'sidebar-right' | 'page'

/** Logged proposal fields validated before creation. */
export interface CreationDetails { readonly slot: CreationLocation; readonly initialContent?: string }
