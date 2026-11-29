/// Refuse to build inside an activated conda environment, on macOS.
///
/// `rustc` links `-liconv` on Apple targets, and takes whichever libiconv the
/// linker sees first. An activated conda environment puts its own `lib` on
/// that path and adds `-Wl,-rpath,$CONDA_PREFIX/bin/../lib`, so the binary
/// comes out asking for `@rpath/libiconv.2.dylib` instead of the system's
/// `/usr/lib/libiconv.2.dylib`. It then runs on the machine that built it and
/// nowhere else -- and not even there once the environment moves: macOS
/// refuses to map a library whose signature carries a different Team ID than
/// the process, which is what a packaged build reports as
///
///     Library not loaded: @rpath/libiconv.2.dylib
///     ... code signature ... not valid for use in process: mapping process
///     and mapped file (non-platform) have different Team IDs
///
/// The build succeeds, the application crashes at launch, and nothing in
/// between says why. Hence a refusal here rather than a note somewhere: this
/// is the one place every build passes through, whether it was started by npm,
/// by `cargo tauri build` or by the release workflow.
///
/// `MYSTRAL_ALLOW_CONDA=1` overrides it, for someone who knows what they are
/// doing and has a reason.
fn refuse_conda_on_macos() {
    println!("cargo:rerun-if-env-changed=CONDA_PREFIX");
    println!("cargo:rerun-if-env-changed=MYSTRAL_ALLOW_CONDA");

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    if std::env::var("MYSTRAL_ALLOW_CONDA").is_ok() {
        return;
    }
    let prefix = match std::env::var("CONDA_PREFIX") {
        Ok(p) if !p.trim().is_empty() => p,
        _ => return,
    };

    panic!(
        "\n\n\
         This build is running inside an activated conda environment:\n\
         \x20   CONDA_PREFIX={prefix}\n\n\
         On macOS the linker would then take conda's libiconv rather than the\n\
         system's, and the application would crash at launch with\n\
         \x20   Library not loaded: @rpath/libiconv.2.dylib\n\n\
         Leave the environment and build again:\n\
         \x20   conda deactivate          (until CONDA_PREFIX is empty)\n\
         \x20   npm run tauri build\n\n\
         Set MYSTRAL_ALLOW_CONDA=1 to build anyway.\n"
    );
}

fn main() {
    refuse_conda_on_macos();
    tauri_build::build()
}
