// AST-based source localization. Never changes API IDs, enum values, model IDs or user content.
const fs = require('fs');
const path = require('path');
let ts;
try { ts = require('../frontend/node_modules/typescript'); }
catch {
  const store = path.join(__dirname, '../frontend/node_modules/.pnpm');
  ts = require(path.join(store, fs.readdirSync(store).find(name => name.startsWith('typescript@')), 'node_modules/typescript'));
}
const root = path.join(__dirname, '../frontend/src');
const dictionaryPath = path.join(__dirname, '../frontend/src/locales/zh-CN.json');
const dictionary = fs.existsSync(dictionaryPath) ? JSON.parse(fs.readFileSync(dictionaryPath, 'utf8')) : {};
const attributes = new Set(['placeholder', 'title', 'alt', 'aria-label', 'description', 'label']);
const fields = new Set(['label', 'title', 'description', 'message', 'userMessage', 'text', 'warning', 'displayName', 'name']);
const setters = /^(setError|setStatus|set.*Message|set.*Error|set.*Warning|showModal|Error|alert|confirm)$/;
const candidates = new Map();
const normalize = s => s.replace(/\s+/g, ' ').trim();
function walkDir(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walkDir(path.join(dir, d.name)) : /\.tsx?$/.test(d.name) ? [path.join(dir, d.name)] : []); }
for (const file of walkDir(root)) {
  if (/BasicBlockNoteTest|\/locales\//.test(file.replaceAll('\\','/'))) continue;
  let source = fs.readFileSync(file, 'utf8');
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const changes = [];
  function eligible(node) {
    const parent = node.parent;
    if (ts.isElementAccessExpression(parent) || ts.isBinaryExpression(parent) && ![ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.PlusToken].includes(parent.operatorToken.kind)) return false;
    if (ts.isJsxText(node)) return true;
    if (ts.isJsxAttribute(parent)) return attributes.has(parent.name.getText(tree));
    if (ts.isPropertyAssignment(parent)) return fields.has(parent.name.getText(tree).replaceAll(/['"]/g,''));
    if (ts.isCallExpression(parent)) {
      const expr = parent.expression.getText(tree);
      return expr.startsWith('toast.') || setters.test(expr) || expr === 'useState' && /[A-Z][a-z]+\s+[A-Za-z]+/.test(node.text || '');
    }
    // Ternary display strings inside JSX, toast, titles, error setters.
    let ancestor = parent;
    for (let i=0;i<5 && ancestor;i++,ancestor=ancestor.parent) {
      if (ts.isJsxExpression(ancestor)) return !ts.isJsxAttribute(ancestor.parent) || attributes.has(ancestor.parent.name.getText(tree));
      if (ts.isCallExpression(ancestor)) { const name=ancestor.expression.getText(tree); return name.startsWith('toast.') || setters.test(name); }
    }
    return false;
  }
  function visit(node) {
    if (ts.isTemplateExpression(node) && eligible(node)) {
      const parts = [node.head.text, ...node.templateSpans.map(span => span.literal.text)];
      const key = normalize(parts.map((text,i) => text + (i < parts.length-1 ? `{${i}}` : '')).join(''));
      if (/[A-Za-z]{2}/.test(key) && !/[\u3400-\u9fff]/.test(key)) {
        if (!candidates.has(key)) candidates.set(key, []);
        candidates.get(key).push(path.relative(root,file));
        if (Object.hasOwn(dictionary, key)) {
          const expressions=node.templateSpans.map(span => span.expression.getText(tree));
          const value='`'+dictionary[key].replaceAll('`','\\`').replace(/\{(\d+)\}/g,(_,i) => '${'+expressions[Number(i)]+'}')+'`';
          changes.push({start:node.getStart(tree),end:node.end,value});
          return;
        }
      }
    }
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)) && eligible(node)) {
      const raw = ts.isJsxText(node) ? node.getText(tree) : node.text;
      const key = normalize(raw);
      if (/[a-zA-Z]{2}/.test(key) && !/[\u3400-\u9fff]/.test(key)) {
        if (!candidates.has(key)) candidates.set(key, []);
        candidates.get(key).push(path.relative(root,file));
        if (Object.hasOwn(dictionary, key)) {
          const translated = dictionary[key];
          const value = ts.isJsxText(node) ? raw.replace(/\S[\s\S]*\S|\S/,translated) : JSON.stringify(translated);
          changes.push({ start:node.getStart(tree), end:node.end, value });
        }
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(tree);
  if (process.argv.includes('--apply') && changes.length) {
    for (const c of changes.sort((a,b)=>b.start-a.start)) source=source.slice(0,c.start)+c.value+source.slice(c.end);
    fs.writeFileSync(file,source);
  }
}
const remaining = [...candidates].filter(([key])=>!dictionary[key]).map(([text,files])=>({text,files:[...new Set(files)]}));
fs.writeFileSync(path.join(__dirname,'../docs/localization-audit.json'),JSON.stringify(remaining,null,2));
console.log(`UI candidates: ${candidates.size}; translated: ${candidates.size-remaining.length}; remaining (including brands/identifiers): ${remaining.length}`);
if (process.argv.includes('--list')) for (const [i,item] of remaining.entries()) console.log(`${i}\t${item.text}`);
