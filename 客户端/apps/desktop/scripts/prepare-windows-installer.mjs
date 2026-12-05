/** Compile the x86 NSIS helper with MSVC and flatten the installer artwork to 24-bit BMP. */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'

const { values } = parseArgs({ options: {
  output: { type: 'string' }, 'compile-progress-only': { type: 'boolean' }, 'test-progress': { type: 'boolean' },
} })
const output = resolve(values.output ?? join(import.meta.dirname, '../.desktop-build/targets/win-x64/installer-ui'))
const installer = resolve(import.meta.dirname, '../installer')
const tests = resolve(import.meta.dirname, '../tests')
mkdirSync(output, { recursive: true })

const vswhere = join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio/Installer/vswhere.exe')
const visualStudio = execFileSync(vswhere, ['-latest', '-products', '*', '-requires',
  'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath', '-utf8'],
{ encoding: 'utf8', windowsHide: true }).trim()
if (!visualStudio) throw new Error('Windows installer preparation requires Visual Studio C++ Build Tools and a Windows SDK.')

// Keep the batch file ASCII. Windows passes the paths in the Unicode environment and working directory.
const compile = ['@echo off', 'call "%INSTALLER_VCVARS%" >nul', 'if errorlevel 1 exit /b %errorlevel%',
  'cl /nologo /LD /MT /O1 /W4 /WX /EHsc "%INSTALLER_SOURCE%\\window-frame.cpp" /Fowindow-frame.obj /link /OUT:window-frame.dll /IMPLIB:window-frame.lib user32.lib comctl32.lib dwmapi.lib gdiplus.lib ole32.lib shell32.lib uuid.lib advapi32.lib',
  'if errorlevel 1 exit /b %errorlevel%']
const probes = [
  ['data-cleanup-test', 'windows-uninstall-data', ' /link shell32.lib ole32.lib uuid.lib advapi32.lib'],
  ['progress-test', 'windows-installer-progress', ''],
  ['presentation-test', 'windows-installer-presentation', ' /link window-frame.lib user32.lib'],
  ['extract-report-test', 'windows-installer-extract-report', ' /link window-frame.lib user32.lib shell32.lib'],
]
if (values['compile-progress-only'] || values['test-progress']) {
  for (const [name, source, libraries] of probes) {
    compile.push(`cl /nologo /MT /W4 /WX /EHsc "%INSTALLER_TESTS%\\${source}.cpp" /Fo${name}.obj /Fe${name}.exe${libraries}`,
      'if errorlevel 1 exit /b %errorlevel%')
  }
}
writeFileSync(join(output, 'compile-frame.cmd'), `${compile.join('\r\n')}\r\n`, 'ascii')
execFileSync(process.env.ComSpec, ['/d', '/v:off', '/c', '.\\compile-frame.cmd'], { cwd: output, stdio: 'inherit', windowsHide: true,
  env: { ...process.env, INSTALLER_VCVARS: join(visualStudio, 'VC/Auxiliary/Build/vcvars32.bat'), INSTALLER_SOURCE: installer, INSTALLER_TESTS: tests },
})
if (values['test-progress']) {
  for (const [name] of probes) {
    execFileSync(join(output, `${name}.exe`), name === 'data-cleanup-test' ? [join(output, `cleanup-${randomUUID()}`)] : [],
      { cwd: output, stdio: 'inherit', windowsHide: true })
  }
}

for (const name of ['brand', 'brand-2x', 'brand-dark', 'brand-dark-2x', 'uninstaller-sidebar']) {
  const { data, info: { width, height } } = await sharp(join(installer, 'assets', `${name}.png`))
    .flatten({ background: name.includes('dark') ? '#151517' : '#ffffff' }).raw().toBuffer({ resolveWithObject: true })
  // BITMAPINFOHEADER, followed by bottom-up BGR scanlines aligned to four bytes.
  const stride = Math.ceil(width * 3 / 4) * 4
  const pixelOffset = 14 + 40
  const bmp = Buffer.alloc(pixelOffset + stride * height)
  bmp.write('BM')
  bmp.writeUInt32LE(bmp.length, 2)
  bmp.writeUInt32LE(pixelOffset, 10)
  bmp.writeUInt32LE(40, 14)
  bmp.writeInt32LE(width, 18)
  bmp.writeInt32LE(height, 22)
  bmp.writeUInt16LE(1, 26)
  bmp.writeUInt16LE(24, 28)
  bmp.writeUInt32LE(stride * height, 34)
  for (let y = 0; y < height; y++) {
    let dest = pixelOffset + (height - y - 1) * stride
    for (let src = y * width * 3; src < (y + 1) * width * 3; src += 3) {
      bmp[dest++] = data[src + 2]
      bmp[dest++] = data[src + 1]
      bmp[dest++] = data[src]
    }
  }
  writeFileSync(join(output, `${name}.bmp`), bmp)
}
writeFileSync(join(output, 'installer-entry.nsh'), [
  '!define INSTALLER_BUILD_DIR "${__FILEDIR__}"',
  `!include "${join(import.meta.dirname, 'installer.nsh')}"`,
  '',
].join('\n'))
console.log(`Prepared native installer resources: ${output}`)
