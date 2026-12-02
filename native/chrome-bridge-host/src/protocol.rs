use std::collections::HashMap;
use std::io;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

pub const MAX_NATIVE_MESSAGE_BYTES: usize = 900 * 1024;
pub const MAX_CLIENT_FRAME_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RpcRequest {
    pub jsonrpc: Option<String>,
    pub id: Value,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RpcResponse {
    pub jsonrpc: String,
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<RpcError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RpcError {
    pub code: i32,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

impl RpcResponse {
    pub fn ok(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: "2.0".to_string(),
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn err(id: Value, code: i32, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: "2.0".to_string(),
            id,
            result: None,
            error: Some(RpcError {
                code,
                message: message.into(),
                data: None,
            }),
        }
    }
}

pub async fn read_length_prefixed_frame<R: AsyncRead + Unpin>(
    reader: &mut R,
    max_bytes: usize,
) -> io::Result<Option<Vec<u8>>> {
    let mut header = [0u8; 4];
    match reader.read_exact(&mut header).await {
        Ok(_) => {}
        Err(err) if err.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(err) => return Err(err),
    }
    let len = u32::from_le_bytes(header) as usize;
    if len == 0 || len > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("frame length {len} exceeds limit {max_bytes}"),
        ));
    }
    let mut buf = vec![0u8; len];
    reader.read_exact(&mut buf).await?;
    Ok(Some(buf))
}

pub async fn write_length_prefixed_frame<W: AsyncWrite + Unpin>(
    writer: &mut W,
    payload: &[u8],
) -> io::Result<()> {
    let len = u32::try_from(payload.len())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "frame exceeds u32"))?;
    writer.write_all(&len.to_le_bytes()).await?;
    writer.write_all(payload).await?;
    writer.flush().await
}

pub fn split_for_native_messaging(chunk_id: &str, payload: &[u8]) -> Vec<Vec<u8>> {
    if payload.len() <= MAX_NATIVE_MESSAGE_BYTES {
        return vec![payload.to_vec()];
    }
    let encoded = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, payload);
    let raw_bytes = encoded.as_bytes();
    let max_slice = MAX_NATIVE_MESSAGE_BYTES.saturating_sub(256);
    let total = raw_bytes.len().div_ceil(max_slice);
    let mut frames = Vec::with_capacity(total);

    for (index, part) in raw_bytes.chunks(max_slice).enumerate() {
        let data = std::str::from_utf8(part).unwrap_or_default();
        let envelope = serde_json::json!({
            "__orca_chunk__": {
                "id": chunk_id,
                "index": index,
                "total": total,
                "data": data
            }
        });
        if let Ok(bytes) = serde_json::to_vec(&envelope) {
            frames.push(bytes);
        }
    }
    frames
}

#[derive(Default)]
pub struct ChunkReassembler {
    in_flight: HashMap<String, (usize, Vec<Option<String>>)>,
}

impl ChunkReassembler {
    pub fn ingest(&mut self, value: Value) -> Result<Option<Value>, String> {
        let Some(chunk) = value.get("__orca_chunk__") else {
            return Ok(Some(value));
        };
        let id = chunk
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing chunk id".to_string())?
            .to_string();
        let index = chunk
            .get("index")
            .and_then(Value::as_u64)
            .ok_or_else(|| "missing chunk index".to_string())? as usize;
        let total = chunk
            .get("total")
            .and_then(Value::as_u64)
            .ok_or_else(|| "missing chunk total".to_string())? as usize;
        let data = chunk
            .get("data")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing chunk data".to_string())?
            .to_string();

        if total == 0 || index >= total || total > 256 {
            return Err(format!("invalid chunk header {index}/{total}"));
        }

        let entry = self
            .in_flight
            .entry(id.clone())
            .or_insert_with(|| (0, vec![None; total]));
        if entry.1.len() != total {
            self.in_flight.remove(&id);
            return Err("mismatched chunk total".to_string());
        }
        if entry.1[index].is_none() {
            entry.0 += 1;
        }
        entry.1[index] = Some(data);

        if entry.0 < total {
            return Ok(None);
        }

        let (_, parts) = self.in_flight.remove(&id).unwrap();
        let joined: String = parts.into_iter().flatten().collect();
        let decoded = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, joined)
            .map_err(|err| format!("chunk base64 decode failed: {err}"))?;
        let parsed: Value = serde_json::from_slice(&decoded)
            .map_err(|err| format!("chunk json parse failed: {err}"))?;
        Ok(Some(parsed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_chunked_payload() {
        let big_text = "x".repeat(MAX_NATIVE_MESSAGE_BYTES + 4096);
        let original = serde_json::json!({ "id": 7, "result": { "text": big_text } });
        let raw = serde_json::to_vec(&original).unwrap();
        let frames = split_for_native_messaging("c1", &raw);
        assert!(frames.len() >= 2);
        let mut reassembler = ChunkReassembler::default();
        let mut out = None;
        for frame in frames {
            let val: Value = serde_json::from_slice(&frame).unwrap();
            out = reassembler.ingest(val).unwrap();
        }
        assert_eq!(out.unwrap(), original);
    }
}
