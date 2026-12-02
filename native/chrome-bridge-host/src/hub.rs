use std::collections::{HashMap, VecDeque};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, oneshot};

const MAX_TIMELINE_ENTRIES: usize = 50;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineEntry {
    pub id: u64,
    pub timestamp: u64,
    pub method: String,
    pub tab_id: Option<i64>,
    pub lane: Option<String>,
    pub duration_ms: u64,
    pub ok: bool,
    pub summary: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingApprovalInfo {
    pub approval_id: String,
    pub tab_id: Option<i64>,
    pub method: String,
    pub domain: String,
    pub url: String,
    pub summary: String,
    pub created_at: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalDecision {
    AllowOnce,
    TrustDomain,
    Deny,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingHandoffInfo {
    pub handoff_id: String,
    pub tab_id: i64,
    pub reason: String,
    pub created_at: u64,
}

pub struct InteractionHub {
    pub events_tx: broadcast::Sender<serde_json::Value>,
    timeline: VecDeque<TimelineEntry>,
    next_timeline_id: u64,
    approvals: HashMap<String, (PendingApprovalInfo, oneshot::Sender<ApprovalDecision>)>,
    handoffs: HashMap<String, (PendingHandoffInfo, oneshot::Sender<bool>)>,
    ui_subscribers: usize,
}

impl InteractionHub {
    pub fn new() -> Self {
        let (events_tx, _) = broadcast::channel(256);
        Self {
            events_tx,
            timeline: VecDeque::with_capacity(MAX_TIMELINE_ENTRIES),
            next_timeline_id: 0,
            approvals: HashMap::new(),
            handoffs: HashMap::new(),
            ui_subscribers: 0,
        }
    }

    pub fn add_ui_subscriber(&mut self) {
        self.ui_subscribers += 1;
    }

    pub fn remove_ui_subscriber(&mut self) {
        self.ui_subscribers = self.ui_subscribers.saturating_sub(1);
    }

    pub fn has_ui_subscriber(&self) -> bool {
        self.ui_subscribers > 0
    }

    pub fn broadcast(&self, event_type: &str, payload: serde_json::Value) {
        let _ = self.events_tx.send(serde_json::json!({
            "jsonrpc": "2.0",
            "method": "bridge.event",
            "params": {
                "type": event_type,
                "timestamp": now_ms(),
                "payload": payload
            }
        }));
    }

    pub fn record_timeline(
        &mut self,
        method: String,
        tab_id: Option<i64>,
        lane: Option<String>,
        duration_ms: u64,
        ok: bool,
        summary: String,
        url: Option<String>,
    ) {
        self.next_timeline_id += 1;
        let entry = TimelineEntry {
            id: self.next_timeline_id,
            timestamp: now_ms(),
            method,
            tab_id,
            lane,
            duration_ms,
            ok,
            summary,
            url,
        };
        if self.timeline.len() >= MAX_TIMELINE_ENTRIES {
            self.timeline.pop_front();
        }
        self.timeline.push_back(entry.clone());
        self.broadcast("timeline_entry", serde_json::json!(entry));
    }

    pub fn list_timeline(&self) -> Vec<TimelineEntry> {
        self.timeline.iter().rev().cloned().collect()
    }

    pub fn create_approval(
        &mut self,
        info: PendingApprovalInfo,
    ) -> oneshot::Receiver<ApprovalDecision> {
        let (tx, rx) = oneshot::channel();
        self.broadcast("approval_requested", serde_json::json!(info));
        self.approvals.insert(info.approval_id.clone(), (info, tx));
        rx
    }

    pub fn resolve_approval(
        &mut self,
        approval_id: &str,
        decision: ApprovalDecision,
    ) -> Option<PendingApprovalInfo> {
        let (info, tx) = self.approvals.remove(approval_id)?;
        let _ = tx.send(decision);
        self.broadcast(
            "approval_resolved",
            serde_json::json!({ "approvalId": approval_id, "decision": decision }),
        );
        Some(info)
    }

    pub fn list_approvals(&self) -> Vec<PendingApprovalInfo> {
        self.approvals
            .values()
            .map(|(info, _)| info.clone())
            .collect()
    }

    pub fn create_handoff(&mut self, info: PendingHandoffInfo) -> oneshot::Receiver<bool> {
        let (tx, rx) = oneshot::channel();
        self.broadcast("handoff_requested", serde_json::json!(info));
        self.handoffs.insert(info.handoff_id.clone(), (info, tx));
        rx
    }

    pub fn resolve_handoff(&mut self, handoff_id: &str, resumed: bool) -> bool {
        let Some((info, tx)) = self.handoffs.remove(handoff_id) else {
            return false;
        };
        let _ = tx.send(resumed);
        self.broadcast(
            "handoff_resolved",
            serde_json::json!({ "handoffId": handoff_id, "tabId": info.tab_id, "resumed": resumed }),
        );
        true
    }

    pub fn list_handoffs(&self) -> Vec<PendingHandoffInfo> {
        self.handoffs
            .values()
            .map(|(info, _)| info.clone())
            .collect()
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
