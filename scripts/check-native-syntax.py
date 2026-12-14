"""Parse Rust source without a toolchain; this is not cargo check or a native build."""
from pathlib import Path
import tree_sitter as ts
import tree_sitter_rust
R=Path(__file__).resolve().parents[1]
parser=ts.Parser(ts.Language(tree_sitter_rust.language()))
files=list((R/'frontend/src-tauri/src').rglob('*.rs'))
errors=[]
for path in files:
    tree=parser.parse(path.read_bytes())
    if tree.root_node.has_error:
        errors.append(str(path.relative_to(R)))
if errors: raise SystemExit('Rust syntax errors: '+', '.join(errors))
print(f'Rust syntax parse passed: {len(files)} files (not type/link/runtime validation).')
