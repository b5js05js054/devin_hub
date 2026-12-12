/** The shell's single React 18 installation; bare imports remain external until the existing Vite assembly. */
import * as React from 'react'
import * as ReactJsxRuntime from 'react/jsx-runtime'
import * as ReactDom from 'react-dom'
import * as ReactDomClient from 'react-dom/client'
import * as ReactVirtual from '@tanstack/react-virtual'

/** Exact five library namespaces shared by static and dynamic Client consumers. */
export interface SharedReactModules {
  readonly react: typeof React
  readonly 'react/jsx-runtime': typeof ReactJsxRuntime
  readonly 'react-dom': typeof ReactDom
  readonly 'react-dom/client': typeof ReactDomClient
  readonly '@tanstack/react-virtual': typeof ReactVirtual
}

/**
 * Return this shell build's library references without constructing another runtime.
 * @returns The five shared module namespaces.
 */
export function getReactModules(): SharedReactModules {
  return { react: React, 'react/jsx-runtime': ReactJsxRuntime, 'react-dom': ReactDom,
    'react-dom/client': ReactDomClient, '@tanstack/react-virtual': ReactVirtual }
}
