//! Byte offset -> 0-based line / UTF-16 column for one text.

use ide_core::{Pos, Range};

const CHECKPOINT: usize = 4096;

pub(crate) struct Lines<'a> {
    text: &'a str,
    starts: Vec<usize>,
    /// `(byte, utf16 offset)` at char boundaries roughly every [`CHECKPOINT`] bytes; empty for ASCII.
    checkpoints: Vec<(usize, usize)>,
}

impl<'a> Lines<'a> {
    pub(crate) fn new(text: &'a str) -> Self {
        let mut starts = Vec::with_capacity(text.len() / 40 + 1);
        starts.push(0);
        starts.extend(text.match_indices('\n').map(|(i, _)| i + 1));
        let mut checkpoints = Vec::new();
        if !text.is_ascii() {
            checkpoints.reserve(text.len() / CHECKPOINT + 1);
            checkpoints.push((0, 0));
            let mut units = 0usize;
            let mut at = 0usize;
            while at < text.len() {
                let mut end = (at + CHECKPOINT).min(text.len());
                while !text.is_char_boundary(end) {
                    end += 1;
                }
                units += utf16_len(&text[at..end]);
                checkpoints.push((end, units));
                at = end;
            }
        }
        Self { text, starts, checkpoints }
    }

    fn utf16_at(&self, byte: usize) -> usize {
        if self.checkpoints.is_empty() {
            return byte;
        }
        let k = self.checkpoints.partition_point(|&(b, _)| b <= byte) - 1;
        let (b, u) = self.checkpoints[k];
        u + utf16_len(&self.text[b..byte])
    }

    pub(crate) fn line_of(&self, byte: usize) -> usize {
        self.starts.partition_point(|&s| s <= byte.min(self.text.len())) - 1
    }

    pub(crate) fn pos(&self, byte: usize) -> Pos {
        let mut byte = byte.min(self.text.len());
        while !self.text.is_char_boundary(byte) {
            byte -= 1;
        }
        let line = self.line_of(byte);
        let start = self.starts[line];
        Pos::new(line as u32, (self.utf16_at(byte) - self.utf16_at(start)) as u32)
    }

    pub(crate) fn range(&self, start: usize, end: usize) -> Range {
        Range::new(self.pos(start), self.pos(end))
    }

    /// Text of the line containing `byte`, without the line break.
    pub(crate) fn line_text(&self, byte: usize) -> &'a str {
        let line = self.line_of(byte);
        let start = self.starts[line];
        let end = self.starts.get(line + 1).map_or(self.text.len(), |&s| s - 1);
        self.text[start..end].trim_end_matches('\r')
    }
}

fn utf16_len(s: &str) -> usize {
    if s.is_ascii() {
        return s.len();
    }
    s.as_bytes().iter().map(|&b| usize::from((b & 0xC0) != 0x80) + usize::from(b >= 0xF0)).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_columns_and_lines() {
        let l = Lines::new("ab\nx😀y\r\nz");
        assert_eq!(l.pos(0), Pos::new(0, 0));
        assert_eq!(l.pos(3), Pos::new(1, 0));
        assert_eq!(l.pos(8), Pos::new(1, 3));
        assert_eq!(l.line_text(4), "x😀y");
        assert_eq!(l.pos(100), Pos::new(2, 1));
    }
}
