# 生煎包 · Windows 源码构建

当前通用安装包使用 `scripts/build-windows-slim.ps1`。脚本会编译 Rust 辅助进程、桌面端与前端，并调用 NSIS。它依赖预先准备的二进制组件，源码压缩包不包含这些组件。

1. 准备 Node.js、`pnpm@10.28.2`、Rust MSVC、Visual Studio 2022 C++ 工具、Windows SDK、CMake、Ninja、LLVM 和 CUDA Toolkit 12.x。构建机需要 CUDA 工具链，使用 CPU 推理的用户无需安装它。
2. 在 `frontend` 运行 `pnpm install --frozen-lockfile`。返回项目根目录，在 PowerShell 中运行 `. .\scripts\windows-build-env.ps1` 初始化编译环境。
3. 准备 `frontend/src-tauri/binaries`。目录中需有 `ffmpeg-x86_64-pc-windows-msvc.exe`、`sherpa/` 下的 CPU 版 sherpa-onnx 与 ONNX Runtime 动态库、`qwen-gpu-slim/sherpa-onnx-c-api.dll` 以及 `qwen-gpu-slim/llama-helper-cuda.exe`。最后一项由 `cargo build --release -p llama-helper --features cuda` 生成的 `target/release/llama-helper.exe` 复制并重命名。先复制再编译 CPU 版本。GPU 版 sherpa 的构建可参考 `scripts/build-sherpa-qwen-gpu.ps1`。使用前核对各依赖的来源、版本与许可。
4. 运行 `.\scripts\build-windows-slim.ps1`，输出位于 `target/release/bundle/nsis`。发布前在干净环境中检查各可执行文件内的构建路径、校验值与实际运行表现。

## Windows 应用内更新（v0.12.0 起）

客户端只查询 `wang329856/shengjianbao` 的最新正式 release。默认关闭启动检查。用户确认后才下载和安装。安装包必须为 `Shengjian_<版本>_x64-setup.exe`，版本与 `v<版本>` 标签一致。旧版没有此更新器，需要手动安装一次。

1. 发布者保留原始 Ed25519 私钥，默认位置为当前用户目录的 `.shengjian-release/ed25519.pem`，也可以通过 `SHENGJIAN_SIGNING_KEY` 指定。请单独加密备份，禁止放入项目、公开源代码包、安装包或 release 附件。`node scripts/sign-release.cjs --public` 仅输出公钥。
2. 准备好最终名称的安装包后运行 `node scripts/sign-release.cjs <安装包路径>`。该命令验证公钥是否与 `frontend/src-tauri/src/updates.rs` 一致，生成同名 `.exe.sig` 和 `SHA256SUMS.txt`。签名消息是 UTF-8 的文件名、字节数和小写 SHA-256，各以 LF 结尾。不能在签名后修改安装包。
3. 在 release 草稿中放入安装包、签名及摘要，确认三者对应再发布。缺少签名、预发布或非更高版本都不会触发安装。这里的签名用于应用内更新验证，不能替代 Windows Authenticode。
4. 仅为独立发行的新分支首次建立信任根时才运行 `node scripts/sign-release.cjs --init`，并将输出的公钥写入该分支客户端。已发行客户端不能自动信任新公钥。

## 旧版和上游构建参考

以下为历史构建方式。当前 Windows 发行版以前述通用构建流程为准。

This guide explains source builds on each supported platform. Start with the build notes below, then use the platform instructions that match your machine.

## Build Notes

Install the committed frontend dependencies before building:

```bash
npm install -g pnpm@10.28.2
cd frontend
pnpm install --frozen-lockfile
```

Frozen installation keeps the lockfile and installed dependency set aligned. When intentionally changing dependencies, update and commit `pnpm-lock.yaml`.

- **Linux:** Meetily is built from source; choose acceleration for the environment where you build.
- **Windows packages:** Distribution builds use Vulkan-enabled Whisper and require an AVX2-capable x64 CPU. AVX-512 is not required.
- **CUDA:** NVIDIA CUDA support requires a compatible source build and CUDA toolchain; the standard Windows installer does not select it automatically.

### Windows CUDA release toolchain

`scripts/windows-build-env.ps1` selects Visual Studio **2022** (v143), not a newer Visual Studio release that may be incompatible with CUDA 12.9. If a registered VS 2022 C++ installation is unavailable, it also supports the project-local toolchain at `.build-tools/vs2022`:

