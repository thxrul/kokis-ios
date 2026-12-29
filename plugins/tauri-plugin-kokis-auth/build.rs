const COMMANDS: &[&str] = &[];

fn main() {
    if std::env::var_os("IPHONEOS_DEPLOYMENT_TARGET").is_none() {
        std::env::set_var("IPHONEOS_DEPLOYMENT_TARGET", "15.0");
    }
    tauri_plugin::Builder::new(COMMANDS)
        .ios_path("ios")
        .build();
}
