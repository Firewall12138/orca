use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

const MAX_NAME_CHARS: usize = 160;
const MAX_VALUE_CHARS: usize = 160;
const MAX_DIFF_RATIO: f64 = 0.55;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct NodeBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RawAxNode {
    pub ref_id: String,
    pub role: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub depth: usize,
    #[serde(default)]
    pub focused: bool,
    #[serde(default)]
    pub disabled: bool,
    #[serde(default)]
    pub checked: Option<bool>,
    #[serde(default)]
    pub bounds: Option<NodeBounds>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AxSnapshotOutput {
    pub text: String,
    pub is_diff: bool,
    pub node_count: usize,
    pub changed_count: usize,
    pub removed_count: usize,
}

struct CachedSnapshot {
    url: String,
    lines_by_ref: HashMap<String, String>,
    ordered_refs: Vec<String>,
}

#[derive(Default)]
pub struct AxDiffCache {
    per_tab: HashMap<i64, CachedSnapshot>,
}

impl AxDiffCache {
    pub fn invalidate_tab(&mut self, tab_id: i64) {
        self.per_tab.remove(&tab_id);
    }

    pub fn process(
        &mut self,
        tab_id: i64,
        title: &str,
        url: &str,
        nodes: &[RawAxNode],
        disable_diffing: bool,
    ) -> AxSnapshotOutput {
        let mut lines_by_ref = HashMap::with_capacity(nodes.len());
        let mut ordered_refs = Vec::with_capacity(nodes.len());
        let mut full_lines = Vec::with_capacity(nodes.len() + 2);
        full_lines.push(format!("Page: {} ({})", truncate(title, 120), url));

        for node in nodes {
            let line = format_node(node);
            ordered_refs.push(node.ref_id.clone());
            lines_by_ref.insert(node.ref_id.clone(), line.clone());
            full_lines.push(line);
        }

        let maybe_diff = if !disable_diffing {
            self.per_tab
                .get(&tab_id)
                .filter(|prev| prev.url == url)
                .and_then(|prev| compute_diff(prev, title, url, &ordered_refs, &lines_by_ref))
        } else {
            None
        };

        self.per_tab.insert(
            tab_id,
            CachedSnapshot {
                url: url.to_string(),
                lines_by_ref,
                ordered_refs,
            },
        );

        if let Some(diff) = maybe_diff {
            return diff;
        }

        AxSnapshotOutput {
            text: full_lines.join("\n"),
            is_diff: false,
            node_count: nodes.len(),
            changed_count: nodes.len(),
            removed_count: 0,
        }
    }
}

fn compute_diff(
    prev: &CachedSnapshot,
    title: &str,
    url: &str,
    ordered_refs: &[String],
    lines_by_ref: &HashMap<String, String>,
) -> Option<AxSnapshotOutput> {
    let curr_set: HashSet<&str> = ordered_refs.iter().map(String::as_str).collect();
    let mut added_or_changed = Vec::new();
    let mut removed = Vec::new();

    for ref_id in ordered_refs {
        let curr_line = &lines_by_ref[ref_id];
        match prev.lines_by_ref.get(ref_id) {
            None => added_or_changed.push(format!("+ {curr_line}")),
            Some(old_line) if old_line != curr_line => {
                added_or_changed.push(format!("~ {curr_line}"))
            }
            Some(_) => {}
        }
    }

    for old_ref in &prev.ordered_refs {
        if !curr_set.contains(old_ref.as_str()) {
            removed.push(old_ref.as_str());
        }
    }

    let total_changes = added_or_changed.len() + removed.len();
    let denom = ordered_refs.len().max(1) as f64;
    if total_changes > 0 && (total_changes as f64 / denom) > MAX_DIFF_RATIO {
        return None;
    }

    let mut out = Vec::with_capacity(added_or_changed.len() + 3);
    out.push(format!("Page (diff): {} ({})", truncate(title, 120), url));
    if total_changes == 0 {
        out.push("No change in accessibility tree.".to_string());
    } else {
        if !removed.is_empty() {
            out.push(format!("- removed: {}", removed.join(", ")));
        }
        out.extend(added_or_changed.iter().cloned());
    }

    Some(AxSnapshotOutput {
        text: out.join("\n"),
        is_diff: true,
        node_count: ordered_refs.len(),
        changed_count: added_or_changed.len(),
        removed_count: removed.len(),
    })
}

fn format_node(node: &RawAxNode) -> String {
    let indent = "  ".repeat(node.depth.min(10));
    let mut line = format!("{indent}[{}] {}", node.ref_id, node.role);
    if !node.name.is_empty() {
        line.push_str(&format!(
            " \"{}\"",
            escape_inline(&truncate(&node.name, MAX_NAME_CHARS))
        ));
    }
    if let Some(val) = &node.value {
        if !val.is_empty() {
            line.push_str(&format!(
                " value=\"{}\"",
                escape_inline(&truncate(val, MAX_VALUE_CHARS))
            ));
        }
    }
    if node.focused {
        line.push_str(" [focused]");
    }
    if node.disabled {
        line.push_str(" [disabled]");
    }
    if let Some(checked) = node.checked {
        line.push_str(if checked {
            " [checked]"
        } else {
            " [unchecked]"
        });
    }
    line
}

fn truncate(input: &str, max_chars: usize) -> String {
    let mut chars = input.chars();
    let collected: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{collected}...")
    } else {
        collected
    }
}

fn escape_inline(input: &str) -> String {
    input.replace(['\r', '\n', '\t'], " ").replace('"', "'")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(ref_id: &str, name: &str) -> RawAxNode {
        RawAxNode {
            ref_id: ref_id.to_string(),
            role: "button".to_string(),
            name: name.to_string(),
            value: None,
            depth: 1,
            focused: false,
            disabled: false,
            checked: None,
            bounds: None,
        }
    }

    #[test]
    fn emits_compact_diff_on_small_update() {
        let mut cache = AxDiffCache::default();
        let initial = vec![node("e1", "Save"), node("e2", "Cancel"), node("e3", "Help")];
        let r1 = cache.process(9, "App", "https://app.local", &initial, false);
        assert!(!r1.is_diff);
        let updated = vec![
            node("e1", "Saved"),
            node("e2", "Cancel"),
            node("e3", "Help"),
        ];
        let r2 = cache.process(9, "App", "https://app.local", &updated, false);
        assert!(r2.is_diff);
        assert_eq!(r2.changed_count, 1);
        assert!(r2.text.contains("~   [e1] button \"Saved\""));
        assert!(!r2.text.contains("Cancel"));
    }
}