- `VC/Tools/MSVC/14.44.35207`: matching x64 compiler, linker, headers, and CRT import libraries from Microsoft's VS 2022 packages.
- `VC/Redist/MSVC/14.44.35112`: app-local VC143 CRT and OpenMP redistributables.
- `VC/Auxiliary/Build/vcvarsall.bat` and `vcvars64.bat`: x64 environment entry points required by `nvcc` host detection.
- `sdk/Windows Kits/10`: SDK 10.0.26100.0 headers, x64 libraries, resource compiler, and manifest tools.
- `Common7/IDE/CommonExtensions/Microsoft/CMake`: CMake 3.31.6 and Ninja 1.12.1.

This is a project-local deployment, not a registered system-wide Visual Studio installation. The local packages, CMake, and NSIS are build tools only and are not included in the application installer. Use official Microsoft package payloads with their SHA-256 checksums; do not substitute old CRT import libraries or generated compatibility stubs. The v143 C++ and CUDA compile/link probes pass with this layout.

Put the Rust MSVC toolchain and Node.js on `PATH`. Set `RUSTUP_HOME` if needed. Point sherpa-onnx at its actual cached library directory before building:

```powershell
$env:SHERPA_ONNX_LIB_DIR = (Resolve-Path '.\target\sherpa-onnx-prebuilt\sherpa-onnx-v1.13.8-win-x64-shared-MT-Release-lib\lib').Path
.\scripts\build-windows-cuda.ps1 -SkipHelper -SkipQwenHelper
```

Only use those skip options when both staged helpers are already verified and their source has not changed. The command still rebuilds the frontend, desktop application, and NSIS installer. `-SkipFrontend` is available only after a separate successful production frontend build. Output is under `target/release/bundle/nsis`.

If reusing CMake output from a different toolchain installation path, rename the affected dependency's `out/build` directory before rebuilding so its cached compiler and Ninja paths are regenerated. Do not reuse an old installer as evidence of a new build.

For native speaker tests, place the test executable in an isolated directory alongside the same sherpa-onnx, ONNX Runtime, and VC143 DLLs shipped by the installer. A globally discoverable older ONNX Runtime can crash sherpa-onnx before the test executes; the packaged application resolves its runtime beside the executable. The 0.7.2 release checks this isolated configuration with the Chinese `speaker 1 → speaker 2 → speaker 1` reference test, the Qwen CUDA probe, and an extracted-installer checksum audit.

<details>
<summary>Linux</summary>

## 🐧 Building on Linux

This guide helps you build Meetily on Linux with **automatic GPU acceleration**. The build system detects your hardware and configures the best performance automatically.

---

### 🚀 Quick Start (Recommended for Beginners)

If you're new to building on Linux, start here. These simple commands work for most users:

#### 1. Install Basic Dependencies

```bash
# Ubuntu/Debian
sudo apt update
sudo apt install build-essential cmake git

# Fedora/RHEL
sudo dnf install gcc-c++ cmake git

# Arch Linux
sudo pacman -S base-devel cmake git
```

#### 2. Build and Run

```bash
# Development mode (with hot reload)
./dev-gpu.sh

# Production build
./build-gpu.sh
```

**That's it!** The scripts automatically detect your GPU and configure acceleration.

### What Happens Automatically?

- ✅ **NVIDIA GPU** → CUDA acceleration (if toolkit installed)
- ✅ **AMD GPU** → ROCm acceleration (if ROCm installed)
- ✅ **No GPU** → Optimized CPU mode (still works great!)

