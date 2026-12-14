param([switch]$DownloadQwen, [ValidateSet('0.6B', '1.7B')][string]$ModelSize = '1.7B')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (!(Get-Command uv -ErrorAction SilentlyContinue)) { throw 'Install uv first: https://docs.astral.sh/uv/getting-started/installation/' }
& uv venv --python 3.12 .venv --allow-existing
if ($LASTEXITCODE) { throw 'Python environment creation failed.' }
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
# CUDA wheels include their own CUDA runtime; a compatible NVIDIA driver is required.
& uv pip install --python $python 'torch==2.8.0' 'torchaudio==2.8.0' --index-url https://download.pytorch.org/whl/cu128 --link-mode copy
if ($LASTEXITCODE) { throw 'CUDA PyTorch installation failed.' }
& uv pip install --python $python -r requirements.txt -c constraints-cuda.txt --link-mode copy
if ($LASTEXITCODE) { throw 'Chinese meeting service installation failed.' }
& $python -I -c "import torch; print('PyTorch:', torch.__version__, 'CUDA:', torch.version.cuda); assert torch.cuda.is_available(), 'CUDA unavailable; check the NVIDIA driver'; print(torch.cuda.get_device_name(0))"
if ($LASTEXITCODE) { throw 'CUDA verification failed.' }
if ($DownloadQwen) {
    & $python -I download_models.py --size $ModelSize
    if ($LASTEXITCODE) { throw 'Qwen3-ASR download failed.' }
}
