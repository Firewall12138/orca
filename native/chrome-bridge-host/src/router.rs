use std::collections::HashMap;
use std::env;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tokio::io::{stdin, stdout, AsyncWriteExt};
use tokio::sync::{mpsc, oneshot, Mutex};

use crate::ax_diff::{AxDiffCache, RawAxNode};
use crate::hub::{
    now_ms, ApprovalDecision, InteractionHub, PendingApprovalInfo, PendingHandoffInfo,
};
use crate::image_codec::CoordinateCache;
use crate::policy::{extract_host, PolicyAction, PolicyConfig};
use crate::protocol::{
    read_length_prefixed_frame, split_for_native_messaging, write_length_prefixed_frame,
    ChunkReassembler, RpcRequest, RpcResponse, MAX_CLIENT_FRAME_BYTES, MAX_NATIVE_MESSAGE_BYTES,
};

struct BridgeState {
    next_bridge_id: AtomicU64,
    next_ticket_id: AtomicU64,
    pending: Mutex<HashMap<u64, oneshot::Sender<RpcResponse>>>,
    ax_cache: Mutex<AxDiffCache>,
    coord_cache: Mutex<CoordinateCache>,
    policy: Mutex<PolicyConfig>,
    hub: Mutex<InteractionHub>,
    native_tx: mpsc::Sender<Vec<u8>>,
    socket_path: PathBuf,
}

pub async fn run_native_host() -> Result<(), String> {
    let socket_dir = resolve_socket_dir();
    prepare_socket_dir(&socket_dir).map_err(|err| format!("socket dir setup failed: {err}"))?;
    cleanup_stale_sockets(&socket_dir);

    let pid = std::process::id();
    let socket_path = socket_dir.join(format!("host-{pid}.sock"));
    let _ = fs::remove_file(&socket_path);

    let (native_tx, mut native_rx) = mpsc::channel::<Vec<u8>>(256);
    let state = Arc::new(BridgeState {
        next_bridge_id: AtomicU64::new(1),
        next_ticket_id: AtomicU64::new(1),
        pending: Mutex::new(HashMap::new()),
        ax_cache: Mutex::new(AxDiffCache::default()),
        coord_cache: Mutex::new(CoordinateCache::default()),
        policy: Mutex::new(PolicyConfig::load_or_default()),
        hub: Mutex::new(InteractionHub::new()),
        native_tx,
        socket_path: socket_path.clone(),
    });

    let writer_task = tokio::spawn(async move {
        let mut out = stdout();
        let mut seq: u64 = 0;
        while let Some(payload) = native_rx.recv().await {
            seq += 1;
            let frames = split_for_native_messaging(&format!("h-{seq}"), &payload);
            for frame in frames {
                if write_length_prefixed_frame(&mut out, &frame).await.is_err() {
                    return;
                }
            }
        }
    });

    #[cfg(unix)]
    let uds_task = {
        let listener = bind_unix_socket(&socket_path)
            .map_err(|err| format!("failed to bind uds {}: {err}", socket_path.display()))?;
        let state_clone = Arc::clone(&state);
        tokio::spawn(async move {
            loop {
                match listener.accept().await {
                    Ok((stream, _)) => {
                        if !verify_peer_uid(&stream) {
                            continue;
                        }
                        let st = Arc::clone(&state_clone);
                        tokio::spawn(async move {
                            let _ = handle_uds_client(stream, st).await;
                        });
                    }
                    Err(_) => break,
                }
            }
        })
    };

    // Push initial policy to Chrome extension shortly after startup.
    let init_state = Arc::clone(&state);
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let cfg = init_state.policy.lock().await.clone();
        let _ = forward_to_extension(&init_state, "config.update", json!(cfg)).await;
    });

    let mut input = stdin();
    let mut reassembler = ChunkReassembler::default();
    while let Ok(Some(frame)) =
        read_length_prefixed_frame(&mut input, MAX_NATIVE_MESSAGE_BYTES * 2).await
    {
        let Ok(raw_val) = serde_json::from_slice::<Value>(&frame) else {
            continue;
        };
        let Ok(Some(msg)) = reassembler.ingest(raw_val) else {
            continue;
        };
        if let Some(id_num) = msg.get("id").and_then(Value::as_u64) {
            if let Ok(resp) = serde_json::from_value::<RpcResponse>(msg) {
                if let Some(tx) = state.pending.lock().await.remove(&id_num) {
                    let _ = tx.send(resp);
                }
            }
            continue;
        }
        handle_extension_notification(&state, &msg).await;
    }

    #[cfg(unix)]
    uds_task.abort();
    writer_task.abort();
    let _ = fs::remove_file(&socket_path);
    Ok(())
}

