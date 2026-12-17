//! A raw HTTP/1.1 response, read whole.

/// The status and body of an HTTP/1.1 response read up to the end of the
/// connection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct HttpResponse {
    pub status: u16,
    pub body: Vec<u8>,
}

impl HttpResponse {
    /// Read `raw`, a whole response. A chunked body is joined; any other is
    /// taken as it is up to its `Content-Length`, or to the end. `Err` says
    /// what is wrong with it.
    pub fn parse(raw: &[u8]) -> Result<HttpResponse, String> {
        let split = raw
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .ok_or("it has no end of headers")?;
        let head = std::str::from_utf8(&raw[..split]).map_err(|_| "its headers are not UTF-8")?;
        let rest = &raw[split + 4..];
        let mut lines = head.split("\r\n");
        let status_line = lines.next().unwrap_or_default();
        let status = status_line
            .split_whitespace()
            .nth(1)
            .and_then(|status| status.parse::<u16>().ok())
            .ok_or_else(|| format!("its status line is {status_line:?}"))?;
        let mut chunked = false;
        let mut length = None;
        for line in lines {
            let Some((name, value)) = line.split_once(':') else {
                continue;
            };
            let value = value.trim();
            if name.eq_ignore_ascii_case("transfer-encoding") {
                chunked = value.eq_ignore_ascii_case("chunked");
            } else if name.eq_ignore_ascii_case("content-length") {
                length = Some(
                    value
                        .parse::<usize>()
                        .map_err(|_| format!("its Content-Length is {value:?}"))?,
                );
            }
        }
        let body = if chunked {
            dechunk(rest)?
        } else {
            match length {
                Some(length) => rest
                    .get(..length)
                    .ok_or("it ended before its Content-Length")?
                    .to_vec(),
                None => rest.to_vec(),
            }
        };
        Ok(HttpResponse { status, body })
    }
}

/// The body carried by the chunks in `raw`.
fn dechunk(mut raw: &[u8]) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    loop {
        let line_end = raw
            .windows(2)
            .position(|window| window == b"\r\n")
            .ok_or("a chunk has no size line")?;
        let size_line =
            std::str::from_utf8(&raw[..line_end]).map_err(|_| "a chunk size is not UTF-8")?;
        let size_text = size_line.split(';').next().unwrap_or_default().trim();
        let size = usize::from_str_radix(size_text, 16)
            .map_err(|_| format!("a chunk size is {size_text:?}"))?;
        raw = &raw[line_end + 2..];
        if size == 0 {
            return Ok(body);
        }
        let chunk = raw.get(..size).ok_or("a chunk ended early")?;
        body.extend_from_slice(chunk);
        raw = raw
            .get(size..)
            .and_then(|rest| rest.strip_prefix(b"\r\n"))
            .ok_or("a chunk does not end in CRLF")?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_body_of_a_given_length() {
        let response = HttpResponse::parse(
            b"HTTP/1.1 201 Created\r\ncontent-type: application/json\r\n\
              content-length: 2\r\n\r\n{}",
        )
        .unwrap();
        assert_eq!(response.status, 201);
        assert_eq!(response.body, b"{}");
    }

    #[test]
    fn reads_an_empty_body() {
        let response =
            HttpResponse::parse(b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\n\r\n").unwrap();
        assert_eq!(response.status, 401);
        assert!(response.body.is_empty());
    }

    #[test]
    fn joins_a_chunked_body() {
        let response = HttpResponse::parse(
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n\
              3\r\n{\"a\r\n5;x=y\r\n\": 1}\r\n0\r\n\r\n",
        )
        .unwrap();
        assert_eq!(response.body, b"{\"a\": 1}");
    }

    #[test]
    fn refuses_what_is_not_a_response() {
        assert!(HttpResponse::parse(b"garbage").is_err());
        assert!(HttpResponse::parse(b"HTTP/1.1 OK\r\n\r\n").is_err());
        assert!(HttpResponse::parse(b"HTTP/1.1 200 OK\r\ncontent-length: 9\r\n\r\n{}").is_err());
        assert!(HttpResponse::parse(
            b"HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\nzz\r\n"
        )
        .is_err());
    }
}
