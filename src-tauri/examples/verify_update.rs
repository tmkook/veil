//! Check the exact artifact before publication without installing it.
use base64::{Engine, engine::general_purpose::STANDARD};
use minisign_verify::{PublicKey, Signature};
use std::{env, fs};

fn decode(encoded: &str) -> String {
    String::from_utf8(STANDARD.decode(encoded.trim()).unwrap()).unwrap()
}
fn main() {
    let path = env::args()
        .nth(1)
        .expect("provide an updater archive or exe");
    let key = PublicKey::decode(&decode(&env::var("VEIL_TAURI_PUBLIC_KEY").unwrap())).unwrap();
    let signature =
        Signature::decode(&decode(&fs::read_to_string(format!("{path}.sig")).unwrap())).unwrap();
    let mut bytes = fs::read(&path).unwrap();
    key.verify(&bytes, &signature, true)
        .expect("invalid signature");
    assert!(
        signature
            .trusted_comment()
            .split_whitespace()
            .any(|s| s == concat!("version:", env!("CARGO_PKG_VERSION")))
    );
    bytes[0] ^= 1;
    assert!(key.verify(&bytes, &signature, true).is_err());
    println!("Verified signature, version and rejection of altered bytes");
}
