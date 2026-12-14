$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vsPath = if (Test-Path $vswhere) {
    & $vswhere -latest -version '[17.0,18.0)' -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
}
if ($vsPath) {
    $devCommand = '"' + $vsPath + '\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 >nul && set'
    foreach ($line in (& $env:COMSPEC /d /s /c $devCommand)) {
        if ($line -match '^([^=]+)=(.*)$') { [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process') }
    }
} else {
    $vsPath = Join-Path $projectRoot '.build-tools\vs2022'
    $tools = Get-ChildItem "$vsPath\VC\Tools\MSVC" -Directory -ErrorAction SilentlyContinue | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
    if (!$tools) { throw 'Install Visual Studio 2022 Build Tools with the C++ desktop workload first.' }
    $sdk = "$vsPath\sdk\Windows Kits\10"
    $sdkVersion = (Get-ChildItem "$sdk\Include" -Directory | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).Name
    $toolsPath = $tools.FullName
    $env:VCToolsInstallDir = "$toolsPath\"
    $env:VCToolsVersion = $tools.Name
    $env:VisualStudioVersion = '17.0'
    $env:VSCMD_ARG_TGT_ARCH = 'x64'
    $env:VSCMD_ARG_HOST_ARCH = 'x64'
    $env:VCINSTALLDIR = "$vsPath\VC\"
    $env:VCToolsRedistDir = (Get-ChildItem "$vsPath\VC\Redist\MSVC" -Directory | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
    $env:WindowsSdkDir = "$sdk\"
    $env:WindowsSDKVersion = "$sdkVersion\"
    $env:INCLUDE = "$toolsPath\include;$sdk\Include\$sdkVersion\ucrt;$sdk\Include\$sdkVersion\shared;$sdk\Include\$sdkVersion\um;$sdk\Include\$sdkVersion\winrt;$sdk\Include\$sdkVersion\cppwinrt"
    $env:LIB = "$toolsPath\lib\x64;$sdk\Lib\$sdkVersion\ucrt\x64;$sdk\Lib\$sdkVersion\um\x64"
    $env:Path = "$toolsPath\bin\Hostx64\x64;$sdk\bin\$sdkVersion\x64;$env:Path"
}
$env:Path = "$env:USERPROFILE\.cargo\bin;$vsPath\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin;$vsPath\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;$env:Path"
$env:CARGO_HOME = Join-Path $projectRoot '.build-tools\cargo'
$env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'
$env:CARGO_BUILD_JOBS = '2'
$env:CMAKE_BUILD_PARALLEL_LEVEL = '4'
# MSVC otherwise interprets UTF-8 C++ sources using the Windows Chinese code page.
$env:CL = '/utf-8 /EHsc'
if (!$env:CUDA_PATH -or !(Test-Path "$env:CUDA_PATH\bin\nvcc.exe")) {
    $cuda = Get-ChildItem "$env:ProgramFiles\NVIDIA GPU Computing Toolkit\CUDA" -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if (!$cuda) { throw 'Install NVIDIA CUDA Toolkit first.' }
    $env:CUDA_PATH = $cuda.FullName
}
$env:Path = "$env:CUDA_PATH\bin;$env:Path"
if (!$env:CMAKE_CUDA_ARCHITECTURES) {
    # Target Turing (RTX 20), Ampere (RTX 30 / A-series), Ada (RTX 40), and Blackwell (RTX 50)
    # so the release installer runs across modern NVIDIA GPUs rather than only the build machine's GPU.
    $env:CMAKE_CUDA_ARCHITECTURES = '75;80;86;89;120'
}
$env:CMAKE_CUDA_COMPILER = "$env:CUDA_PATH\bin\nvcc.exe"
$env:CUDAARCHS = $env:CMAKE_CUDA_ARCHITECTURES
$env:CMAKE_GENERATOR = 'Ninja'
# llama-cpp-sys overwrites the parallel level with the CPU count; Ninja pools
# keep template-heavy CUDA compilation within laptop memory limits.
$env:CMAKE_JOB_POOLS = 'compile=4;link=1'
$env:CMAKE_JOB_POOL_COMPILE = 'compile'
$env:CMAKE_JOB_POOL_LINK = 'link'
if (!$env:LIBCLANG_PATH) {
    $localClang = Join-Path $projectRoot '.build-tools\libclang'
    if (Test-Path "$localClang\libclang.dll") { $env:LIBCLANG_PATH = $localClang }
    elseif (Test-Path "$env:ProgramFiles\LLVM\bin\libclang.dll") { $env:LIBCLANG_PATH = "$env:ProgramFiles\LLVM\bin" }
    elseif (Test-Path "$projectRoot\.verification-env\Lib\site-packages\clang\native\libclang.dll") { $env:LIBCLANG_PATH = "$projectRoot\.verification-env\Lib\site-packages\clang\native" }
}
