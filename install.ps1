param([string]$ComfyUIRoot)
$ErrorActionPreference = 'Stop'
$packageRoot = [System.IO.Path]::GetFullPath($PSScriptRoot)
if (-not $ComfyUIRoot) {
    $candidate = Split-Path -Parent (Split-Path -Parent $packageRoot)
    if ((Test-Path -LiteralPath (Join-Path $candidate 'main.py')) -and ((Split-Path -Leaf (Split-Path -Parent $packageRoot)) -eq 'custom_nodes')) {
        $ComfyUIRoot = $candidate
    } else {
        $ComfyUIRoot = Read-Host 'ComfyUI folder (or its custom_nodes folder)'
    }
}
$targetRoot = (Resolve-Path -LiteralPath $ComfyUIRoot).Path
if ((Split-Path -Leaf $targetRoot) -eq 'custom_nodes') {
    $targetRoot = Split-Path -Parent $targetRoot
} elseif (Test-Path -LiteralPath (Join-Path $targetRoot 'ComfyUI\main.py')) {
    $targetRoot = Join-Path $targetRoot 'ComfyUI'
}
if (-not (Test-Path -LiteralPath (Join-Path $targetRoot 'main.py'))) { throw 'This folder does not contain ComfyUI main.py.' }
$customRoot = Join-Path $targetRoot 'custom_nodes'
$inputRoot = Join-Path $targetRoot 'input'
foreach ($oldName in @('H3-Exact-Tools', 'ComfyUI-QuickFree', 'Formless')) {
    if (Test-Path -LiteralPath (Join-Path $customRoot $oldName)) {
        Write-Warning ('Disable the old ' + $oldName + ' folder before restarting to avoid duplicate nodes or toolbar buttons.')
    }
}
New-Item -ItemType Directory -Path $customRoot -Force | Out-Null
New-Item -ItemType Directory -Path $inputRoot -Force | Out-Null
$destination = [System.IO.Path]::GetFullPath((Join-Path $customRoot 'Comfyui-Formless'))
if ($destination -ine $packageRoot) {
    if (Test-Path -LiteralPath $destination) { throw 'Comfyui-Formless already exists. No files were overwritten.' }
    Copy-Item -LiteralPath $packageRoot -Destination $destination -Recurse
}
$demoTarget = Join-Path $inputRoot 'h3_exact_demo.png'
if (-not (Test-Path -LiteralPath $demoTarget)) { Copy-Item -LiteralPath (Join-Path $packageRoot 'h3_exact_demo.png') -Destination $demoTarget }
Write-Host 'Installed Comfyui-Formless. Install rgthree-comfy if needed, restart ComfyUI, then import Formless-MiniMax-H3-ZH.json.'
