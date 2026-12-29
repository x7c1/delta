//! The file format of a [`delta_model::Board`].
//!
//! A board is a JSON file in the user's repository. [`render()`] writes it in
//! one fixed layout — one group, lane, node or edge per line, in board order —
//! so a git diff of a board shows only the lines added and removed:
//!
//! ```json
//! {
//!   "delta-board": 1,
//!   "id": "b-3f9a1c",
//!   "title": "オンライン書店の注文",
//!   "groups": [
//!     {"id": "g-90ae", "label": "書店"}
//!   ],
//!   "lanes": [
//!     {"id": "l-52b0", "label": "店頭", "group": "g-90ae"}
//!   ],
//!   "nodes": [
//!     {"id": "customer", "label": "顧客", "note": "書店で買い物をする人"},
//!     {"id": "order", "label": "注文", "lane": "l-52b0"}
//!   ],
//!   "edges": [
//!     {"id": "e-7c21", "from": "customer", "to": "order", "label": "確定する"}
//!   ]
//! }
//! ```
//!
//! A board with no groups is written without `"groups"`, and one with no lanes
//! without `"lanes"`.
//!
//! [`parse()`] reads any JSON layout of the same content, since people and
//! other tools edit these files. `"delta-board"` is the format version; a file
//! of another version, or with keys this version does not know, is refused
//! rather than read, so Delta never drops data it does not understand when it
//! rewrites a file. [`read()`] and [`write()`] move a board between a path and
//! memory; `write` is atomic and refuses to follow a symbolic link.

mod parse;
pub use parse::{parse, FORMAT_VERSION};

mod parse_error;
pub use parse_error::ParseError;

mod read;
pub use read::{read, read_with_text, MAX_FILE_BYTES};

mod read_error;
pub use read_error::ReadError;

mod render;
pub use render::render;

mod write;
pub use write::write;

mod write_error;
pub use write_error::WriteError;