async fn handle_extension_notification(state: &Arc<BridgeState>, msg: &Value) {
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    match method {
        "tab.closed" => {
            if let Some(tab_id) = params.get("tabId").and_then(Value::as_i64) {
                state.ax_cache.lock().await.invalidate_tab(tab_id);
                state.coord_cache.lock().await.invalidate(tab_id);
            }
            state.hub.lock().await.broadcast("tabs_changed", params);
        }
        "user.interrupt" => {
            state.hub.lock().await.broadcast("user_interrupt", params);
        }
        "policy.upsertFromPopup" => {
            let pattern = params.get("pattern").and_then(Value::as_str).unwrap_or("");
            let action: Option<PolicyAction> = params
                .get("action")
                .cloned()
                .and_then(|v| serde_json::from_value(v).ok());
            if !pattern.is_empty() {
                if let Some(act) = action {
                    let updated = {
                        let mut guard = state.policy.lock().await;
                        guard.upsert_rule(pattern, act);
                        let _ = guard.save();
                        guard.clone()
                    };
                    state
                        .hub
                        .lock()
                        .await
                        .broadcast("policy_updated", json!(updated));
                }
            }
        }
        _ => {}
    }
}

#[cfg(unix)]
async fn handle_uds_client(
    stream: tokio::net::UnixStream,
    state: Arc<BridgeState>,
) -> io::Result<()> {
    let (mut reader, writer) = stream.into_split();
    let writer = Arc::new(Mutex::new(writer));
    let mut sub_task: Option<tokio::task::JoinHandle<()>> = None;
    let mut is_ui_sub = false;

    while let Some(frame) = read_length_prefixed_frame(&mut reader, MAX_CLIENT_FRAME_BYTES).await? {
        let req: RpcRequest = match serde_json::from_slice(&frame) {
            Ok(req) => req,
            Err(err) => {
                let resp = RpcResponse::err(Value::Null, -32700, format!("parse error: {err}"));
                send_uds_value(&writer, &json!(resp)).await?;
                continue;
            }
        };

        if req.method == "host.subscribe" {
            let role = req
                .params
                .get("role")
                .and_then(Value::as_str)
                .unwrap_or("agent");
            let mut rx = {
                let mut hub = state.hub.lock().await;
                if role == "ui" && !is_ui_sub {
                    hub.add_ui_subscriber();
                    is_ui_sub = true;
                }
                hub.events_tx.subscribe()
            };
            let w_sub = Arc::clone(&writer);
            if let Some(prev) = sub_task.take() {
                prev.abort();
            }
            sub_task = Some(tokio::spawn(async move {
                while let Ok(ev) = rx.recv().await {
                    if send_uds_value(&w_sub, &ev).await.is_err() {
                        break;
                    }
                }
            }));
            let resp = RpcResponse::ok(req.id, json!({ "subscribed": true, "role": role }));
            send_uds_value(&writer, &json!(resp)).await?;
            continue;
        }

        let st = Arc::clone(&state);
        let w = Arc::clone(&writer);
        tokio::spawn(async move {
            let resp = dispatch_request(req, st).await;
            let _ = send_uds_value(&w, &json!(resp)).await;
        });
    }

    if let Some(handle) = sub_task {
        handle.abort();
    }
    if is_ui_sub {
        state.hub.lock().await.remove_ui_subscriber();
    }
    Ok(())
}

#[cfg(unix)]
async fn send_uds_value(
    writer: &Arc<Mutex<tokio::net::unix::OwnedWriteHalf>>,
    value: &Value,
) -> io::Result<()> {
    let payload = serde_json::to_vec(value).unwrap_or_default();
    let mut guard = writer.lock().await;
    write_length_prefixed_frame(&mut *guard, &payload).await?;
    guard.flush().await
}

