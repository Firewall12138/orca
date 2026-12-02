mod ax_diff;
mod hub;
mod image_codec;
mod policy;
mod protocol;
mod router;

use std::env;
use std::process::ExitCode;

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.iter().any(|arg| arg == "--version" || arg == "-V") {
        println!(
            "orca-chrome-bridge-host {} (rust)",
            env!("CARGO_PKG_VERSION")
        );
        return ExitCode::SUCCESS;
    }

    if args.iter().any(|arg| arg == "--self-test") {
        match run_self_test() {
            Ok(()) => {
                println!("ok");
                return ExitCode::SUCCESS;
            }
            Err(err) => {
                eprintln!("self-test failed: {err}");
                return ExitCode::FAILURE;
            }
        }
    }

    if let Err(err) = router::run_native_host().await {
        eprintln!("[orca-chrome-bridge-host] fatal: {err}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

fn run_self_test() -> Result<(), String> {
    let mut cache = ax_diff::AxDiffCache::default();
    let nodes = vec![ax_diff::RawAxNode {
        ref_id: "e1".to_string(),
        role: "button".to_string(),
        name: "Submit".to_string(),
        value: None,
        depth: 0,
        focused: false,
        disabled: false,
        checked: None,
        bounds: None,
    }];
    let first = cache.process(1, "Test", "https://example.com", &nodes, false);
    if first.is_diff || !first.text.contains("[e1] button \"Submit\"") {
        return Err("unexpected first snapshot format".to_string());
    }
    let second = cache.process(1, "Test", "https://example.com", &nodes, false);
    if !second.is_diff || !second.text.contains("No change") {
        return Err("unexpected second diff format".to_string());
    }
    let decision = policy::PolicyConfig::default().evaluate("https://localhost:3000", true);
    if decision != policy::PolicyAction::Allow {
        return Err("localhost policy must allow".to_string());
    }
    Ok(())
}
