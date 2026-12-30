mod frontend;
mod notices;

fn main() {
    for path in [
        "../src",
        "ui",
        "frontend.rs",
        "notices.rs",
        "../LICENSE",
        "../Cargo.lock",
        "frontend.lock.json",
        "../tsconfig.json",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    frontend::build().expect("could not build the Veil WebView assets");
    notices::collect().expect("could not collect third-party licenses");
    tauri_build::build();
}
