const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

const root = fs.realpathSync(path.resolve(__dirname, '..'));
const version = require('../frontend/package.json').version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Unexpected version');
const reviewedMedia = {
  'docs/screenshots/topic-overview.png': '9880aeb15d702d90ef3e8fd43ab0f0ed435e8ef00d002fd47120842b5d9d3721',
  'docs/screenshots/tasks.png': '821b241b22e38bd5ca736d139b17d5ba589111cee238ad3d34f90d5d461527a5',
  'docs/screenshots/ai-summary.png': '874591b69d12a9e0d21983ebc3d6b5350b2377f42af8c68c799bd39e30dcc39e',
  'docs/screenshots/home.png': '1530d3d136a59a7ba322f77c07c484b3c702f34d9c3d7310b6bb2578bea42f73',
  'docs/screenshots/live-transcription.png': '7cedb507a5654b355e602c9d2c67429ec017d32eb5ba35740f112ca61aaa7532',
  'docs/screenshots/mascot.png': '9e62744ab22b18d8731fd083552b939198f9617377c311bb78240d8d63e90cf8',
  'docs/screenshots/meeting-chat.png': 'b2aadaa98f254e541e3f270d6c482b25312df2c05fb65f485c5e97ed9ca555c5',
  'docs/screenshots/model-settings.png': '78380e3e8bfcdd12f3e43951d0afb3ee535ded60f537315104f310283adf23f0',
  'docs/screenshots/speaker-recognition.png': 'c6e0f26874e0f1a99394e50daf5e038f9fe0217a011c9d2daa26b053149410fe',
  'docs/screenshots/templates.png': 'db77935305d1e156ec9a42b90013cdd64a73fa698c8f79690d3fc135f87a7f4f',
  'docs/screenshots/transcript-playback.png': '2fabce2a9689f666673306b1fce2ada89e12851ae411f21dc8421dbb66718905',
  'docs/demo/overview.gif': '3fb7f1c88297113aa5784c956d4611e5127dd322346c41f834a5eb22cc9c128f',
};
const required = new Set([
  ...Object.keys(reviewedMedia), 'CONTRIBUTING.md', 'docs/FAQ.md', 'docs/ROADMAP.md',
  '.gitattributes', '.gitignore', 'Cargo.toml', 'Cargo.lock', 'LICENSE.md',
  'README.md', 'README.en.md', 'PRIVACY_POLICY.md', '版本更新记录.md',
  'docs/中文使用指南.md', 'docs/bailian-meeting-asr.md', 'docs/BUILDING.md',
  'docs/GPU_ACCELERATION.md', 'docs/architecture.md', 'docs/index.html',
  'docs/brand/icon.png', 'docs/brand/welcome.png', 'docs/brand/preview.png',
  '.github/ISSUE_TEMPLATE/bug_report.md', 'scripts/export-public.cjs', 'scripts/sign-release.cjs',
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
  if (Object.hasOwn(reviewedMedia, file)) {
    if (createHash('sha256').update(bytes).digest('hex') !== reviewedMedia[file]) {
      throw new Error(`Review demo media for privacy and update its SHA-256: ${file}`);
    }
  } else if (file === fixture) {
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
