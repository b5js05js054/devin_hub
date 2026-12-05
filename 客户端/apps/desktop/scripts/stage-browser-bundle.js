/** Stage the Windows browser provider without selecting it in a user's profile. */
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const PACKAGE_NAME = 'dsh-computer-use-win';
/**
 * Copy the browser package into a Windows runtime and record its local dependency.
 * @param root - Disposable Desktop runtime project with its CLI materialized.
 * @param platform - Target platform of the prepared runtime, not the build host.
 * @returns Package names to include in the runtime inventory.
 */
export function stageDesktopBrowserBundle(root, platform) {
    if (platform !== 'win32')
        return [];
    const source = resolve(import.meta.dirname, '..', 'bundled-plugins', PACKAGE_NAME);
    const bundle = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
    if (bundle.name !== PACKAGE_NAME || typeof bundle.version !== 'string') {
        throw new Error(`desktop runtime: invalid browser bundle manifest in ${source}`);
    }
    const modules = join(root, 'node_modules');
    const anchor = join(root, 'package.json');
    const manifest = JSON.parse(readFileSync(anchor, 'utf8'));
    cpSync(source, join(modules, PACKAGE_NAME), {
        recursive: true, force: false, errorOnExist: true,
        filter: path => path !== join(source, 'tests'),
    });
    manifest.dependencies = { ...manifest.dependencies, [bundle.name]: bundle.version };
    writeFileSync(anchor, JSON.stringify(manifest, undefined, 2) + '\n');
    return [bundle.name];
}
//# sourceMappingURL=stage-browser-bundle.js.map