async fn dispatch_request(mut req: RpcRequest, state: Arc<BridgeState>) -> RpcResponse {
    if req.method == "host.ping" {
        let hub = state.hub.lock().await;
        return RpcResponse::ok(
            req.id,
            json!({
                "ok": true,
                "engine": "rust",
                "version": env!("CARGO_PKG_VERSION"),
                "pid": std::process::id(),
                "socketPath": state.socket_path.to_string_lossy(),
                "pendingApprovals": hub.list_approvals(),
                "pendingHandoffs": hub.list_handoffs()
            }),
        );
    }

    if req.method == "host.timeline" {
        let hub = state.hub.lock().await;
        return RpcResponse::ok(
            req.id,
            json!({
                "timeline": hub.list_timeline(),
                "pendingApprovals": hub.list_approvals(),
                "pendingHandoffs": hub.list_handoffs()
            }),
        );
    }

    if req.method == "host.reloadPolicy" {
        let fresh = PolicyConfig::load_or_default();
        *state.policy.lock().await = fresh.clone();
        let _ = forward_to_extension(&state, "config.update", json!(fresh)).await;
        state
            .hub
            .lock()
            .await
            .broadcast("policy_updated", json!(fresh));
        return RpcResponse::ok(req.id, json!({ "reloaded": true }));
    }

    if req.method == "host.setDomainPolicy" {
        let pattern = req
            .params
            .get("pattern")
            .and_then(Value::as_str)
            .unwrap_or("");
        let action: Option<PolicyAction> = req
            .params
            .get("action")
            .cloned()
            .and_then(|v| serde_json::from_value(v).ok());
        let Some(act) = action else {
            return RpcResponse::err(req.id, -32602, "invalid policy action");
        };
        let updated = {
            let mut guard = state.policy.lock().await;
            guard.upsert_rule(pattern, act);
            if let Err(err) = guard.save() {
                return RpcResponse::err(req.id, -32000, err);
            }
            guard.clone()
        };
        let _ = forward_to_extension(&state, "config.update", json!(updated)).await;
        state
            .hub
            .lock()
            .await
            .broadcast("policy_updated", json!(updated));
        return RpcResponse::ok(req.id, json!({ "policy": updated }));
    }

    if req.method == "host.resolveApproval" {
        let approval_id = req
            .params
            .get("approvalId")
            .and_then(Value::as_str)
            .unwrap_or("");
        let decision: Option<ApprovalDecision> = req
            .params
            .get("decision")
            .cloned()
            .and_then(|v| serde_json::from_value(v).ok());
        let Some(dec) = decision else {
            return RpcResponse::err(req.id, -32602, "invalid approval decision");
        };
        let info = state.hub.lock().await.resolve_approval(approval_id, dec);
        if let Some(ref ticket) = info {
            if dec == ApprovalDecision::TrustDomain && !ticket.domain.is_empty() {
                let updated = {
                    let mut guard = state.policy.lock().await;
                    guard.upsert_rule(&ticket.domain, PolicyAction::Allow);
                    let _ = guard.save();
                    guard.clone()
                };
                let _ = forward_to_extension(&state, "config.update", json!(updated)).await;
                state
                    .hub
                    .lock()
                    .await
                    .broadcast("policy_updated", json!(updated));
            }
        }
        return RpcResponse::ok(req.id, json!({ "resolved": info.is_some() }));
    }

    if req.method == "host.handoffWait" {
        let tab_id = req.params.get("tabId").and_then(Value::as_i64).unwrap_or(0);
        let reason = req
            .params
            .get("reason")
            .and_then(Value::as_str)
            .unwrap_or("Manual action required")
            .to_string();
        let timeout_ms = req
            .params
            .get("timeoutMs")
            .and_then(Value::as_u64)
            .unwrap_or(300_000)
            .min(600_000);
        let seq = state.next_ticket_id.fetch_add(1, Ordering::Relaxed);
        let handoff_id = format!("ho-{seq}");
        let rx = state.hub.lock().await.create_handoff(PendingHandoffInfo {
            handoff_id: handoff_id.clone(),
            tab_id,
            reason,
            created_at: now_ms(),
        });
        match tokio::time::timeout(Duration::from_millis(timeout_ms), rx).await {
            Ok(Ok(true)) => {
                return RpcResponse::ok(req.id, json!({ "resumed": true, "handoffId": handoff_id }))
            }
            _ => {
                state.hub.lock().await.resolve_handoff(&handoff_id, false);
                return RpcResponse::err(req.id, 4080, "Handoff cancelled or timed out");
            }
        }
    }

    if req.method == "host.resolveHandoff" {
        let handoff_id = req
            .params
            .get("handoffId")
            .and_then(Value::as_str)
            .unwrap_or("");
        let resumed = req
            .params
            .get("resumed")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let ok = state.hub.lock().await.resolve_handoff(handoff_id, resumed);
        return RpcResponse::ok(req.id, json!({ "resolved": ok }));
    }

    let started = Instant::now();
    let method = req.method.clone();
    let tab_id = req.params.get("tabId").and_then(Value::as_i64);
    let mut policy_urls = Vec::new();
    if is_tab_content_method(&method) {
        let Some(id) = tab_id.filter(|id| *id > 0) else {
            return RpcResponse::err(req.id, -32602, "tabId is required");
        };
        let Ok(tabs) = forward_to_extension(&state, "tabs.list", json!({})).await else {
            return RpcResponse::err(req.id, 4030, "Could not verify the tab URL");
        };
        let Some(url) = tabs
            .result
            .as_ref()
            .and_then(|result| result.get("tabs"))
            .and_then(Value::as_array)
            .and_then(|tabs| {
                tabs.iter()
                    .find(|tab| tab.get("id").and_then(Value::as_i64) == Some(id))
            })
            .and_then(|tab| tab.get("url"))
            .and_then(Value::as_str)
        else {
            return RpcResponse::err(req.id, 4030, "Could not verify the tab URL");
        };
        req.params["checkedUrl"] = json!(url);
        policy_urls.push(url.to_string());
    }
    if matches!(method.as_str(), "tabs.open" | "tab.navigate") {
        let url = req
            .params
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or("about:blank");
        if !(method == "tab.navigate" && matches!(url, "back" | "forward" | "reload"))
            && !policy_urls.iter().any(|existing| existing == url)
        {
            policy_urls.push(url.to_string());
        }
    }
    let policy_url = policy_urls.first().cloned();

    for url in &policy_urls {
        if url != "about:blank" {
            if !(url.starts_with("https://") || url.starts_with("http://")) {
                return RpcResponse::err(req.id, 4030, "Chrome Bridge only controls web URLs");
            }
            let mutating = is_mutating_method(&method);
            let decision = state.policy.lock().await.evaluate(url, mutating);
            if decision == PolicyAction::Deny {
                let err_msg = format!("Blocked by local domain policy: {url}");
                record_if_tracked(
                    &state,
                    &method,
                    tab_id,
                    None,
                    started,
                    false,
                    &err_msg,
                    policy_url.clone(),
                )
                .await;
                return RpcResponse::err(req.id, 4030, err_msg);
            }
            if decision == PolicyAction::ConfirmWrite {
                let has_ui = state.hub.lock().await.has_ui_subscriber();
                if !has_ui {
                    let err_msg = format!("Confirmation required for mutating action on {url}");
                    return RpcResponse::err(req.id, 4031, err_msg);
                }
                let seq = state.next_ticket_id.fetch_add(1, Ordering::Relaxed);
                let approval_id = format!("ap-{seq}");
                let domain = extract_host(url).unwrap_or_default();
                let summary = summarize_action(&method, &req.params);
                let rx = state.hub.lock().await.create_approval(PendingApprovalInfo {
                    approval_id: approval_id.clone(),
                    tab_id,
                    method: method.clone(),
                    domain,
                    url: url.clone(),
                    summary,
                    created_at: now_ms(),
                });
                match tokio::time::timeout(Duration::from_secs(120), rx).await {
                    Ok(Ok(ApprovalDecision::AllowOnce | ApprovalDecision::TrustDomain)) => {}
                    _ => {
                        state
                            .hub
                            .lock()
                            .await
                            .resolve_approval(&approval_id, ApprovalDecision::Deny);
                        let err_msg = format!("User declined action on {url}");
                        record_if_tracked(
                            &state,
                            &method,
                            tab_id,
                            None,
                            started,
                            false,
                            &err_msg,
                            policy_url.clone(),
                        )
                        .await;
                        return RpcResponse::err(req.id, 4032, err_msg);
                    }
                }
            }
        }
    }

    if method == "cua.input" {
        if let Some(tid) = tab_id {
            if let (Some(x), Some(y)) = (
                req.params.get("x").and_then(Value::as_f64),
                req.params.get("y").and_then(Value::as_f64),
            ) {
                let (vx, vy) = state.coord_cache.lock().await.map_to_viewport(tid, x, y);
                if let Some(obj) = req.params.as_object_mut() {
                    obj.insert("x".to_string(), json!(vx));
                    obj.insert("y".to_string(), json!(vy));
                }
            }
        }
    }

    let disable_diffing = req
        .params
        .get("disableDiffing")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let max_edge = req
        .params
        .get("maxEdge")
        .and_then(Value::as_u64)
        .map(|v| v as u32);
    let max_tokens = req
        .params
        .get("maxTokens")
        .and_then(Value::as_u64)
        .map(|v| v as u32);
    let summary = summarize_action(&method, &req.params);

    if method == "tabs.stopAll" {
        state
            .hub
            .lock()
            .await
            .broadcast("user_interrupt", json!({ "source": "stop_all" }));
    }

    let ext_resp = match forward_to_extension(&state, &method, req.params).await {
        Ok(resp) => resp,
        Err(msg) => {
            record_if_tracked(
                &state, &method, tab_id, None, started, false, &msg, policy_url,
            )
            .await;
            return RpcResponse::err(req.id, -32000, msg);
        }
    };

    if let Some(ref err) = ext_resp.error {
        record_if_tracked(
            &state,
            &method,
            tab_id,
            None,
            started,
            false,
            &err.message,
            policy_url,
        )
        .await;
        return RpcResponse {
            id: req.id,
            ..ext_resp
        };
    }

    let Some(result) = ext_resp.result else {
        return RpcResponse::ok(req.id, Value::Null);
    };

    if method == "ax.snapshot" {
        if let Some(tid) = tab_id.or_else(|| result.get("tabId").and_then(Value::as_i64)) {
            let title = result.get("title").and_then(Value::as_str).unwrap_or("");
            let url = result.get("url").and_then(Value::as_str).unwrap_or("");
            let lane = result.get("lane").and_then(Value::as_str).map(String::from);
            let nodes: Vec<RawAxNode> = result
                .get("nodes")
                .cloned()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default();
            let processed =
                state
                    .ax_cache
                    .lock()
                    .await
                    .process(tid, title, url, &nodes, disable_diffing);
            let detail = if processed.is_diff {
                format!("AX diff ({} changed)", processed.changed_count)
            } else {
                format!("AX full ({} nodes)", processed.node_count)
            };
            record_if_tracked(
                &state,
                &method,
                Some(tid),
                lane.clone(),
                started,
                true,
                &detail,
                Some(url.to_string()),
            )
            .await;
            return RpcResponse::ok(
                req.id,
                json!({
                    "tabId": tid,
                    "title": title,
                    "url": url,
                    "lane": lane.unwrap_or_else(|| "light".to_string()),
                    "text": processed.text,
                    "isDiff": processed.is_diff,
                    "nodeCount": processed.node_count,
                    "changedCount": processed.changed_count,
                    "removedCount": processed.removed_count
                }),
            );
        }
    }

    if method == "page.screenshot" {
        if let Some(raw_b64) = result.get("data").and_then(Value::as_str) {
            let vw = result
                .get("viewportWidth")
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            let vh = result
                .get("viewportHeight")
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            let tid = tab_id
                .or_else(|| result.get("tabId").and_then(Value::as_i64))
                .unwrap_or(0);
            match state
                .coord_cache
                .lock()
                .await
                .process_for_tab(tid, raw_b64, vw, vh, max_edge, max_tokens)
            {
                Ok(shot) => {
                    let detail = if shot.deduplicated {
                        format!("Screenshot {}x{} (cached)", shot.width, shot.height)
                    } else {
                        format!(
                            "Screenshot {}x{} q{}",
                            shot.width, shot.height, shot.quality
                        )
                    };
                    record_if_tracked(
                        &state,
                        &method,
                        Some(tid),
                        Some("cdp".to_string()),
                        started,
                        true,
                        &detail,
                        policy_url,
                    )
                    .await;
                    return RpcResponse::ok(req.id, json!(shot));
                }
                Err(err) => return RpcResponse::err(req.id, -32002, err),
            }
        }
    }

    let lane = result.get("lane").and_then(Value::as_str).map(String::from);
    record_if_tracked(
        &state, &method, tab_id, lane, started, true, &summary, policy_url,
    )
    .await;
    if matches!(
        method.as_str(),
        "tabs.open" | "tabs.claim" | "tabs.close" | "tabs.detach" | "tabs.stopAll"
    ) {
        state
            .hub
            .lock()
            .await
            .broadcast("tabs_changed", json!({ "method": method }));
    }
    RpcResponse::ok(req.id, result)
}

