use std::{env, fs, path::PathBuf};

fn main() {
    let dart_cipher = "../../../lib/features/account/data/credential_cipher.dart";
    println!("cargo:rerun-if-changed={dart_cipher}");
    let source = fs::read_to_string(dart_cipher).expect("read Flutter backup format");
    // The portable v1 format ships the same compatibility key in both apps.
    // Extract it from its defining source without writing it to build logs.
    let encoded = source
        .split_once("Key.fromBase64('")
        .and_then(|(_, rest)| rest.split_once("')"))
        .map(|(key, _)| key)
        .expect("find Flutter v1 backup key");
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
    fs::write(output.join("flutter-v1.b64"), encoded).expect("stage Flutter backup format");

    let dart_constants = "../../../lib/common/constants.dart";
    println!("cargo:rerun-if-changed={dart_constants}");
    let constants = fs::read_to_string(dart_constants).expect("read Flutter client identity");
    for (name, file) in [("appKey", "app-key"), ("appSec", "app-signing-salt")] {
        let prefix = format!("static const String {name} = '");
        let value = constants
            .split_once(&prefix)
            .and_then(|(_, rest)| rest.split_once("';"))
            .map(|(value, _)| value)
            .filter(|value| {
                !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
            })
            .expect("find Flutter client signature constant");
        fs::write(output.join(file), value).expect("stage Flutter client signature constant");
    }
}
