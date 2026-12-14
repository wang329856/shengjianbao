param(
    [Parameter(Mandatory=$true)][string]$OrtSdkDirectory,
    [string]$CacheDirectory = '.build-tools/qwen-sherpa'
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/windows-build-env.ps1"
Set-Location -LiteralPath $projectRoot
$sdk = (Resolve-Path -LiteralPath $OrtSdkDirectory).Path
if (!(Test-Path "$sdk/include/onnxruntime_c_api.h") -or !(Test-Path "$sdk/lib/onnxruntime.lib")) {
    throw 'ORT 1.23.2 SDK must contain include/*.h and lib/onnxruntime.lib.'
}
$cache = [IO.Path]::GetFullPath((Join-Path $projectRoot $CacheDirectory))
if (!$cache.StartsWith($projectRoot.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Build cache must be below this repository.' }
New-Item -ItemType Directory -Force $cache | Out-Null
$archive = Join-Path $cache 'sherpa-onnx-1.13.8.tar.gz'
$hash = 'B0374CC56DBC186D442AE73D5DE743BB092470B640C4C50CE7B029044C0C4FA8'
if (!(Test-Path $archive)) {
    & curl.exe -L --fail --retry 3 -o $archive 'https://codeload.github.com/k2-fsa/sherpa-onnx/tar.gz/refs/tags/v1.13.8'
    if ($LASTEXITCODE) { throw 'Could not download sherpa source.' }
}
if ((Get-FileHash $archive).Hash -ne $hash) { throw 'Sherpa source SHA256 mismatch.' }
$source = Join-Path $cache 'sherpa-onnx-1.13.8'
if (!(Test-Path $source)) {
    & tar.exe -xzf $archive -C $cache
    if ($LASTEXITCODE) { throw 'Could not extract source.' }
}
$relativeSource = $source.Substring($projectRoot.Length+1).Replace('\','/')
$patch = 'vendor/sherpa-onnx-qwen-cuda-kv.patch'
& git -c core.autocrlf=false apply --check --directory=$relativeSource $patch 2>$null
if ($LASTEXITCODE -eq 0) {
    & git -c core.autocrlf=false apply --directory=$relativeSource $patch
    if ($LASTEXITCODE) { throw 'Could not apply GPU cache patch.' }
} else {
    & git -c core.autocrlf=false apply --reverse --check --directory=$relativeSource $patch
    if ($LASTEXITCODE) { throw 'Sherpa source differs from the pinned patch.' }
}
$env:SHERPA_ONNXRUNTIME_INCLUDE_DIR = Join-Path $sdk 'include'
$env:SHERPA_ONNXRUNTIME_LIB_DIR = Join-Path $sdk 'lib'
$build = Join-Path $cache 'build'
& cmake -S $source -B $build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DBUILD_SHARED_LIBS=ON -DSHERPA_ONNX_ENABLE_GPU=ON -DSHERPA_ONNX_ENABLE_TTS=OFF -DSHERPA_ONNX_ENABLE_SPEAKER_DIARIZATION=OFF -DSHERPA_ONNX_ENABLE_BINARY=OFF -DSHERPA_ONNX_ENABLE_PORTAUDIO=OFF -DSHERPA_ONNX_ENABLE_WEBSOCKET=OFF -DSHERPA_ONNX_BUILD_C_API_EXAMPLES=OFF -DSHERPA_ONNX_USE_STATIC_CRT=OFF
if ($LASTEXITCODE) { throw 'Sherpa CMake configuration failed.' }
& cmake --build $build --target sherpa-onnx-c-api --parallel 2
if ($LASTEXITCODE) { throw 'Sherpa GPU build failed.' }
Write-Output (Join-Path $build 'bin/sherpa-onnx-c-api.dll')
