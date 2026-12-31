use delta_wire::board_api::{
    WireCommentRequest, WireCommentThread, WireCommentThreadsResponse,
    WireStartCommentThreadRequest,
};
use delta_wire::endpoint::{
    Endpoint, GetCommentThread, ListCommentThreads, ReplyToCommentThread, StartCommentThread,
};

use super::{percent_encode, to_json, with_path, BoardServer};
use crate::BoardCliError;

/// `template` with its `{thread_id}` segment filled in by `thread`,
/// percent-encoded.
fn thread_endpoint(template: &str, thread: &str) -> String {
    template.replace("{thread_id}", &percent_encode(thread, b"-._~"))
}

impl BoardServer {
    /// `GET /board/board/threads?path=`, with `&all=true` when `all`.
    pub fn threads(
        &self,
        path: &str,
        all: bool,
    ) -> Result<WireCommentThreadsResponse, BoardCliError> {
        let mut target = with_path(ListCommentThreads::PATH, path);
        if all {
            target.push_str("&all=true");
        }
        self.call("GET", &target, None)
    }

    /// `POST /board/board/threads?path=`.
    pub fn start_thread(
        &self,
        path: &str,
        request: &WireStartCommentThreadRequest,
    ) -> Result<WireCommentThread, BoardCliError> {
        self.call(
            "POST",
            &with_path(StartCommentThread::PATH, path),
            Some(to_json(request)),
        )
    }

    /// `GET /board/board/threads/{thread_id}?path=`, with `&all=true` when
    /// `all`.
    pub fn thread(
        &self,
        path: &str,
        thread: &str,
        all: bool,
    ) -> Result<WireCommentThread, BoardCliError> {
        let endpoint = thread_endpoint(GetCommentThread::PATH, thread);
        let mut target = with_path(&endpoint, path);
        if all {
            target.push_str("&all=true");
        }
        self.call("GET", &target, None)
    }

    /// `POST /board/board/threads/{thread_id}/comments?path=`.
    pub fn reply(
        &self,
        path: &str,
        thread: &str,
        request: &WireCommentRequest,
    ) -> Result<WireCommentThread, BoardCliError> {
        let endpoint = thread_endpoint(ReplyToCommentThread::PATH, thread);
        self.call("POST", &with_path(&endpoint, path), Some(to_json(request)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_thread_id_fills_its_segment_encoded() {
        assert_eq!(
            thread_endpoint(ReplyToCommentThread::PATH, "t-1a/b"),
            "/board/board/threads/t-1a%2Fb/comments"
        );
    }
}
