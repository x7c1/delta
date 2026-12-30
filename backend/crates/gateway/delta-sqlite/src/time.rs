//! Timestamp helpers.
//!
//! SQLite has no native datetime type, so Delta stores timestamps as ISO-8601
//! text in the form [`delta_model::iso8601_utc`] produces, formatted from the
//! system clock. The one exception is a session's `opened_at`, which keeps
//! milliseconds so that two openings a moment apart still order as text the
//! way they happened.

use delta_time::Instant;

/// Current UTC time as an ISO-8601 `YYYY-MM-DDTHH:MM:SSZ` string.
pub fn now_iso8601() -> String {
    delta_model::iso8601_utc(Instant::now())
}

/// Current UTC time as an ISO-8601 `YYYY-MM-DDTHH:MM:SS.mmmZ` string: the
/// form of a session's `opened_at`.
pub fn now_iso8601_millis() -> String {
    Instant::now().to_rfc3339_millis()
}

/// The current instant in both forms a new session row takes it: its
/// `created_at` ([`now_iso8601`]'s whole seconds) and its `opened_at`
/// ([`now_iso8601_millis`]'s milliseconds), read from one clock reading so the
/// two name the same moment.
pub fn now_created_and_opened() -> (String, String) {
    let now = Instant::now();
    (delta_model::iso8601_utc(now), now.to_rfc3339_millis())
}
