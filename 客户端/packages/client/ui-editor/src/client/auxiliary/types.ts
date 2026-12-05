/** Derived props and callbacks for the IDE auxiliary Slot. */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { IdeGitDiff, IdeGitStatus, IdeLanguageDiagnostics, IdeLanguageLocations, IdeLanguagePosition } from '../../host/types.ts'

import type { LanguageEditInjected } from './LanguageTools/remote.ts'

import type { GitReviewInjected } from './GitTools/remote.ts'

/** Session-bound queries; the component owns the cancellation signal. */
export interface AuxiliaryInjected extends LanguageEditInjected, GitReviewInjected {
  readonly readGitStatus: (signal: AbortSignal) => Promise<IdeGitStatus>
  readonly readGitDiff: (path: string, staged: boolean, signal: AbortSignal) => Promise<IdeGitDiff>
  readonly findDefinition: (path: string, position: IdeLanguagePosition, signal: AbortSignal) => Promise<IdeLanguageLocations>
  readonly findReferences: (path: string, position: IdeLanguagePosition, signal: AbortSignal) => Promise<IdeLanguageLocations>
  readonly readDiagnostics: (path: string, signal: AbortSignal) => Promise<IdeLanguageDiagnostics>
}

/** The registered component receives only framework-derived shares. */
export type AuxiliaryProps = PropsRuntime<'ide.workspace.auxiliary'> & PropsLocale<'ideAuxiliary'> & InjectFace<AuxiliaryInjected>