async fn record_if_tracked(
    state: &Arc<BridgeState>,
    method: &str,
    tab_id: Option<i64>,
    lane: Option<String>,
    started: Instant,
    ok: bool,
    summary: &str,
    url: Option<String>,
) {
    if matches!(method, "bridge.status" | "tabs.list" | "config.update") {
        return;
    }
    state.hub.lock().await.record_timeline(
        method.to_string(),
        tab_id,
        lane,
        started.elapsed().as_millis() as u64,
        ok,
        summary.to_string(),
        url,
    );
}

fn summarize_action(method: &str, params: &Value) -> String {
    match method {
        "ax.act" => {
            let act = params
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or("act");
            let r = params.get("refId").and_then(Value::as_str).unwrap_or("");
            format!("{act} @{r}")
        }
        "cua.input" => {
            let kind = params
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("input");
            if let (Some(x), Some(y)) = (params.get("x"), params.get("y")) {
                format!("{kind} ({x}, {y})")
            } else if let Some(k) = params.get("key").and_then(Value::as_str) {
                format!("key {k}")
            } else {
                kind.to_string()
            }
        }
        "tab.navigate" | "tabs.open" => {
            let u = params.get("url").and_then(Value::as_str).unwrap_or("");
            format!("{method} {u}")
        }
        _ => method.to_string(),
    }
}

