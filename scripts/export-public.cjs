const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

const root = fs.realpathSync(path.resolve(__dirname, '..'));
const version = require('../frontend/package.json').version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Unexpected version');
const required = new Set([
  '.gitattributes', '.gitignore', 'Cargo.toml', 'Cargo.lock', 'LICENSE.md',
  'README.md', 'README.en.md', 'PRIVACY_POLICY.md', '版本更新记录.md',
  'docs/中文使用指南.md', 'docs/bailian-meeting-asr.md', 'docs/BUILDING.md',
  'docs/GPU_ACCELERATION.md', 'docs/architecture.md', 'docs/index.html',
  'docs/brand/icon.png', 'docs/brand/welcome.png', 'docs/brand/preview.png',
  '.github/ISSUE_TEMPLATE/bug_report.md', 'scripts/export-public.cjs',
  'frontend/package.json', 'frontend/pnpm-lock.yaml', 'frontend/src/locales/zh-CN.json',
  'frontend/src-tauri/Cargo.toml', 'frontend/.env.example', 'backend/temp.env',
  'frontend/src-tauri/tauri.conf.json', 'frontend/src-tauri/tauri.windows-slim.conf.json',
  'frontend/src-tauri/assets/campplus.onnx', 'frontend/src-tauri/assets/campplus.LICENSE',
  'qwen-helper/assets/cuda-probe.onnx', 'scripts/build-windows-slim.ps1',
]);
const fixture = 'frontend/src-tauri/tests/fixtures/he_aac_48k_5s.m4a';
const excluded = /(?:^|\/)(?:\.git|\.github|node_modules|target|dist|out|logs|recordings|transcripts|binaries|\.next|\.venv|__pycache__|\.agents|\.vscode|\.idea|\.codex|\.ssh|\.env[^/]*|\.npmrc|lib_old_complex\.rs|core-old\.rs|recording_saver_old\.rs|build_backup\.bat|CLEANUP_PLAN\.md|LOGGING_OPTIMIZATIONS\.md|NOTIFICATION_TESTING\.md|(?:meeting-ai|store|credentials|secrets|transcripts|metadata|local-profile)\.json)(?:\/|$)/i;
const source = /\.(?:rs|toml|lock|ts|tsx|css|js|mjs|cjs|md|yaml|yml|ps1|bat|cmd|sh|py|cpp|cmake|h|hxx|sql|swift|plist|xml|nsi|patch|tpl|html|gitignore|orig|LICENSE)$/;
const asset = /^(?:frontend\/(?:public\/mascot\/[\w/-]+\.(?:png|webp)|src\/app\/favicon\.ico|src-tauri\/(?:icons\/[\w.@/-]+\.(?:ico|icns|png|svg)|assets\/qwen-gpu\/(?:0\.6b|1\.7b)\/(?:encoder|decoder)\.onnx))|docs\/brand\/(?:icon|welcome|preview)\.png)$/;

function include(file) {
  if (required.has(file) || file === fixture) return true;
  if (!/^(?:backend|frontend|llama-helper|qwen-helper|scripts|vendor)\//.test(file) || excluded.test(file)) return false;
  return source.test(file) || asset.test(file) ||
    /^frontend\/(?:components|tsconfig|src-tauri\/(?:tauri[\w.-]*\.conf|config\/backend_config|templates\/[\w-]+|assets\/qwen-gpu\/(?:0\.6b|1\.7b)\/weights))\.json$/.test(file) ||
    /^backend\/(?:Dockerfile\.[\w-]+|whisper-custom\/server\/CMakeLists\.txt|(?:chinese_meeting\/)?(?:requirements|constraints-cuda)\.txt)$/.test(file) ||
    /^vendor\/esaxx-rs\/(?:LICENSE|data\/eighty\.txt)$/.test(file);
}

const patterns = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['credential', /\b(?:sk-[\w-]{20,}|gh[pousr]_\w{24,}|github_pat_\w{20,}|phc_\w{20,}|AIza[\w-]{30,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{15,}|eyJ[\w-]{12,}\.[\w-]+\.[\w-]+)/],
  ['literal secret', /\b(?:api[_-]?key|access[_-]?token|secret[_-]?key|password|authorization|auth[_-]?token)["']?\s*[:=]\s*["'][\w+/=.-]{20,}["']/i],
  ['home directory', /[a-z]:[\\/]+users[\\/]+(?!\$|YourName\b)[\w.-]+[\\/]|\/(?:Users|home)\/[\w.-]+\//i],
  ['personal email', /\b[\w.+-]+@(?:gmail|qq|163|126|hotmail|outlook|sina)\.com\b/i],
  ['phone number', /(?<![\w.])1[3-9]\d{9}(?!\w)/],
];

function inspect(file) {
  const full = path.join(root, file);
  if (file.split('/').includes('..') || fs.realpathSync(full) !== full || !fs.lstatSync(full).isFile()) {
    throw new Error(`Unsafe input: ${file}`);
  }
  const bytes = fs.readFileSync(full);
  if (file === fixture) {
    if (createHash('sha256').update(bytes).digest('hex') !== 'ca0d4d2c4dbaf5933e4e2edd73f3ac0e5c9a5823b7bb34a090415039035102a2') {
      throw new Error('Unexpected audio fixture');
    }
  } else if (file.endsWith('.onnx') || asset.test(file)) {
    if (/\.(?:png|webp)$/.test(file) && /eXIf|iTXt|tEXt|zTXt|EXIF|XMP /.test(bytes.toString('latin1'))) {
      throw new Error(`Check image metadata: ${file}`);
    }
  } else {
    if (bytes.includes(0)) throw new Error(`Unexpected binary: ${file}`);
    const text = bytes.toString('utf8');
    if (file.endsWith('.env.example') && text.split(/\r?\n/).some(line => !/^(?:\s*|#.*|TAURI_SIGNING_PRIVATE_KEY(?:_PASSWORD)?=)$/.test(line))) {
      throw new Error(`Nonempty environment sample: ${file}`);
    }
    if (file === 'backend/temp.env' && text.trim().split(/\r?\n/).some(line => !/^(ANTHROPIC|GROQ|OPENAI)_API_KEY=g?api_key_here$/.test(line))) {
      throw new Error('Unexpected backend environment values');
    }
    for (const [name, pattern] of patterns) {
      if (pattern.test(text)) throw new Error(`Review ${name} in ${file}`);
    }
  }
  return bytes;
}

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
if (git('rev-parse', '--show-prefix').trim()) throw new Error('Run in the source repository, not an exported subdirectory');
const candidates = git('ls-files', '-co', '--exclude-standard', '-z');
const files = candidates.split('\0').filter(file => file && include(file) && fs.existsSync(path.join(root, file)));
for (const file of [...required, fixture]) {
  if (!files.includes(file)) throw new Error(`Missing release input: ${file}`);
}
const contents = files.map(file => [file, inspect(file)]);
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });
if (fs.realpathSync(dist) !== dist) throw new Error('Unexpected output directory');
const destination = fs.mkdtempSync(path.join(dist, `shengjian-${version}-source-`));
for (const [file, bytes] of contents) {
  const output = path.join(destination, file);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, bytes, { flag: 'wx' });
}
console.log(`Exported ${files.length} files without Git history. Review before publication.`);
console.log(path.relative(root, destination));
