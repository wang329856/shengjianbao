Source: esaxx-rs 0.1.10 from crates.io (original archive SHA-256:
d817e038c30374a4bcb22f94d0a8a0e216958d4c3dcde369b1439fec4bdda6e6).

The original Meetily manifest references a deleted dynamic-MSVC fork. This copy
changes only the non-macOS build's `static_crt(true)` to `static_crt(false)` to
match Rust/Tauri's dynamic MSVC runtime and avoid mixed CRT linker errors.
The upstream license remains in LICENSE.
