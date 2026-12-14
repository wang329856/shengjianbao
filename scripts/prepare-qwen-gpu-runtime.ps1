param(
    [string]$CacheDirectory = '.build-tools/qwen-gpu-runtime',
    [Parameter(Mandatory = $true)][string]$SherpaLibrary
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $projectRoot
$cache = [IO.Path]::GetFullPath((Join-Path $projectRoot $CacheDirectory))
$destination = Join-Path $projectRoot 'frontend/src-tauri/binaries/qwen-gpu'
New-Item -ItemType Directory -Force $cache,$destination | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$packages = @(
    @{ name='onnxruntime-gpu-mirror.whl'; license='ONNX-Runtime'; sha='3befb47dabd2843bb606a50abd6f14b1eb1324eb235d5e5f3b01dd8b8034af1f'; url='https://files.pythonhosted.org/packages/e5/9e/92554acd080db68f549fd0e653fcf51a9dea7cb31e70c497714a9f2310fc/onnxruntime_gpu-1.28.0-cp312-cp312-win_amd64.whl' },
    @{ name='cublas13.whl'; license='NVIDIA-cuBLAS'; sha='8c5494423bb8a46822cb6b0cb95d7fa4be2d7b96a31155dff083839ec8297910'; url='https://files.pythonhosted.org/packages/a3/df/f1246959833e2c437db8be3e5b477f66b87f8817821ed40de6c7561c9a36/nvidia_cublas-13.8.0.4-py3-none-win_amd64.whl' },
    @{ name='cudnn.whl'; license='NVIDIA-cuDNN'; sha='c6288de7d63e6cf62988f0923f96dc339cea362decb1bf5b3141883392a7d65e'; url='https://files.pythonhosted.org/packages/3d/90/0bd6e586701b3a890fd38aa71c387dab4883d619d6e5ad912ccbd05bfd67/nvidia_cudnn_cu12-9.10.2.21-py3-none-win_amd64.whl' }
)
foreach ($package in $packages) {
    $archive = Join-Path $cache $package.name
    if (!(Test-Path $archive) -or (Get-FileHash $archive).Hash -ne $package.sha) {
        $mirror = $package.url.Replace('https://files.pythonhosted.org/','https://pypi.tuna.tsinghua.edu.cn/')
        & curl.exe -L --fail --retry 3 --connect-timeout 20 -o $archive $mirror
        if ($LASTEXITCODE) { throw "Download failed: $($package.name)" }
    }
    if ((Get-FileHash $archive).Hash -ne $package.sha) { throw "SHA256 mismatch: $($package.name)" }
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        foreach ($entry in $zip.Entries) {
            $name = [IO.Path]::GetFileName($entry.FullName)
            if (!$name) { continue }
            if ($name -like '*.dll' -and $name -notlike '*tensorrt*' -and $name -notlike '*nvblas*') {
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,(Join-Path $destination $name),$true)
            } elseif ($name -match '(?i)license|thirdpartynotices') {
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,(Join-Path $destination ($package.license+'-'+$name)),$true)
            }
        }
    } finally { $zip.Dispose() }
}
Copy-Item -LiteralPath $SherpaLibrary -Destination (Join-Path $destination 'sherpa-onnx-c-api.dll') -Force
Get-ChildItem frontend/src-tauri/binaries/cuda -File -Filter '*.dll' | Where-Object { $_.Name -match '140|^concrt|^cudart' } | Copy-Item -Destination $destination -Force
Copy-Item target/release/qwen-helper.exe (Join-Path $destination 'qwen-helper.exe') -Force
$sherpaSourceLicense = Join-Path (Split-Path (Split-Path (Split-Path ([IO.Path]::GetFullPath($SherpaLibrary)) -Parent) -Parent) -Parent) 'sherpa-onnx-1.13.8/LICENSE'
if (Test-Path $sherpaSourceLicense) { Copy-Item $sherpaSourceLicense (Join-Path $destination 'sherpa-onnx-LICENSE.txt') -Force }
[ordered]@{runtime='ONNX Runtime GPU 1.28.0 / CUDA 13';cublas='13.8.0.4';cudnn='9.10.2.21';sherpa='1.13.8 with device KV cache patch';packages=$packages;files=@(Get-ChildItem $destination -File | Where-Object Name -ne 'runtime-manifest.json' | ForEach-Object { @{name=$_.Name;bytes=$_.Length;sha256=(Get-FileHash $_.FullName).Hash} })} | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $destination 'runtime-manifest.json') -Encoding utf8
Write-Output "Native GPU runtime staged: $destination"
