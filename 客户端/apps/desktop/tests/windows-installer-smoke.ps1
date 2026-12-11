<# Native installation checks use a unique product identity and a private directory. #>
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Installer, [Parameter(Mandatory)][string]$ProductName,
    [Parameter(Mandatory)][string]$RegistryKey,
    [Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-installer-ui.ps1')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
[InstallerCapture]::Initialize()
[InstallerCapture]::ProductName = $ProductName
$installPath = Join-Path $OutputDirectory 'Installed App'
$appPath = Join-Path $installPath ($ProductName + '.exe')
$uninstaller = Join-Path $installPath ('Uninstall ' + $ProductName + '.exe')
$processes = [Collections.Generic.List[Diagnostics.Process]]::new()
$results = [Collections.Generic.List[string]]::new()
$expected = Get-Content (Join-Path $PSScriptRoot 'expected/windows-installer.json') -Raw | ConvertFrom-Json
$localizedCopy = @{ ENGLISH = @{}; SIMPCHINESE = @{} }
Get-Content (Join-Path $PSScriptRoot '../installer/strings.nsh') -Encoding UTF8 | ForEach-Object {
    if ($_ -match '^LangString (INSTALLER_\w+) \$\{LANG_(ENGLISH|SIMPCHINESE)\} "(.*)"$') {
        $localizedCopy[$Matches[2]][$Matches[1]] = $Matches[3]
    }
}
function Wait-Control([Diagnostics.Process]$Process, [string]$Text, [switch]$Dialog) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        if ($Process.HasExited) { throw "Process exited before '$Text': $($Process.ExitCode)" }
        $control = if ($Dialog) { [InstallerCapture]::FindDialogText($Process.Id, $Text) } else { [InstallerCapture]::FindText($Process.Id, $Text) }
        if ($control -ne [IntPtr]::Zero) { return $control }
        Start-Sleep -Milliseconds 25
    } while ($timer.Elapsed.TotalSeconds -lt 30)
    throw "Missing '$Text': $([InstallerCapture]::VisibleText($Process.Id))"
}
function Start-Setup([string]$Theme, [string]$Path = $installPath) {
    $arguments = '/THEME=' + $Theme
    if ($Path) { $arguments += ' /D=' + $Path }
    $process = Start-Process -FilePath $Installer -ArgumentList $arguments -PassThru -WindowStyle Normal
    $processes.Add($process)
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        if ($process.HasExited) { throw "Setup exited: $($process.ExitCode)" }
        if ([InstallerCapture]::HasIncompleteWindow($process.Id)) { throw 'Installer appeared before its page was ready' }
        $window = [InstallerCapture]::Find($process.Id)
        if ($window -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 5
    } while ($timer.Elapsed.TotalSeconds -lt 30)
    if ($window -eq [IntPtr]::Zero) { throw 'Installer welcome window did not appear' }
    $timer.Restart()
    while ([InstallerCapture]::GetProp($window, 'HarnessInstaller.Presented') -eq [IntPtr]::Zero) {
        if ($process.HasExited -or $timer.Elapsed.TotalSeconds -gt 10) { throw 'Installer welcome window was not presented' }
        Start-Sleep -Milliseconds 10
    }
    [InstallerCapture]::Reveal($window)
    $languages = @($localizedCopy.Keys | Where-Object {
        [InstallerCapture]::FindButton($process.Id, $localizedCopy[$_].INSTALLER_INSTALL) -ne [IntPtr]::Zero
    })
    if ($languages.Count -ne 1) { throw "Cannot identify installer language: $([InstallerCapture]::VisibleText($process.Id))" }
    $script:copy = $localizedCopy[$languages[0]]
    [void](Wait-Control $process $copy.INSTALLER_INSTALL)
    return $process
}
function Click-Control([Diagnostics.Process]$Process, [string]$Text) {
    [InstallerCapture]::Click((Wait-Control $Process $Text))
}
function Click-DialogButton([IntPtr]$Dialog, [int]$ButtonId) {
    [InstallerCapture]::Click([InstallerCapture]::GetDlgItem($Dialog, $ButtonId))
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while ([InstallerCapture]::IsWindow($dialog)) {
        if ($timer.Elapsed.TotalSeconds -gt 10) { throw 'Dialog did not close' }
        Start-Sleep -Milliseconds 25
    }
}
function Dismiss([Diagnostics.Process]$Process, [string]$Text) {
    $control = Wait-Control $Process $Text -Dialog
    Click-DialogButton ([InstallerCapture]::TopLevel($control)) 2
}
function Start-TestApp([string]$Path) {
    $testApp = Start-Process -FilePath $Path -PassThru -WindowStyle Hidden
    $processes.Add($testApp)
    [void](Wait-Control $testApp 'Installer test application is running.' -Dialog)
    return $testApp
}
function Close-TestApp([Diagnostics.Process]$App) {
    Dismiss $App 'Installer test application is running.'
    if (-not $App.WaitForExit(10000) -or $App.ExitCode -ne 0) { throw 'Test application did not exit normally' }
}
function Finish-Setup([Diagnostics.Process]$Process, [bool]$Launch, [string]$Theme, [string]$Bounds) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $previous = 0
    $window = [InstallerCapture]::Find($Process.Id)
    while ([InstallerCapture]::FindButton($Process.Id, $copy.INSTALLER_FINISH) -eq [IntPtr]::Zero) {
        if ($Process.HasExited -or $timer.Elapsed.TotalSeconds -gt 30) { throw 'Installer did not complete' }
        $visible = [InstallerCapture]::VisibleText($Process.Id)
        if ($visible.Contains('msctls_progress32') -ne $expected.nativeProgressVisible) { throw 'Stock green progress bar is visible' }
        if ($visible -match 'HarnessInstallerProgress[^\r\n]*?(\d+)%') {
            $percent = [int]$Matches[1]
            if ($percent -lt $previous) { throw 'Installation progress went backwards' }
            if ($percent -eq 100 -and [InstallerCapture]::GetProp($window, 'HarnessInstaller.Succeeded') -eq [IntPtr]::Zero) { throw 'Installation showed 100% before success' }
            $previous = $percent
        }
        Start-Sleep -Milliseconds 25
    }
    if ([InstallerCapture]::GetProp($window, 'HarnessInstaller.CompletedPercent').ToInt32() -ne 100) { throw 'Finish page replaced an incomplete progress bar' }
    $checkbox = Wait-Control $Process $copy.INSTALLER_LAUNCH
    $state = [InstallerCapture]::SendMessage($checkbox, 0xF0, [IntPtr]::Zero, [IntPtr]::Zero).ToInt32()
    if ($state -ne $expected.launchCheckboxState) { throw 'Unexpected launch checkbox default' }
    if (-not $Launch) {
        [InstallerCapture]::Click($checkbox)
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while ([InstallerCapture]::SendMessage($checkbox, 0xF0, [IntPtr]::Zero, [IntPtr]::Zero).ToInt32() -ne 0) {
            if ($timer.Elapsed.TotalSeconds -gt 5) { throw 'Checkbox did not toggle' }
            Start-Sleep -Milliseconds 25
        }
    }
    $window = [InstallerCapture]::Find($Process.Id)
    if ([InstallerCapture]::GetProp($window, 'HarnessInstaller.Stage').ToInt32() -ne 4) { throw 'Installation did not reach cleanup' }
    if ([InstallerCapture]::Bounds($window) -ne $Bounds) { throw 'Completion page moved or resized the installer' }
    [void][InstallerCapture]::Save($window, (Join-Path $OutputDirectory ($Theme + '-finish.png')))
    if ($Launch) {
        $hiddenApp = $appPath + '.hold'
        Move-Item -LiteralPath $appPath -Destination $hiddenApp
        try {
            Click-Control $Process $copy.INSTALLER_FINISH
            Dismiss $Process $copy.INSTALLER_LAUNCH_FAILED
            if (-not [InstallerCapture]::IsWindowVisible($window)) { throw 'Launch failure did not restore the finish page' }
        } finally {
            Move-Item -LiteralPath $hiddenApp -Destination $appPath
        }
        $finish = Wait-Control $Process $copy.INSTALLER_FINISH
        [void][InstallerCapture]::SendMessage($window, 0x28, $finish, [IntPtr]1)
        [void][InstallerCapture]::PostMessage($finish, 0x100, [IntPtr]13, [IntPtr]::Zero)
    } else {
        Click-Control $Process $copy.INSTALLER_FINISH
    }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while ([InstallerCapture]::IsWindowVisible($window)) {
        if ($timer.Elapsed.TotalSeconds -gt 2) { throw 'Finish did not dismiss the installer promptly' }
        Start-Sleep -Milliseconds 25
    }
    if (-not $Process.WaitForExit(10000) -or $Process.ExitCode -ne 0) { throw 'Finish did not exit successfully' }
}
function Wait-SetupInit([Diagnostics.Process]$Process) {
    # Measure the app's exit delay after the archive bootstrap has reached .onInit.
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $mutex = $null
    while (-not [Threading.Mutex]::TryOpenExisting($RegistryKey, [ref]$mutex)) {
        if ($Process.HasExited) { return }
        if ($timer.Elapsed.TotalSeconds -gt 30) { throw 'Installer did not initialize' }
        Start-Sleep -Milliseconds 25
    }
    $mutex.Dispose()
}
function Run-Silent([string]$Arguments, [int]$Code, [int]$Timeout = 60000) {
    $process = Start-Process -FilePath $Installer -ArgumentList $Arguments -PassThru -WindowStyle Hidden
    $processes.Add($process)
    Wait-SetupInit $process
    if (-not $process.WaitForExit($Timeout)) { throw "Silent setup did not exit within $Timeout ms" }
    if ($process.ExitCode -ne $Code) { throw "Silent setup returned $($process.ExitCode), expected $Code" }
}
try {
    $process = Start-Setup light
    $results.Add('welcome-presented-on-first-show')
    $window = [InstallerCapture]::Find($process.Id)
    [void][InstallerCapture]::Save($window, (Join-Path $OutputDirectory 'light-welcome.png'))
    Click-Control $process $copy.INSTALLER_CHOOSE_PATH
    $edit = Wait-Control $process $installPath
    [void][InstallerCapture]::Save($window, (Join-Path $OutputDirectory 'light-path.png'))
    Click-Control $process $copy.INSTALLER_BROWSE
    Dismiss $process $copy.INSTALLER_CHOOSE_PATH
    [void][InstallerCapture]::SendMessage($window, 0x28, $edit, [IntPtr]1)
    $driveRoot = [IO.Path]::GetPathRoot($installPath)
    foreach ($invalidPath in @('C:\Windows\Harness Installer Test', $driveRoot, ($driveRoot + '\'), ($driveRoot + '\\'))) {
        [void][InstallerCapture]::SendMessage($edit, 0xC, [IntPtr]::Zero, $invalidPath)
        [void][InstallerCapture]::PostMessage($edit, 0x100, [IntPtr]13, [IntPtr]::Zero)
        Dismiss $process $copy.INSTALLER_PATH_INVALID
    }
    $results.Add('canonical-drive-roots-rejected-before-ownership-check')
    [void][InstallerCapture]::SendMessage($edit, 0xC, [IntPtr]::Zero, $installPath)
    [InstallerCapture]::MoveBy($window, 73, -41)
    $bounds = [InstallerCapture]::Bounds($window)
    Click-Control $process $copy.INSTALLER_INSTALL
    Finish-Setup $process $false light $bounds
    if (-not (Test-Path -LiteralPath $appPath) -or (Test-Path -LiteralPath (Join-Path $installPath 'launched.txt'))) { throw 'Unchecked launch behavior failed' }
    $results.Add('enter-validates-current-path-and-unchecked-launch')
    $results.Add('completion-preserves-window-position')
    $results.Add('welcome-ready-before-first-show')
    $results.Add('successful-install-paints-100-before-finish')

    $lockedFile = [IO.File]::Open($appPath, 'Open', 'Read', 'Read')
    try {
        $process = Start-Setup light
        Click-Control $process $copy.INSTALLER_INSTALL
        $copyButton = Wait-Control $process $copy.INSTALLER_EXTRACT_COPY
        $dialog = [InstallerCapture]::TopLevel($copyButton)
        $automation = [Windows.Automation.AutomationElement]::FromHandle($dialog)
        $heading = $automation.FindFirst([Windows.Automation.TreeScope]::Descendants,
            [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $copy.INSTALLER_DIRECTORY_FAILED))
        if ($null -eq $heading) { throw 'Directory failure dialog lacks its localized heading' }
        [void][InstallerCapture]::SaveNative($dialog, (Join-Path $OutputDirectory 'directory-failure.png'), $false)
        [void][InstallerCapture]::SendMessage($dialog, (0x400 + 102), [IntPtr]1, [IntPtr]::Zero)
        if (-not $process.WaitForExit(10000) -or $process.ExitCode -ne 2 -or -not (Test-Path -LiteralPath $appPath)) {
            throw 'Directory failure did not exit with the old installation intact'
        }
    } finally {
        $lockedFile.Dispose()
    }
    $results.Add('locked-directory-shows-error-and-copy-control-and-preserves-installation')

    $process = Start-Setup dark ''
    Click-Control $process $copy.INSTALLER_CHOOSE_PATH
    $edit = Wait-Control $process $installPath
    [void][InstallerCapture]::SendMessage($edit, 0xC, [IntPtr]::Zero, ($installPath + '\\'))
    [void][InstallerCapture]::Save([InstallerCapture]::Find($process.Id), (Join-Path $OutputDirectory 'dark-welcome.png'))
    $bounds = [InstallerCapture]::Bounds([InstallerCapture]::Find($process.Id))
    Click-Control $process $copy.INSTALLER_INSTALL
    Finish-Setup $process $true dark $bounds
    $registration = Get-ItemProperty ('HKCU:\Software\' + $RegistryKey)
    if ($registration.InstallLocation.TrimEnd('\') -ne $installPath -or -not (Test-Path -LiteralPath $appPath)) {
        throw 'Trailing separators changed the registered installation directory'
    }
    $results.Add('registered-directory-with-trailing-separators')
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        $app = Get-Process -Name $ProductName -ErrorAction SilentlyContinue
        if ($app) { break }
        Start-Sleep -Milliseconds 25
    } while ($timer.Elapsed.TotalSeconds -lt 15)
    if (-not $app -or $app.Path -ne $appPath) { throw 'Finish did not launch the installed test application' }
    $processes.Add($app)
    $results.Add('registered-directory-and-checked-launch')
    $results.Add('launch-failure-retry-and-prompt-dismissal')

    # Older clients open the installer without arguments and then finish quitting.
    $process = Start-Process -FilePath $Installer -PassThru
    $processes.Add($process)
    Wait-SetupInit $process
    Start-Sleep -Milliseconds 2500
    if ([InstallerCapture]::FindButton($process.Id, $copy.INSTALLER_INSTALL) -ne [IntPtr]::Zero) { throw 'Setup reached welcome while the installed application was still running' }
    Close-TestApp $app
    if ([InstallerCapture]::FindDialogText($process.Id, $copy.INSTALLER_RUNNING) -ne [IntPtr]::Zero) {
        throw 'No-argument installer still requires dismissing the running-app prompt after the old application exited'
    }
    [void](Wait-Control $process $copy.INSTALLER_INSTALL)
    $bounds = [InstallerCapture]::Bounds([InstallerCapture]::Find($process.Id))
    Click-Control $process $copy.INSTALLER_INSTALL
    Finish-Setup $process $false handoff $bounds
    $registration = Get-ItemProperty ('HKCU:\Software\' + $RegistryKey)
    if ($registration.InstallLocation.TrimEnd('\') -ne $installPath -or -not (Test-Path -LiteralPath $appPath) -or (Test-Path -LiteralPath (Join-Path $installPath 'launched.txt'))) {
        throw 'No-argument installer did not replace the registered installation in place'
    }
    $results.Add('no-argument-installer-continues-in-place-after-old-app-exits')

    $app = Start-TestApp $appPath
    function Wait-RunningPrompt([Diagnostics.Process]$Setup) {
        $control = Wait-Control $Setup $copy.INSTALLER_RUNNING_RETRY -Dialog
        $dialog = [InstallerCapture]::TopLevel($control)
        foreach ($id in @(4, 2)) {  # IDRETRY, IDCANCEL
            if (-not [InstallerCapture]::IsWindowVisible([InstallerCapture]::GetDlgItem($dialog, $id))) { throw 'Missing Retry or Cancel on the running-app prompt' }
        }
        if ($app.HasExited -or -not (Test-Path -LiteralPath (Join-Path $installPath 'launched.txt'))) { throw 'Setup changed the running installation' }
        if ([InstallerCapture]::VisibleText($Setup.Id).Contains('HarnessInstallerProgress')) { throw 'Running-app prompt started progress UI' }
        if (Get-ChildItem -LiteralPath $OutputDirectory -Directory -Filter 'Installed App.new-*') { throw 'Running-app prompt staged payload files' }
        return $dialog
    }
    $process = Start-Process -FilePath $Installer -ArgumentList ('/THEME=dark /D=' + $installPath) -PassThru -WindowStyle Hidden
    $processes.Add($process)
    $dialog = Wait-RunningPrompt $process
    if ([InstallerCapture]::FindButton($process.Id, $copy.INSTALLER_INSTALL) -ne [IntPtr]::Zero) { throw 'Running-app prompt exposed the welcome page' }
    Click-DialogButton $dialog 2
    if (-not $process.WaitForExit(5000) -or $process.ExitCode -ne 2 -or $app.HasExited) { throw 'Cancel did not exit and preserve the running application' }
    $results.Add('running-app-cancel-preserves-installation-before-welcome-and-extraction')
    Run-Silent ('/S /D=' + $installPath) 2 5000
    if ($app.HasExited) { throw 'Silent rejection stopped the running application' }
    if (Get-ChildItem -LiteralPath $OutputDirectory -Directory -Filter 'Installed App.new-*') { throw 'Silent rejection staged payload files' }
    $results.Add('silent-running-app-rejected-before-extraction')

    $process = Start-Process -FilePath $Installer -ArgumentList '/S --updated' -PassThru -WindowStyle Hidden
    $processes.Add($process)
    Wait-SetupInit $process
    if ($process.WaitForExit(1500)) { throw 'Silent update exited while the installed application was still quitting' }
    Close-TestApp $app
    if (-not $process.WaitForExit(30000) -or $process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $appPath)) { throw 'Silent update did not complete after the installed application exited' }
    $results.Add('silent-updated-waits-for-running-app-to-exit')

    $process = Start-Setup dark
    $app = Start-TestApp $appPath
    $bounds = [InstallerCapture]::Bounds([InstallerCapture]::Find($process.Id))
    Click-Control $process $copy.INSTALLER_INSTALL
    $dialog = Wait-RunningPrompt $process
    Click-DialogButton $dialog 4
    $dialog = Wait-RunningPrompt $process
    Close-TestApp $app
    Click-DialogButton $dialog 4
    Finish-Setup $process $false retry $bounds
    $results.Add('app-started-on-welcome-blocks-extraction-until-retry')

    # A direct sender outside the installation isolates the PID check from executable-path checks.
    $senderInfo = [Diagnostics.ProcessStartInfo]::new()
    $senderInfo.FileName = (Get-Command node.exe -CommandType Application).Source
    $senderFixture = Join-Path $PSScriptRoot 'fixtures/windows-installer-update-sender.mjs'
    $senderInfo.Arguments = '"' + $senderFixture + '" "' + $Installer + '"'
    $senderInfo.UseShellExecute = $false
    $senderInfo.CreateNoWindow = $true
    $senderInfo.RedirectStandardInput = $true
    $senderInfo.RedirectStandardOutput = $true
    $marker = Join-Path $installPath 'before-sender-exit.txt'
    Set-Content -LiteralPath $marker -Value 'previous installation'
    $sender = [Diagnostics.Process]::Start($senderInfo)
    $processes.Add($sender)
    $setupId = $sender.StandardOutput.ReadLineAsync()
    if (-not $setupId.Wait(15000) -or -not $setupId.Result) { throw 'Sender did not start the update' }
    $process = [Diagnostics.Process]::GetProcessById([int]$setupId.Result)
    $processes.Add($process)
    $control = Wait-Control $process $copy.INSTALLER_RUNNING_RETRY -Dialog
    $dialog = [InstallerCapture]::TopLevel($control)
    if ($sender.HasExited -or -not (Test-Path -LiteralPath $marker) -or (Get-ChildItem -LiteralPath $OutputDirectory -Directory -Filter 'Installed App.new-*')) {
        throw 'Update began replacing the installation while its sender was still running'
    }
    $sender.StandardInput.Close()
    if (-not $sender.WaitForExit(10000) -or $sender.ExitCode -ne 0) { throw 'Sender did not exit normally' }
    Click-DialogButton $dialog 4
    [void](Wait-Control $process $copy.INSTALLER_FINISH)
    $bounds = [InstallerCapture]::Bounds([InstallerCapture]::Find($process.Id))
    Finish-Setup $process $false sender $bounds
    if ((Test-Path -LiteralPath $marker) -or -not (Test-Path -LiteralPath $appPath)) { throw 'Update did not replace the registered installation after sender exit' }
    $results.Add('pid-handoff-waits-for-direct-sender-before-installing')

    $otherPath = Join-Path $OutputDirectory 'Other Installation'
    New-Item -ItemType Directory -Path $otherPath | Out-Null
    $otherApp = Join-Path $otherPath ($ProductName + '.exe')
    Copy-Item -LiteralPath $appPath -Destination $otherApp
    $otherProcess = Start-TestApp $otherApp
    Run-Silent ('/S --updated --wait-for-pid=' + $otherProcess.Id) 0
    if ($otherProcess.HasExited) { throw 'Unrelated installation was stopped' }
    Close-TestApp $otherProcess
    Run-Silent ('/S --updated --wait-for-pid=' + $otherProcess.Id) 0
    if (-not (Test-Path -LiteralPath $appPath)) { throw 'Silent update moved the registered installation' }
    $registration = Get-ItemProperty ('HKCU:\Software\' + $RegistryKey)
    if ($registration.InstallLocation.TrimEnd('\') -ne $installPath) { throw 'Silent update changed InstallLocation' }
    $results.Add('silent-update-retains-directory-and-ignores-unrelated-process')
    Run-Silent ('/S /allusers /D=' + $installPath) 2
    $foreign = Join-Path $OutputDirectory 'Foreign App'
    New-Item -ItemType Directory -Path $foreign | Out-Null
    Set-Content -LiteralPath (Join-Path $foreign 'keep.txt') -Value 'preserved'
    Run-Silent ('/S /D=' + $foreign) 2
    if ((Get-Content -LiteralPath (Join-Path $foreign 'keep.txt')) -ne 'preserved') { throw 'Foreign directory changed' }
    $results.Add('invalid-destination-rejection')
} catch {
    Write-Output "Installer check failed: $_"
    throw
} finally {
    foreach ($process in $processes) {
        if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
        $process.Dispose()
    }
    if (Test-Path -LiteralPath $uninstaller) {
        $uninstallProcess = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru -WindowStyle Hidden
        if (-not $uninstallProcess.WaitForExit(60000)) { $uninstallProcess.Kill(); $uninstallProcess.WaitForExit(); throw 'Test uninstaller timed out' }
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while ((Test-Path -LiteralPath $appPath) -or (Test-Path -LiteralPath ('HKCU:\Software\' + $RegistryKey))) {
            if ($timer.Elapsed.TotalSeconds -gt 20) { throw 'Test installation or registration was not removed' }
            Start-Sleep -Milliseconds 50
        }
        $uninstallProcess.Dispose()
    }
}
$results.Add('uninstall')
if (Compare-Object @($expected.cases) @($results)) { throw 'Installer results differ from expected behavior' }
$results | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $OutputDirectory 'results.json') -Encoding UTF8
$results | ForEach-Object { Write-Output "PASS: $_" }
