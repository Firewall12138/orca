use std::env;
use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PolicyAction {
    Allow,
    ConfirmWrite,
    Deny,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainRule {
    pub pattern: String,
    pub action: PolicyAction,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyConfig {
    #[serde(default = "default_idle_detach_ms")]
    pub idle_detach_ms: u64,
    #[serde(default = "default_true")]
    pub show_virtual_cursor: bool,
    #[serde(default = "default_true")]
    pub prefer_light_lane: bool,
    #[serde(default = "default_action")]
    pub default_action: PolicyAction,
    #[serde(default)]
    pub rules: Vec<DomainRule>,
}

fn default_idle_detach_ms() -> u64 {
    20_000
}

fn default_true() -> bool {
    true
}

fn default_action() -> PolicyAction {
    PolicyAction::Allow
}

impl Default for PolicyConfig {
    fn default() -> Self {
        Self {
            idle_detach_ms: default_idle_detach_ms(),
            show_virtual_cursor: true,
            prefer_light_lane: true,
            default_action: PolicyAction::Allow,
            rules: vec![
                DomainRule {
                    pattern: "localhost".to_string(),
                    action: PolicyAction::Allow,
                },
                DomainRule {
                    pattern: "127.0.0.1".to_string(),
                    action: PolicyAction::Allow,
                },
            ],
        }
    }
}

impl PolicyConfig {
    pub fn config_path() -> PathBuf {
        if let Ok(explicit) = env::var("ORCA_CHROME_BRIDGE_POLICY_PATH") {
            return PathBuf::from(explicit);
        }
        let home = env::var("HOME")
            .or_else(|_| env::var("USERPROFILE"))
            .unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home)
            .join(".config")
            .join("orca-chrome-bridge")
            .join("policy.json")
    }

    pub fn load_or_default() -> Self {
        let path = Self::config_path();
        match fs::read_to_string(&path) {
            Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
            Err(_) => Self::default(),
        }
    }

    pub fn save(&self) -> Result<(), String> {
        let path = Self::config_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        }
        let serialized = serde_json::to_string_pretty(self).map_err(|err| err.to_string())?;
        fs::write(&path, format!("{serialized}\n")).map_err(|err| err.to_string())
    }

    pub fn upsert_rule(&mut self, pattern: &str, action: PolicyAction) {
        let cleaned = pattern.trim().to_ascii_lowercase();
        if cleaned.is_empty() {
            return;
        }
        self.rules
            .retain(|r| r.pattern.to_ascii_lowercase() != cleaned);
        self.rules.push(DomainRule {
            pattern: cleaned,
            action,
        });
    }

    pub fn evaluate(&self, url: &str, is_mutating: bool) -> PolicyAction {
        let Some(host) = extract_host(url) else {
            return PolicyAction::Deny;
        };
        if host == "localhost" || host == "127.0.0.1" || host == "::1" {
            return PolicyAction::Allow;
        }
        let mut matched: Option<PolicyAction> = None;
        for rule in &self.rules {
            if host_matches(&host, &rule.pattern) {
                if rule.action == PolicyAction::Deny {
                    return PolicyAction::Deny;
                }
                matched = Some(rule.action);
            }
        }
        let effective = matched.unwrap_or(self.default_action);
        if effective == PolicyAction::ConfirmWrite && !is_mutating {
            return PolicyAction::Allow;
        }
        effective
    }
}

pub fn extract_host(url: &str) -> Option<String> {
    let (_, rest) = url.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit('@').next()?;
    let host = if host_port.starts_with('[') {
        host_port.trim_start_matches('[').split(']').next()?
    } else {
        host_port.split(':').next()?
    };
    if host.is_empty() {
        return None;
    }
    Some(host.to_ascii_lowercase())
}

fn host_matches(host: &str, pattern: &str) -> bool {
    let pat = pattern.trim().to_ascii_lowercase();
    if pat.is_empty() {
        return false;
    }
    if let Some(suffix) = pat.strip_prefix("*.") {
        return host == suffix || host.ends_with(&format!(".{suffix}"));
    }
    host == pat
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_deny_over_allow_and_wildcard_suffix() {
        let cfg = PolicyConfig {
            rules: vec![
                DomainRule {
                    pattern: "*.example.com".to_string(),
                    action: PolicyAction::Allow,
                },
                DomainRule {
                    pattern: "pay.example.com".to_string(),
                    action: PolicyAction::Deny,
                },
                DomainRule {
                    pattern: "*.prod.internal".to_string(),
                    action: PolicyAction::ConfirmWrite,
                },
            ],
            ..PolicyConfig::default()
        };
        assert_eq!(
            cfg.evaluate("https://docs.example.com/a", true),
            PolicyAction::Allow
        );
        assert_eq!(
            cfg.evaluate("https://pay.example.com/x", false),
            PolicyAction::Deny
        );
        assert_eq!(
            cfg.evaluate("https://a.prod.internal", false),
            PolicyAction::Allow
        );
        assert_eq!(
            cfg.evaluate("https://a.prod.internal", true),
            PolicyAction::ConfirmWrite
        );
    }
}