async fn forward_to_extension(
    state: &Arc<BridgeState>,
    method: &str,
    params: Value,
) -> Result<RpcResponse, String> {
    let bridge_id = state.next_bridge_id.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = oneshot::channel();
    state.pending.lock().await.insert(bridge_id, tx);

    let outbound = json!({
        "jsonrpc": "2.0",
        "id": bridge_id,
        "method": method,
        "params": params
    });
    let bytes = serde_json::to_vec(&outbound).map_err(|err| err.to_string())?;
    if state.native_tx.send(bytes).await.is_err() {
        state.pending.lock().await.remove(&bridge_id);
        return Err("native messaging pipe closed".to_string());
    }

    match tokio::time::timeout(Duration::from_secs(60), rx).await {
        Ok(Ok(resp)) => Ok(resp),
        Ok(Err(_)) => Err("extension disconnected before responding".to_string()),
        Err(_) => {
            state.pending.lock().await.remove(&bridge_id);
            Err(format!("extension timed out on {method}"))
        }
    }
}

fn is_tab_content_method(method: &str) -> bool {
    method.starts_with("ax.")
        || (method.starts_with("page.") && method != "page.downloads")
        || matches!(method, "cua.input" | "tab.navigate" | "tabs.close")
}

fn is_mutating_method(method: &str) -> bool {
    matches!(
        method,
        "ax.act"
            | "cua.input"
            | "page.eval"
            | "page.upload"
            | "tab.navigate"
            | "tabs.open"
            | "tabs.close"
    )
}

