//! `POST /api/failure-reports` — failures in the page, written to the log.
//!
//! The page's console cannot be opened in the installed app, so the page sends
//! its unexpected failures here. Each becomes one log line under [`TARGET`], at
//! `error` or `warn`. The Rust location of such a line is always this handler;
//! the `operation` and the `stack` are what say where the failure was.
//!
//! Every text comes from the page, so each is cut to a length and recorded as
//! a `str` field, which the log formatter writes quoted and escaped: a line
//! break or a control character in it cannot start a line of its own.

use axum::http::StatusCode;
use axum::Json;

use delta_wire::rest::{WireFailureLevel, WireFailureReportRequest};

/// The `tracing` target of the lines.
pub(crate) const TARGET: &str = "delta_server::frontend";

/// The most characters of each text a line carries. The page cuts messages,
/// stacks and causes to the same lengths (`failureReportBody.ts`).
const MAX_OPERATION: usize = 100;
const MAX_MESSAGE: usize = 1_000;
const MAX_STACK: usize = 8_000;
const MAX_COMPONENT_STACK: usize = 4_000;
const MAX_CAUSE: usize = 4_000;
const MAX_DETAILS: usize = 1_000;
const MAX_PAGE_BUILD: usize = 100;

/// Ends a text that was cut.
const CUT_MARK: &str = "… (cut)";

/// `POST /api/failure-reports` — log one failure of the page (`204`).
pub(crate) async fn report_failure(Json(report): Json<WireFailureReportRequest>) -> StatusCode {
    // A macro per level: the level of a `tracing` event is part of its
    // callsite, so it cannot be a value.
    macro_rules! log_at {
        ($level:expr) => {
            tracing::event!(
                target: TARGET,
                $level,
                operation = cut(report.operation, MAX_OPERATION),
                error = cut(report.message, MAX_MESSAGE),
                count = report.count,
                page_build = cut(report.page_build, MAX_PAGE_BUILD),
                server_build = crate::version::display_version(),
                details = (!report.details.is_empty())
                    .then(|| cut(serde_json::Value::Object(report.details).to_string(), MAX_DETAILS)),
                stack = report.stack.map(|stack| cut(stack, MAX_STACK)),
                component_stack = report
                    .component_stack
                    .map(|stack| cut(stack, MAX_COMPONENT_STACK)),
                cause = report.cause.map(|cause| cut(cause, MAX_CAUSE)),
                "frontend failure"
            )
        };
    }
    match report.level {
        WireFailureLevel::Error => log_at!(tracing::Level::ERROR),
        WireFailureLevel::Warning => log_at!(tracing::Level::WARN),
    }
    StatusCode::NO_CONTENT
}

/// `text`, or its first `max` characters and [`CUT_MARK`] when it is longer.
fn cut(mut text: String, max: usize) -> String {
    if let Some((end, _)) = text.char_indices().nth(max) {
        text.truncate(end);
        text.push_str(CUT_MARK);
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_text_over_the_limit_is_cut_and_by_characters() {
        assert_eq!(cut("ああ".to_owned(), 2), "ああ");
        assert_eq!(cut("あああ".to_owned(), 2), "ああ… (cut)");
    }
}
