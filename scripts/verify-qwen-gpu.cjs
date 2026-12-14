// Run the shipped native helper with only Windows system directories on PATH.
// Usage: node scripts/verify-qwen-gpu.cjs HELPER MODEL WAV OUTPUT
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const readline = require('node:readline');
const [helper, model, wav, output] = process.argv.slice(2);
if (!output) throw Error('HELPER MODEL WAV OUTPUT required');
const bytes = fs.readFileSync(wav);
let format, pcm;
for (let at = 12; at + 8 <= bytes.length;) {
  const size = bytes.readUInt32LE(at + 4), name = bytes.toString('ascii', at, at + 4);
  if (name === 'fmt ') format = bytes.subarray(at + 8, at + 8 + size);
  if (name === 'data') pcm = bytes.subarray(at + 8, at + 8 + size);
  at += 8 + size + (size % 2);
}
if (!format || !pcm || format.readUInt16LE(0) !== 1 || format.readUInt16LE(2) !== 1 || format.readUInt32LE(4) !== 16000 || format.readUInt16LE(14) !== 16) throw Error('16 kHz mono PCM16 WAV required');
const samples = Array.from({ length: pcm.length / 2 }, (_, i) => pcm.readInt16LE(i * 2) / 32768);
const env = { ...process.env, PATH: `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` };
delete env.PYTHONHOME;
delete env.PYTHONPATH;
const started = performance.now();
// Same layout/cwd as the desktop: qwen-gpu/ is private; CUDA 12 for cuDNN
// and the existing Whisper/summary helper is in the application root.
const child = spawn(path.resolve(helper), ['--model', path.resolve(model)], { env, cwd: path.dirname(path.dirname(path.resolve(helper))), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
const errors = [];
child.stderr.on('data', data => errors.push(data.toString()));
let waiter, ended = false, peakMiB = 0;
const lines = readline.createInterface({ input: child.stdout });
lines.on('line', line => { const value = JSON.parse(line); if (waiter) { const current = waiter; waiter = null; current.resolve(value); } });
child.on('exit', code => { ended = true; waiter?.reject(Error(`helper exited ${code}: ${errors.join('').slice(-2000)}`)); });
child.on('error', error => waiter?.reject(error));
const next = () => new Promise((resolve, reject) => { waiter = { resolve, reject }; });
const timer = setInterval(() => {
  try {
    const value = execFileSync(`${process.env.SystemRoot}\\System32\\nvidia-smi.exe`, ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { encoding: 'utf8', windowsHide: true });
    peakMiB = Math.max(peakMiB, ...value.trim().split(/\s+/).map(Number));
  } catch {}
}, 250);
const timeout = setTimeout(() => { child.kill(); }, 240000);
(async () => {
  try {
    const ready = await next();
    if (!ready.ready || ready.provider !== 'cuda') throw Error(JSON.stringify(ready));
    const report = { helper: path.resolve(helper), model: path.resolve(model), pythonRequired: false, sanitizedPath: env.PATH, ready, loadSeconds: (performance.now() - started) / 1000, samples: [] };
    const cases = process.argv[6] === '--single' ? [['cold', 1], ['warm', 1]] : [['cold', 1], ['warm', 1], ['repeated_50s', 12]];
    for (const [name, repeats] of cases) {
      const input = Array.from({ length: samples.length * repeats }, (_, i) => samples[i % samples.length]);
      const result = next();
      child.stdin.write(JSON.stringify({ type: 'transcribe', samples: input }) + '\n');
      const response = await result;
      if (!response.ok || !response.text?.trim() || response.provider !== 'cuda') throw Error(JSON.stringify(response));
      report.samples.push({ name, audioSeconds: input.length / 16000, ...response });
      console.log(JSON.stringify(report.samples.at(-1)));
    }
    report.peakTotalGpuMiB = peakMiB; // Includes the desktop and other GPU clients.
    fs.writeFileSync(output, JSON.stringify(report, null, 2));
  } finally {
    clearInterval(timer); clearTimeout(timeout); child.stdin.end();
    if (!ended) setTimeout(() => { if (!ended) child.kill(); }, 5000).unref();
  }
})().catch(error => { console.error(error); process.exitCode = 1; child.kill(); });
