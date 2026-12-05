import { fileURLToPath } from 'node:url';

// Electron reads ASAR entries directly. PowerShell, Python and the native host need the on-disk package.
export function nativePackagePath(url) {
  const file = fileURLToPath(url);
  return process.versions.electron
    ? file.replace(/([\\/])app\.asar(?=[\\/]dsh[\\/]node_modules[\\/]dsh-computer-use-win(?:[\\/]|$))/i, '$1app.asar.unpacked')
    : file;
}