fn resolve_socket_dir() -> PathBuf {
    let user = env::var("USER")
        .or_else(|_| env::var("USERNAME"))
        .unwrap_or_else(|_| "user".to_string());
    #[cfg(unix)]
    {
        PathBuf::from("/tmp").join(format!("orca-chrome-bridge-{user}"))
    }
    #[cfg(not(unix))]
    {
        env::temp_dir().join(format!("orca-chrome-bridge-{user}"))
    }
}

fn prepare_socket_dir(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

fn cleanup_stale_sockets(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if let Some(pid_str) = name_str
            .strip_prefix("host-")
            .and_then(|s| s.strip_suffix(".sock"))
        {
            if let Ok(pid) = pid_str.parse::<i32>() {
                if !pid_is_alive(pid) {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }
}

#[cfg(unix)]
fn pid_is_alive(pid: i32) -> bool {
    if pid <= 0 {
        return false;
    }
    // SAFETY: kill with signal 0 only probes process liveness without delivering a signal.
    unsafe { libc::kill(pid, 0) == 0 }
}

#[cfg(not(unix))]
fn pid_is_alive(_pid: i32) -> bool {
    true
}

#[cfg(unix)]
fn bind_unix_socket(path: &Path) -> io::Result<tokio::net::UnixListener> {
    use std::os::unix::fs::PermissionsExt;
    let listener = tokio::net::UnixListener::bind(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

#[cfg(unix)]
fn verify_peer_uid(stream: &tokio::net::UnixStream) -> bool {
    let Ok(cred) = stream.peer_cred() else {
        return false;
    };
    // SAFETY: geteuid is a pure syscall returning the effective UID of this process.
    let self_uid = unsafe { libc::geteuid() };
    cred.uid() == self_uid
}
