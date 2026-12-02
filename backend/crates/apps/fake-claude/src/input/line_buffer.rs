use super::{PromptPart, Submission};

/// Where one buffered byte came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Origin {
    Typed,
    /// Inside the paste with this sequence number.
    Paste(u64),
}

/// The fake TUI's input box: the pending bytes and where each came from.
#[derive(Default)]
pub(super) struct LineBuffer {
    bytes: Vec<u8>,
    origins: Vec<Origin>,
    /// The sequence number of the latest paste; its bytes are stamped with it.
    current_paste: u64,
    /// A lone Escape landed on the non-empty buffer and nothing has been
    /// input since, so the next one clears it (see [`Self::press_escape`]).
    escape_armed: bool,
}

impl LineBuffer {
    pub(super) fn push_typed(&mut self, byte: u8) {
        self.escape_armed = false;
        self.bytes.push(byte);
        self.origins.push(Origin::Typed);
    }

    /// A paste start marker arrived: the bytes that follow belong to a new
    /// paste, distinct from any earlier one.
    pub(super) fn start_paste(&mut self) {
        self.escape_armed = false;
        self.current_paste += 1;
    }

    pub(super) fn push_pasted(&mut self, byte: u8) {
        self.escape_armed = false;
        self.bytes.push(byte);
        self.origins.push(Origin::Paste(self.current_paste));
    }

    pub(super) fn pop(&mut self) {
        self.escape_armed = false;
        self.bytes.pop();
        self.origins.pop();
    }

    pub(super) fn clear(&mut self) {
        self.escape_armed = false;
        self.bytes.clear();
        self.origins.clear();
    }

    /// A lone Escape (not part of a CSI) outside a paste. Like Claude Code's
    /// "Esc again to clear", the second of two in a row on a non-empty buffer
    /// clears it whole; the first only arms that. Delta's Stop relies on it to
    /// empty the composer. The real TUI also lets the arming lapse after a
    /// moment; the fake has no clock and keeps it until the next input.
    pub(super) fn press_escape(&mut self) {
        if self.escape_armed {
            self.clear();
        } else {
            self.escape_armed = !self.is_empty();
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }

    /// Empty the buffer into a [`Submission`], one part per run of bytes
    /// sharing an origin.
    pub(super) fn take(&mut self) -> Submission {
        let mut parts = Vec::new();
        let mut start = 0;
        while start < self.bytes.len() {
            let origin = self.origins[start];
            let len = self.origins[start..]
                .iter()
                .take_while(|&&o| o == origin)
                .count();
            parts.push(PromptPart {
                text: String::from_utf8_lossy(&self.bytes[start..start + len]).into_owned(),
                pasted: matches!(origin, Origin::Paste(_)),
            });
            start += len;
        }
        self.clear();
        Submission { parts }
    }
}
