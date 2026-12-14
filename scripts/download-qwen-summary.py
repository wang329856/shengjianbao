"""Repair this PC's Qwen 3.5 4B summary model using verified resumable ranges."""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
NAME = 'Qwen3.5-4B-Q4_K_M.gguf'
SIZE = 2740937888
SHA256 = '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4'
# Both repositories report the same bytes and SHA256. Pin the fast source revision.
SOURCES = [
    f'https://modelscope.cn/models/unsloth/Qwen3.5-4B-GGUF/resolve/167b4afc359863325cb4164418c715421b4e9118/{NAME}',
    f'https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/main/{NAME}',
]


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(4 * 1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def main():
    destination = Path(os.environ['APPDATA']) / 'com.meetily.ai/models/summary' / NAME
    cache = ROOT / '.build-tools/downloads/qwen35-4b'
    cache.mkdir(parents=True, exist_ok=True)
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and destination.stat().st_size == SIZE and digest(destination) == SHA256:
        print('Verified model already installed.', flush=True)
        return
    # Copy a contiguous partial download rather than modifying it in place.
    prefix = cache / 'prefix.bin'
    if not prefix.exists() and destination.exists() and 0 < destination.stat().st_size < SIZE:
        import shutil
        shutil.copyfile(destination, prefix)
    offset = prefix.stat().st_size if prefix.exists() else 0
    parts = [(start, min(start + 32 * 1024 * 1024, SIZE) - 1) for start in range(offset, SIZE, 32 * 1024 * 1024)]
    started = time.monotonic()

    def fetch(bounds):
        start, end = bounds
        part = cache / f'{start:012d}-{end:012d}.part'
        expected = end - start + 1
        for attempt in range(12):
            existing = part.stat().st_size if part.exists() else 0
            if existing == expected:
                return part
            if existing > expected:
                raise RuntimeError(f'Oversized cached range {part.name}')
            position = start + existing
            source = SOURCES[0 if attempt < 4 else attempt % len(SOURCES)]
            request = urllib.request.Request(source, headers={'Range': f'bytes={position}-{end}', 'Accept-Encoding': 'identity'})
            try:
                with urllib.request.urlopen(request, timeout=45) as response:
                    wanted = f'bytes {position}-{end}/{SIZE}'
                    if response.status != 206 or response.headers.get('Content-Range') != wanted:
                        raise RuntimeError(f'Unexpected range for {part.name}: HTTP {response.status}, {response.headers.get("Content-Range")}')
                    with part.open('ab') as output:
                        for block in iter(lambda: response.read(1024 * 1024), b''):
                            if output.tell() + len(block) > expected:
                                raise RuntimeError('Server sent more bytes than requested')
                            output.write(block)
                if part.stat().st_size == expected:
                    return part
                raise RuntimeError('Truncated response')
            except Exception as error:
                print(f'Range {start}: retry {attempt + 1}, {type(error).__name__}', flush=True)
                time.sleep(min(attempt + 1, 5))
        raise RuntimeError(f'Range failed after retries: {start}-{end}')

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(fetch, bounds) for bounds in parts]
        for count, future in enumerate(concurrent.futures.as_completed(futures), 1):
            future.result()
            if count % 4 == 0 or count == len(parts):
                print(f'Completed {count}/{len(parts)} ranges', flush=True)
    temporary = destination.with_suffix('.gguf.verified-download')
    check = hashlib.sha256()
    with temporary.open('wb') as output:
        paths = ([prefix] if offset else []) + [cache / f'{start:012d}-{end:012d}.part' for start, end in parts]
        for part in paths:
            with part.open('rb') as source:
                for block in iter(lambda: source.read(4 * 1024 * 1024), b''):
                    check.update(block)
                    output.write(block)
    actual = check.hexdigest()
    if temporary.stat().st_size != SIZE or actual != SHA256:
        raise RuntimeError(f'Integrity check failed; original file preserved. SHA256={actual}')
    with temporary.open('rb') as stream:
        if stream.read(4) != b'GGUF':
            raise RuntimeError('GGUF header missing')
    os.replace(temporary, destination)
    result = {'path': str(destination), 'bytes': SIZE, 'sha256': actual, 'seconds': round(time.monotonic() - started, 3), 'reusedPrefixBytes': offset, 'verified': True}
    (ROOT / 'docs/build-logs/qwen35-download-result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
