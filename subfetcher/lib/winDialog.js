import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function pickFolder(initialDir = '') {
  return new Promise((resolve, reject) => {
    const validInitial =
      initialDir && fs.existsSync(initialDir) && fs.statSync(initialDir).isDirectory()
        ? path.resolve(initialDir)
        : '';

    const escapedInitial = validInitial.replace(/'/g, "''");
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'Manual'
$owner.Location = New-Object System.Drawing.Point(-2000, -2000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.ShowInTaskbar = $false

$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'Select Video Folder'
$dlg.ValidateNames = $false
$dlg.CheckFileExists = $false
$dlg.CheckPathExists = $true
$dlg.FileName = 'Select Folder'
$dlg.Filter = 'Folders|*.this_extension_does_not_exist'
$initial = '${escapedInitial}'
if ($initial -and (Test-Path -LiteralPath $initial)) {
  $dlg.InitialDirectory = $initial
}

$owner.Show() | Out-Null
$owner.Activate() | Out-Null
$result = $dlg.ShowDialog($owner)
$owner.Close()
$owner.Dispose()

if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  $selected = Split-Path -Parent $dlg.FileName
  if ($selected) {
    Write-Output $selected
  }
}
`;

    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-EncodedCommand', encoded],
      { windowsHide: true }
    );

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(stderr.trim() || `Folder dialog exited with code ${code}`));
        return;
      }
      const chosen = stdout.trim();
      resolve(chosen || null);
    });
  });
}

export function revealInExplorer(targetPath) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error('Path does not exist');
  }
  const stat = fs.statSync(resolved);
  const args = stat.isDirectory() ? [resolved] : [`/select,${resolved}`];
  const child = spawn('explorer.exe', args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
}