> 💡 **Tip:** If you have an NVIDIA or AMD GPU but want better performance, jump to the [GPU Setup](#-gpu-setup-guides-intermediate) section below.

---

### 🧠 Understanding Auto-Detection

The build scripts (`dev-gpu.sh` and `build-gpu.sh`) orchestrate the entire build process. Here's how they work:

1.  **Detect location:** Find `package.json` (works from project root or `frontend/`)
2.  **Auto-detect GPU:** Run `scripts/auto-detect-gpu.js` (or use `TAURI_GPU_FEATURE` if set)
3.  **Build Sidecar:** Build `llama-helper` with the detected feature (debug or release)
4.  **Copy Binary:** Copy the built sidecar to `src-tauri/binaries` with the target triple
5.  **Run Tauri:** Call `npm run tauri:dev` or `tauri:build` with the feature flag passed via env var

#### Detection Priority

| Priority | Hardware        | What It Checks                                               | Result                  |
| -------- | --------------- | ------------------------------------------------------------ | ----------------------- |
| 1️⃣       | **NVIDIA CUDA** | `nvidia-smi` exists + (`CUDA_PATH` or `nvcc` found)          | `--features cuda`       |
| 2️⃣       | **AMD ROCm**    | `rocm-smi` exists + (`ROCM_PATH` or `hipcc` found)           | `--features hipblas`    |
| 3️⃣       | **Vulkan**      | `vulkaninfo` exists + `VULKAN_SDK` + `BLAS_INCLUDE_DIRS` set | `--features vulkan`     |
| 4️⃣       | **OpenBLAS**    | `BLAS_INCLUDE_DIRS` set                                      | `--features openblas`   |
| 5️⃣       | **CPU-only**    | None of the above                                            | (no features, pure CPU) |

#### Common Scenarios

| Your System               | Auto-Detection Result       | Why                          |
| ------------------------- | --------------------------- | ---------------------------- |
| Clean Linux install       | CPU-only                    | No GPU SDK detected          |
| NVIDIA GPU + drivers only | CPU-only                    | CUDA toolkit not installed   |
| NVIDIA GPU + CUDA toolkit | **CUDA acceleration** ✅    | Full detection successful    |
| AMD GPU + ROCm            | **HIPBlas acceleration** ✅ | Full detection successful    |
| Vulkan drivers only       | CPU-only                    | Vulkan SDK + env vars needed |
| Vulkan SDK configured     | **Vulkan acceleration** ✅  | All requirements met         |

> 💡 **Key Insight:** Having GPU drivers alone isn't enough. You need the **development SDK** (CUDA toolkit, ROCm, or Vulkan SDK) for acceleration.

---

### 🔧 GPU Setup Guides (Intermediate)

Want better performance? Follow these guides to enable GPU acceleration.

#### 🟢 NVIDIA CUDA Setup

**Prerequisites:** NVIDIA GPU with compute capability 5.0+ (check: `nvidia-smi --query-gpu=compute_cap --format=csv`)

##### Step 1: Install CUDA Toolkit

```bash
# Ubuntu/Debian (CUDA 12.x)
sudo apt install nvidia-driver-550 nvidia-cuda-toolkit

# Verify installation
nvidia-smi          # Shows GPU info
nvcc --version      # Shows CUDA version
```

##### Step 2: Build with CUDA

```bash
# Set your GPU's compute capability
# Example: RTX 3080 = 8.6 → use "86"
# Example: GTX 1080 = 6.1 → use "61"

CMAKE_CUDA_ARCHITECTURES=75 \
CMAKE_CUDA_STANDARD=17 \
CMAKE_POSITION_INDEPENDENT_CODE=ON \
./build-gpu.sh
```

> 💡 **Finding Your Compute Capability:**
>
> ```bash
> nvidia-smi --query-gpu=compute_cap --format=csv
> ```
>
> Convert `7.5` → `75`, `8.6` → `86`, etc.

**Why these flags?**

- `CMAKE_CUDA_ARCHITECTURES`: Optimizes for your specific GPU
- `CMAKE_CUDA_STANDARD=17`: Ensures C++17 compatibility
- `CMAKE_POSITION_INDEPENDENT_CODE=ON`: Fixes linking issues on modern systems

---

#### 🔵 Vulkan Setup (Cross-Platform Fallback)

Vulkan works on NVIDIA, AMD, and Intel GPUs. Good choice if CUDA/ROCm don't work.

##### Step 1: Install Vulkan SDK and BLAS

```bash
# Ubuntu/Debian
sudo apt install vulkan-sdk libopenblas-dev

# Fedora
sudo dnf install vulkan-devel openblas-devel

# Arch Linux
sudo pacman -S vulkan-devel openblas
```

##### Step 2: Configure Environment

```bash
# Add to ~/.bashrc or ~/.zshrc
export VULKAN_SDK=/usr
export BLAS_INCLUDE_DIRS=/usr/include/x86_64-linux-gnu

# Apply changes
source ~/.bashrc
```

##### Step 3: Build

```bash
./build-gpu.sh
```

The script will automatically detect Vulkan and build with `--features vulkan`.

---

#### 🔴 AMD ROCm Setup (AMD GPUs Only)

**Prerequisites:** AMD GPU with ROCm support (RX 5000+, Radeon VII, etc.)

```bash
# Ubuntu/Debian
# Add ROCm repository (see https://rocm.docs.amd.com for latest)
sudo apt install rocm-smi hipcc

# Set environment
export ROCM_PATH=/opt/rocm

# Verify
rocm-smi            # Shows GPU info
hipcc --version     # Shows ROCm version

# Build
./build-gpu.sh
```

---

### 🎯 Advanced Usage

#### Manual Feature Override

Want to force a specific acceleration method? Use the `TAURI_GPU_FEATURE` environment variable with the shell scripts:

```bash
# Force CUDA (ignore auto-detection)
TAURI_GPU_FEATURE=cuda ./dev-gpu.sh
TAURI_GPU_FEATURE=cuda ./build-gpu.sh

# Force Vulkan
TAURI_GPU_FEATURE=vulkan ./dev-gpu.sh
TAURI_GPU_FEATURE=vulkan ./build-gpu.sh

# Force ROCm (HIPBlas)
TAURI_GPU_FEATURE=hipblas ./dev-gpu.sh
TAURI_GPU_FEATURE=hipblas ./build-gpu.sh

# Force CPU-only (for testing)
TAURI_GPU_FEATURE="" ./dev-gpu.sh
TAURI_GPU_FEATURE="" ./build-gpu.sh

# Force OpenBLAS (CPU-optimized)
TAURI_GPU_FEATURE=openblas ./dev-gpu.sh
TAURI_GPU_FEATURE=openblas ./build-gpu.sh
```

#### Build Output Location

After successful build:

```
src-tauri/target/release/bundle/appimage/Meetily_<version>_amd64.AppImage
```

---

### 🧭 Troubleshooting

#### "CUDA toolkit not found"

- **Fix:** Install `nvidia-cuda-toolkit` or set `CUDA_PATH` environment variable
- **Check:** `nvcc --version` should work

#### "Vulkan detected but missing dependencies"

- **Fix:** Set both `VULKAN_SDK` and `BLAS_INCLUDE_DIRS` environment variables
- **Example:**
  ```bash
  export VULKAN_SDK=/usr
  export BLAS_INCLUDE_DIRS=/usr/include/x86_64-linux-gnu
  ```

#### "AppImage build stripping symbols"

- **Fix:** Already handled! `build-gpu.sh` sets `NO_STRIP=true` automatically
- **Why:** Prevents runtime errors from missing symbols

#### Build works but no GPU acceleration

- **Check detection:** Look at the build output for GPU detection messages
- **Verify:** `nvidia-smi` (NVIDIA) or `rocm-smi` (AMD) should work
- **Missing SDK:** Install the development toolkit, not just drivers

</details>

<details>
<summary>macOS</summary>

## 🍎 Building on macOS

On macOS, the build process is simplified as GPU acceleration (Metal) is enabled by default.

### 1. Install Dependencies

```bash
# Install Homebrew (if not already installed)
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# Install required tools
brew install cmake node pnpm
```

### 2. Build and Run

```bash
# Development mode (with hot reload)
pnpm tauri:dev

# Production build
pnpm tauri:build
```

The application will be built with Metal GPU acceleration automatically.

</details>

<details>
<summary>Windows</summary>

## 🪟 Building on Windows

### 1. Install Dependencies

- **Node.js:** Download and install from [nodejs.org](https://nodejs.org/).
- **Rust:** Install from [rust-lang.org](https://www.rust-lang.org/tools/install).
- **pnpm:** Install version 9.15.9 with `npm install -g pnpm@9.15.9`.
- **Visual Studio Build Tools:** Install the "Desktop development with C++" workload from the Visual Studio Installer.
- **CMake:** Download and install from [cmake.org](https://cmake.org/download/).

### 2. Build and Run

```powershell
pnpm install --frozen-lockfile
```

```powershell
# Development mode (with hot reload)
pnpm tauri:dev

# Production build
pnpm tauri:build
```

By default, the application will be built with CPU-only processing. To enable GPU acceleration, see the [GPU Acceleration Guide](GPU_ACCELERATION.md).

### Windows Distribution Builds

The commands above create a local source build. Use the production Windows build workflow for an installer intended for other computers: it enables Vulkan. Rust targets `x86-64-v2`; native Whisper retains AVX2 with host-native specialization and AVX-512 disabled.

The distribution workflows (`build.yml`, `build-windows.yml`, and `build-devtest.yml`) set `CMAKE_PROJECT_INCLUDE` to `.github/force-portable-ggml.cmake`, which forces `GGML_NATIVE=OFF`, and use `RUSTFLAGS=-C target-cpu=x86-64-v2`. The hook configures Whisper's native C/C++ build; Rust flags do not. `WHISPER_NATIVE=OFF` and plain `GGML_*` variables are not replacements.

</details>
