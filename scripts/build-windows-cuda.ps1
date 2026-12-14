param([switch]$SkipHelper, [switch]$SkipFrontend, [switch]$SkipQwenHelper)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\windows-build-env.ps1"
Set-Location $projectRoot
New-Item -ItemType Directory -Force frontend/src-tauri/binaries/cuda | Out-Null
if (!$SkipHelper) {
    & cargo build --release -p llama-helper --features cuda
    if ($LASTEXITCODE) { throw "CUDA llama-helper build failed: $LASTEXITCODE" }
    Copy-Item target/release/llama-helper.exe frontend/src-tauri/binaries/llama-helper-x86_64-pc-windows-msvc.exe -Force
}
if (!(Test-Path frontend/src-tauri/binaries/llama-helper-x86_64-pc-windows-msvc.exe)) { throw 'Build and stage llama-helper before using -SkipHelper.' }
foreach ($dll in 'cudart64_12.dll','cublas64_12.dll','cublasLt64_12.dll') {
    Copy-Item "$env:CUDA_PATH\bin\$dll" "frontend/src-tauri/binaries/cuda/$dll" -Force
}
Copy-Item "$env:CUDA_PATH\EULA.txt" frontend/src-tauri/binaries/cuda/CUDA-EULA.txt -Force
# App-local CRT and OpenMP are also required by the C++ CUDA helper.
foreach ($runtime in 'Microsoft.VC143.CRT', 'Microsoft.VC143.OpenMP') {
    $runtimePath = Join-Path $env:VCToolsRedistDir "x64\$runtime"
    if (!(Test-Path $runtimePath)) { throw "Missing Visual C++ redistributable directory: $runtimePath" }
    Get-ChildItem $runtimePath -Filter '*.dll' | Copy-Item -Destination frontend/src-tauri/binaries/cuda -Force
}
$gpuDirectory = Join-Path $projectRoot 'frontend/src-tauri/binaries/qwen-gpu'
foreach ($runtime in 'onnxruntime.dll','onnxruntime_providers_cuda.dll','sherpa-onnx-c-api.dll','cublas64_13.dll','cublasLt64_13.dll','cudnn64_9.dll') {
    if (!(Test-Path -LiteralPath (Join-Path $gpuDirectory $runtime))) { throw "Prepare native Qwen GPU runtime first: missing $runtime. See scripts/prepare-qwen-gpu-runtime.ps1." }
}
if (!$SkipQwenHelper) {
    & cargo build --release -p qwen-helper
    if ($LASTEXITCODE) { throw "Qwen GPU helper build failed: $LASTEXITCODE" }
    Copy-Item target/release/qwen-helper.exe (Join-Path $gpuDirectory 'qwen-helper.exe') -Force
}
if (!(Test-Path -LiteralPath (Join-Path $gpuDirectory 'qwen-helper.exe'))) { throw 'Missing native Qwen GPU executable.' }
$runtimeManifest = Join-Path $gpuDirectory 'runtime-manifest.json'
if (Test-Path -LiteralPath $runtimeManifest) {
    $manifest = Get-Content -LiteralPath $runtimeManifest -Raw | ConvertFrom-Json
    $helperEntry = $manifest.files | Where-Object name -eq 'qwen-helper.exe'
    $helperEntry.bytes = (Get-Item (Join-Path $gpuDirectory 'qwen-helper.exe')).Length
    $helperEntry.sha256 = (Get-FileHash (Join-Path $gpuDirectory 'qwen-helper.exe')).Hash
    $manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $runtimeManifest -Encoding utf8
}
Set-Location frontend
$tauriArgs = @('node_modules/@tauri-apps/cli/tauri.js', 'build', '--features', 'cuda', '--bundles', 'nsis', '--config', 'src-tauri/tauri.windows-cuda.conf.json')
if ($SkipFrontend) { $tauriArgs += @('--config', 'src-tauri/tauri.skip-frontend.conf.json') }
& node @tauriArgs
if ($LASTEXITCODE) { throw "CUDA app build failed: $LASTEXITCODE" }
