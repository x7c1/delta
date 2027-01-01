use delta_wire::board_api::{
    WireCommentRequest, WireDiscussion, WireDiscussionsResponse, WireStartDiscussionRequest,
};
use delta_wire::endpoint::{
    Endpoint, GetDiscussion, ListDiscussions, ReplyToDiscussion, StartDiscussion,
};

use super::{percent_encode, to_json, with_path, BoardServer};
use crate::BoardCliError;

/// `template` with its `{discussion_id}` segment filled in by `discussion`,
/// percent-encoded.
fn discussion_endpoint(template: &str, discussion: &str) -> String {
    template.replace("{discussion_id}", &percent_encode(discussion, b"-._~"))
}

impl BoardServer {
    /// `GET /board/board/discussions?path=`, with `&all=true` when `all`.
    pub fn discussions(
        &self,
        path: &str,
        all: bool,
    ) -> Result<WireDiscussionsResponse, BoardCliError> {
        let mut target = with_path(ListDiscussions::PATH, path);
        if all {
            target.push_str("&all=true");
        }
        self.call("GET", &target, None)
    }

    /// `POST /board/board/discussions?path=`.
    pub fn start_discussion(
        &self,
        path: &str,
        request: &WireStartDiscussionRequest,
    ) -> Result<WireDiscussion, BoardCliError> {
        self.call(
            "POST",
            &with_path(StartDiscussion::PATH, path),
            Some(to_json(request)),
        )
    }

    /// `GET /board/board/discussions/{discussion_id}?path=`, with `&all=true`
    /// when `all`.
    pub fn discussion(
        &self,
        path: &str,
        discussion: &str,
        all: bool,
    ) -> Result<WireDiscussion, BoardCliError> {
        let endpoint = discussion_endpoint(GetDiscussion::PATH, discussion);
        let mut target = with_path(&endpoint, path);
        if all {
            target.push_str("&all=true");
        }
        self.call("GET", &target, None)
    }

    /// `POST /board/board/discussions/{discussion_id}/comments?path=`.
    pub fn reply(
        &self,
        path: &str,
        discussion: &str,
        request: &WireCommentRequest,
    ) -> Result<WireDiscussion, BoardCliError> {
        let endpoint = discussion_endpoint(ReplyToDiscussion::PATH, discussion);
        self.call("POST", &with_path(&endpoint, path), Some(to_json(request)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_discussion_id_fills_its_segment_encoded() {
        assert_eq!(
            discussion_endpoint(ReplyToDiscussion::PATH, "t-1a/b"),
            "/board/board/discussions/t-1a%2Fb/comments"
        );
    }
}
