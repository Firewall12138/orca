use std::collections::HashMap;
use std::io::Cursor;

use base64::Engine;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::GenericImageView;
use serde::Serialize;

const DEFAULT_MAX_EDGE: u32 = 1280;
const DEFAULT_MAX_TOKENS: u32 = 1400;
const DEFAULT_PX_PER_TOKEN: f64 = 750.0;
const MAX_BASE64_CHARS: usize = 520_000;

#[derive(Debug, Clone, Copy)]
pub struct ViewportMapping {
    pub viewport_width: f64,
    pub viewport_height: f64,
    pub screenshot_width: u32,
    pub screenshot_height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessedScreenshot {
    pub mime_type: String,
    pub base64: String,
    pub width: u32,
    pub height: u32,
    pub viewport_width: f64,
    pub viewport_height: f64,
    pub quality: u8,
    pub deduplicated: bool,
}

struct CachedShot {
    hash: u64,
    max_edge: u32,
    max_tokens: u32,
    output: ProcessedScreenshot,
}

#[derive(Default)]
pub struct CoordinateCache {
    per_tab: HashMap<i64, ViewportMapping>,
    last_shot: HashMap<i64, CachedShot>,
}

impl CoordinateCache {
    pub fn record(&mut self, tab_id: i64, mapping: ViewportMapping) {
        self.per_tab.insert(tab_id, mapping);
    }

    pub fn invalidate(&mut self, tab_id: i64) {
        self.per_tab.remove(&tab_id);
        self.last_shot.remove(&tab_id);
    }

    pub fn map_to_viewport(&self, tab_id: i64, x: f64, y: f64) -> (f64, f64) {
        let Some(m) = self.per_tab.get(&tab_id) else {
            return (x, y);
        };
        if m.screenshot_width == 0 || m.screenshot_height == 0 {
            return (x, y);
        }
        let vx = (x * m.viewport_width / f64::from(m.screenshot_width)).round();
        let vy = (y * m.viewport_height / f64::from(m.screenshot_height)).round();
        (vx, vy)
    }

    pub fn process_for_tab(
        &mut self,
        tab_id: i64,
        raw_base64: &str,
        viewport_width: f64,
        viewport_height: f64,
        max_edge: Option<u32>,
        max_tokens: Option<u32>,
    ) -> Result<ProcessedScreenshot, String> {
        let eff_edge = max_edge.unwrap_or(DEFAULT_MAX_EDGE);
        let eff_tokens = max_tokens.unwrap_or(DEFAULT_MAX_TOKENS);
        let hash = fnv1a_hash(raw_base64.as_bytes());

        if tab_id > 0 {
            if let Some(cached) = self.last_shot.get(&tab_id) {
                if cached.hash == hash
                    && cached.max_edge == eff_edge
                    && cached.max_tokens == eff_tokens
                {
                    let mut out = cached.output.clone();
                    out.deduplicated = true;
                    return Ok(out);
                }
            }
        }

        let (shot, mapping) = process_screenshot(
            raw_base64,
            viewport_width,
            viewport_height,
            Some(eff_edge),
            Some(eff_tokens),
        )?;
        if tab_id > 0 {
            self.record(tab_id, mapping);
            self.last_shot.insert(
                tab_id,
                CachedShot {
                    hash,
                    max_edge: eff_edge,
                    max_tokens: eff_tokens,
                    output: shot.clone(),
                },
            );
        }
        Ok(shot)
    }
}

fn fnv1a_hash(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

pub fn compute_target_dimensions(
    src_w: u32,
    src_h: u32,
    max_edge: u32,
    max_tokens: u32,
) -> (u32, u32) {
    if src_w == 0 || src_h == 0 {
        return (src_w, src_h);
    }
    let max_pixels = f64::from(max_tokens) * DEFAULT_PX_PER_TOKEN;
    let mut lo = 0.05_f64;
    let mut hi = 1.0_f64;
    for _ in 0..18 {
        let mid = (lo + hi) * 0.5;
        let w = (f64::from(src_w) * mid).round().max(1.0);
        let h = (f64::from(src_h) * mid).round().max(1.0);
        if w.max(h) <= f64::from(max_edge) && (w * h) <= max_pixels {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let w = (f64::from(src_w) * lo).round().max(1.0) as u32;
    let h = (f64::from(src_h) * lo).round().max(1.0) as u32;
    (w, h)
}

pub fn process_screenshot(
    raw_base64: &str,
    viewport_width: f64,
    viewport_height: f64,
    max_edge: Option<u32>,
    max_tokens: Option<u32>,
) -> Result<(ProcessedScreenshot, ViewportMapping), String> {
    let raw_bytes = base64::engine::general_purpose::STANDARD
        .decode(raw_base64)
        .map_err(|err| format!("invalid screenshot base64: {err}"))?;
    let img = image::load_from_memory(&raw_bytes)
        .map_err(|err| format!("failed to decode screenshot image: {err}"))?;
    let (src_w, src_h) = img.dimensions();
    let (target_w, target_h) = compute_target_dimensions(
        src_w,
        src_h,
        max_edge.unwrap_or(DEFAULT_MAX_EDGE),
        max_tokens.unwrap_or(DEFAULT_MAX_TOKENS),
    );
    let resized = if target_w < src_w || target_h < src_h {
        img.resize_exact(target_w, target_h, FilterType::Triangle)
    } else {
        img
    };
    let rgb = resized.to_rgb8();

    let mut quality: u8 = 75;
    let encoded_b64 = loop {
        let mut out = Cursor::new(Vec::new());
        let mut encoder = JpegEncoder::new_with_quality(&mut out, quality);
        encoder
            .encode_image(&rgb)
            .map_err(|err| format!("jpeg encode failed: {err}"))?;
        let candidate = base64::engine::general_purpose::STANDARD.encode(out.into_inner());
        if candidate.len() <= MAX_BASE64_CHARS || quality <= 20 {
            break candidate;
        }
        quality = quality.saturating_sub(15);
    };

    let mapping = ViewportMapping {
        viewport_width: if viewport_width > 0.0 {
            viewport_width
        } else {
            f64::from(target_w)
        },
        viewport_height: if viewport_height > 0.0 {
            viewport_height
        } else {
            f64::from(target_h)
        },
        screenshot_width: target_w,
        screenshot_height: target_h,
    };

    Ok((
        ProcessedScreenshot {
            mime_type: "image/jpeg".to_string(),
            base64: encoded_b64,
            width: target_w,
            height: target_h,
            viewport_width: mapping.viewport_width,
            viewport_height: mapping.viewport_height,
            quality,
            deduplicated: false,
        },
        mapping,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_scaled_screenshot_coordinates_back_to_viewport() {
        let mut cache = CoordinateCache::default();
        cache.record(
            42,
            ViewportMapping {
                viewport_width: 1440.0,
                viewport_height: 900.0,
                screenshot_width: 720,
                screenshot_height: 450,
            },
        );
        assert_eq!(cache.map_to_viewport(42, 360.0, 225.0), (720.0, 450.0));
    }

    #[test]
    fn sizes_large_retina_frame_within_token_budget() {
        let (w, h) = compute_target_dimensions(2880, 1800, 1280, 1400);
        assert!(w <= 1280);
        assert!((w as f64 * h as f64) <= 1400.0 * DEFAULT_PX_PER_TOKEN + 100.0);
    }
}
