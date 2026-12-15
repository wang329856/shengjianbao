const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const location = process.env.SHENGJIAN_SIGNING_KEY || path.join(os.homedir(), '.shengjian-release', 'ed25519.pem');
const target = process.argv[2];
if (target === '--init') {
  fs.mkdirSync(path.dirname(location), {recursive:true, mode:0o700});
  const pair = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(location, pair.privateKey.export({type:'pkcs8',format:'pem'}), {flag:'wx', mode:0o600});
}
const key = crypto.createPrivateKey(fs.readFileSync(location));
const verify = crypto.createPublicKey(key);
const publicHex = verify.export({type:'spki',format:'der'}).subarray(-32).toString('hex');
if (target === '--init' || target === '--public') {
  console.log(publicHex);
} else {
  const version = require('../frontend/package.json').version;
  const name = `Shengjian_${version}_x64-setup.exe`;
  if (path.basename(target) !== name) throw Error('Unexpected installer name');
  if (!fs.readFileSync(path.join(__dirname,'../frontend/src-tauri/src/updates.rs'),'utf8').includes(publicHex)) throw Error('Signing key differs from application trust root');
  const bytes = fs.readFileSync(target);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const message = Buffer.from(`${name}\n${bytes.length}\n${hash}\n`);
  const signature = crypto.sign(null, message, key);
  if (!crypto.verify(null,message,verify,signature)) throw Error('Signature verification failed');
  fs.writeFileSync(target+'.sig', signature.toString('hex')+'\n');
  fs.writeFileSync(path.join(path.dirname(target),'SHA256SUMS.txt'),`${hash}  ${name}\n`);
  console.log(name,bytes.length,hash);
}
