param([switch]$SkipCpuHelper, [switch]$SkipQwenHelper, [switch]$SkipFrontend)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\windows-build-env.ps1"
Set-Location $projectRoot

# 1. Stage tiny VC++ CRT + OpenMP DLLs (~2 MB) so sidecars run on fresh Windows installs
$vcDest = Join-Path $projectRoot 'frontend/src-tauri/binaries/vc-redist'
New-Item -ItemType Directory -Force $vcDest | Out-Null
foreach ($runtime in 'Microsoft.VC143.CRT', 'Microsoft.VC143.OpenMP') {
    $runtimePath = Join-Path $env:VCToolsRedistDir "x64\$runtime"
    if (!(Test-Path $runtimePath)) { throw "Missing Visual C++ redistributable directory: $runtimePath" }
    Get-ChildItem $runtimePath -Filter '*.dll' | Copy-Item -Destination $vcDest -Force
}

# 2. Stage slim qwen-gpu sidecar directory (helpers only; CUDA 12 DLLs download on-demand)
$slimGpuDir = Join-Path $projectRoot 'frontend/src-tauri/binaries/qwen-gpu-slim'
New-Item -ItemType Directory -Force $slimGpuDir | Out-Null
$slimSherpaDll = Join-Path $slimGpuDir 'sherpa-onnx-c-api.dll'
if (!(Test-Path -LiteralPath $slimSherpaDll)) {
    $fullGpuDir = Join-Path $projectRoot 'frontend/src-tauri/binaries/qwen-gpu'
    $sherpaDll = Join-Path $fullGpuDir 'sherpa-onnx-c-api.dll'
    if (!(Test-Path -LiteralPath $sherpaDll)) {
        throw "Missing sherpa-onnx-c-api.dll in both $slimGpuDir and $fullGpuDir"
    }
    Copy-Item -LiteralPath $sherpaDll -Destination $slimSherpaDll -Force
}

if (!$SkipQwenHelper) {
    & cargo build --release -p qwen-helper
    if ($LASTEXITCODE) { throw "qwen-helper build failed: $LASTEXITCODE" }
    Copy-Item target/release/qwen-helper.exe (Join-Path $slimGpuDir 'qwen-helper.exe') -Force
}
if (!(Test-Path -LiteralPath (Join-Path $slimGpuDir 'qwen-helper.exe'))) {
    throw 'Missing qwen-helper.exe in qwen-gpu-slim.'
}

# Preserve existing multi-arch CUDA llama-helper if already staged
$cudaLlamaHelper = Join-Path $slimGpuDir 'llama-helper-cuda.exe'
if (!(Test-Path -LiteralPath $cudaLlamaHelper)) {
    $existingSidecar = Join-Path $projectRoot 'frontend/src-tauri/binaries/llama-helper-x86_64-pc-windows-msvc.exe'
    if (Test-Path -LiteralPath $existingSidecar) {
        Copy-Item -LiteralPath $existingSidecar -Destination $cudaLlamaHelper -Force
    } else {
        throw 'Missing multi-arch CUDA llama-helper-cuda.exe. Build llama-helper --features cuda first.'
    }
}

# 3. Build lightweight CPU llama-helper (~10 MB) as default sidecar for universal compatibility
if (!$SkipCpuHelper) {
    & cargo build --release -p llama-helper --no-default-features
    if ($LASTEXITCODE) { throw "CPU llama-helper build failed: $LASTEXITCODE" }
    Copy-Item target/release/llama-helper.exe frontend/src-tauri/binaries/llama-helper-x86_64-pc-windows-msvc.exe -Force
}
if (!(Test-Path frontend/src-tauri/binaries/llama-helper-x86_64-pc-windows-msvc.exe)) {
    throw 'Missing CPU llama-helper sidecar.'
}

# 4. Build universal slim Tauri app (CPU Whisper + on-demand unified CUDA 12 for Qwen GPU & llama-helper)
Set-Location frontend
$tauriArgs = @('node_modules/@tauri-apps/cli/tauri.js', 'build', '--bundles', 'nsis', '--config', 'src-tauri/tauri.windows-slim.conf.json')
if ($SkipFrontend) { $tauriArgs += @('--config', 'src-tauri/tauri.skip-frontend.conf.json') }
& node @tauriArgs
if ($LASTEXITCODE) { throw "Slim universal app build failed: $LASTEXITCODE" }
