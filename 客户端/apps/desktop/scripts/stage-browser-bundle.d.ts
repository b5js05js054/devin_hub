/**
 * Copy the browser package into a Windows runtime and record its local dependency.
 * @param root - Disposable Desktop runtime project with its CLI materialized.
 * @param platform - Target platform of the prepared runtime, not the build host.
 * @returns Package names to include in the runtime inventory.
 */
export declare function stageDesktopBrowserBundle(root: string, platform: NodeJS.Platform): string[];
//# sourceMappingURL=stage-browser-bundle.d.ts.map