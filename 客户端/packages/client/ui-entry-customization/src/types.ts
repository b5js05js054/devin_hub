/** Entry menu slots; the shell regions own their render sites and More buttons. */
import type {} from '@deepseek-ai/dsh-client-ui-slots'

/** Dismiss the containing menu before a navigation action. */
export interface EntryMenuOwner { readonly onDismiss: () => void }
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'sidebar.panellist.actions': { kind: 'list'; scope: 'root'; owner: EntryMenuOwner }
    'conversation.session.header.views.actions': { kind: 'list'; scope: 'root'; owner: EntryMenuOwner }
    'sidebar.right.tab.guide.actions': { kind: 'list'; scope: 'root'; owner: EntryMenuOwner }
  }
}
