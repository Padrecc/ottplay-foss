//! XMLTV fetch + parse + fuzzy match.
use std::borrow::Cow;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Cursor, Read};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::Arc;

use flate2::read::GzDecoder;
use xz2::read::XzDecoder;
use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest::Client;
use serde::{Deserialize, Serialize};

/// Ceiling for one decompressed XMLTV document. A larger source fails the whole
/// refresh with `EPG_XML_LIMIT` instead of letting the container be killed.
const XML_LIMIT: usize = 512 * 1024 * 1024;
/// Compressed bodies larger than this are rejected before a buffer is sized.
const WIRE_LIMIT: usize = 128 * 1024 * 1024;
/// Bound liblzma decoder allocations from untrusted XZ headers.
const XZ_MEMORY_LIMIT: u64 = 128 * 1024 * 1024;

#[cfg(test)]
#[path = "xmltv_fetch_tests.rs"]
mod fetch_tests;
mod hosted_records;
mod server_records;
mod text;

pub use text::GuideText;

#[derive(Clone, Debug, Default)]
pub struct Channel {
    pub id: String,
    pub name: String,
    pub icon: String,
    /// Retained for native matching; the browser matcher keeps using `name`.
    pub names: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Programme {
    pub start: i64,
    pub stop: i64,
    pub title: GuideText,
    pub desc: GuideText,
    pub icon: GuideText,
}

#[derive(Clone, Debug, Default)]
pub struct XmltvCache {
    pub channels: HashMap<String, Channel>,
    pub programs: HashMap<String, Vec<Programme>>,
    pub fetched_at: u64,
}

pub type Channels = HashMap<String, Channel>;
pub type Programs = HashMap<String, Vec<Programme>>;

/// Fetch + parse one XMLTV source. Supports http(s), .gz, .xz, plain .xml.
pub async fn fetch_single(source: &str) -> anyhow::Result<(Channels, Programs)> {
    fetch_single_impl(source, false, None).await
}

/// Native custom feeds retain aliases and chronological programme order.
pub async fn fetch_single_native(source: &str) -> anyhow::Result<(Channels, Programs)> {
    fetch_single_impl(source, true, None).await
}

pub(crate) async fn fetch_single_tracked(
    source: &str,
    native: bool,
    work: crate::background_work::WorkLease,
) -> anyhow::Result<(Channels, Programs)> {
    fetch_single_impl(source, native, Some(work)).await
}

async fn fetch_single_impl(
    source: &str,
    native: bool,
    work: Option<crate::background_work::WorkLease>,
) -> anyhow::Result<(Channels, Programs)> {
    let content: Vec<u8> = if source.starts_with("http://") || source.starts_with("https://") {
        let client = Client::builder()
            .user_agent("OTT-play-FOSS/1.0")
            .connect_timeout(std::time::Duration::from_secs(30))
            .read_timeout(std::time::Duration::from_secs(60))
            .timeout(std::time::Duration::from_secs(600))
            .build()
            .map_err(|error| fetch_failure(native, "HTTP client failed", error.into()))?;
        fetch_remote(source, &client, native).await?
    } else {
        tokio::fs::read(source)
            .await
            .map_err(|error| fetch_failure(native, "source read failed", error.into()))?
    };

    let source_has_gz_extension = source.ends_with(".gz");
    let source_has_xz_extension = source.ends_with(".xz");
    // XMLTV feeds can contain hundreds of megabytes of XML. Decompression and
    // synchronous record reduction must not occupy an async request worker, and
    // the decompressed document must never be resident as one string: the
    // parser is fed from the inflater a chunk at a time.
    tokio::task::spawn_blocking(move || {
        // Keep this lease counted until a synchronous parser actually exits.
        if let Some(work) = &work {
            work.check().map_err(anyhow::Error::msg)?;
        }
        let compression = Compression::detect(
            &content,
            !native && source_has_gz_extension,
            !native && source_has_xz_extension,
        );
        let result = parse_xmltv_stream_kind(content, compression, native, work.as_ref())
            .map_err(|error| ingest_failure(error, native));
        if let Some(work) = &work {
            work.check().map_err(anyhow::Error::msg)?;
        }
        result
    })
    .await
    .map_err(|error| fetch_failure(native, "XMLTV worker failed", error.into()))?
}

/// Report a streaming ingest failure through the credential-free categories the
/// browser profile uses, while native callers keep their detailed error.
fn ingest_failure(error: anyhow::Error, native: bool) -> anyhow::Error {
    match error.downcast::<IngestFailure>() {
        Ok(failure) => match failure.kind {
            IngestKind::Ceiling => anyhow::anyhow!("EPG_XML_LIMIT"),
            IngestKind::Decode(compression) => {
                let stage = compression.decode_failure();
                fetch_failure(
                    native,
                    stage,
                    failure.source.unwrap_or_else(|| anyhow::anyhow!(stage)),
                )
            }
        },
        Err(error) => fetch_failure(native, "XMLTV parse failed", error),
    }
}

async fn fetch_remote(source: &str, client: &Client, native: bool) -> anyhow::Result<Vec<u8>> {
    let mut response = client
        .get(source)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| fetch_failure(native, "HTTP request failed", error.into()))?;
    anyhow::ensure!(
        response.content_length().is_none_or(|len| len <= WIRE_LIMIT as u64),
        "EPG_WIRE_LIMIT"
    );
    // Chunks are appended straight into the body buffer; converting the whole
    // response to bytes and then copying it again doubled the compressed body.
    let mut body = Vec::with_capacity(
        response
            .content_length()
            .unwrap_or(0)
            .min(WIRE_LIMIT as u64) as usize,
    );
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| fetch_failure(native, "HTTP body failed", error.into()))?
    {
        anyhow::ensure!(body.len() + chunk.len() <= WIRE_LIMIT, "EPG_WIRE_LIMIT");
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

// URLs, response bodies and nested error text can all contain credentials.
// Native callers retain their existing detailed error contract.
fn fetch_failure(native: bool, stage: &'static str, error: anyhow::Error) -> anyhow::Error {
    if native {
        return error;
    }
    if let Some(http) = error.downcast_ref::<reqwest::Error>() {
        if let Some(status) = http.status() {
            return anyhow::anyhow!("HTTP status {}", status.as_u16());
        }
        if http.is_timeout() {
            return anyhow::anyhow!("HTTP timeout");
        }
        if http.is_connect() {
            return anyhow::anyhow!("HTTP connection failed");
        }
    }
    anyhow::anyhow!(stage)
}

/// Event-based XMLTV parser. Cheap; no DOM.
pub fn parse_xmltv(xml: &str) -> anyhow::Result<(Channels, Programs)> {
    parse_xmltv_impl(xml, false)
}

pub fn parse_xmltv_native(xml: &str) -> anyhow::Result<(Channels, Programs)> {
    parse_xmltv_impl(xml, true)
}

/// Public-feed server profile for the hosted web client. Preserves alias order,
/// first metadata/first nonempty fields, strict browser timestamps and duplicates.
pub fn parse_xmltv_hosted(xml: &str) -> anyhow::Result<(Channels, Programs, Vec<Vec<String>>)> {
    anyhow::ensure!(xml.len() <= 512 * 1024 * 1024, "EPG_XML_LIMIT");
    let mut records = Records::Hosted(hosted_records::HostedRecords::default());
    let (channels, mut programs) = parse_xmltv_with_records(xml, false, &mut records, None)?;
    for rows in programs.values_mut() {
        rows.sort_by_key(|row| (row.start, row.stop));
    }
    let Records::Hosted(records) = records else { unreachable!() };
    Ok((channels, programs, records.aliases))
}

fn parse_xmltv_impl(xml: &str, native: bool) -> anyhow::Result<(Channels, Programs)> {
    parse_xmltv_guarded(xml, native, None)
}

fn parse_xmltv_guarded(
    xml: &str,
    native: bool,
    work: Option<&crate::background_work::WorkLease>,
) -> anyhow::Result<(Channels, Programs)> {
    let mut records = new_records(native)?;
    parse_xmltv_with_records(xml, native, &mut records, work)
}

fn new_records(native: bool) -> anyhow::Result<Records> {
    if native {
        Ok(Records::Shared(RecordTokens::new(true)?))
    } else {
        Ok(Records::Server(server_records::ServerRecords::default()))
    }
}

/// Compressed XMLTV container detected by extension or content magic.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Compression {
    Plain,
    Gzip,
    Xz,
}

/// XZ stream header magic (FD 37 7A 58 5A 00).
const XZ_MAGIC: &[u8; 6] = b"\xfd7zXZ\0";

impl Compression {
    fn detect(content: &[u8], gzip_extension: bool, xz_extension: bool) -> Self {
        if content.starts_with(&[0x1f, 0x8b]) {
            Self::Gzip
        } else if content.starts_with(XZ_MAGIC) {
            Self::Xz
        } else if xz_extension {
            Self::Xz
        } else if gzip_extension {
            Self::Gzip
        } else {
            Self::Plain
        }
    }

    fn decode_failure(self) -> &'static str {
        match self {
            Self::Xz => "xz decode failed",
            _ => "gzip decode failed",
        }
    }
}

/// Which streaming boundary stopped the ingest. Both are reported to the
/// transport as clean categories rather than as a partially consumed document.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum IngestKind {
    /// The decompressed document grew past [`XML_LIMIT`].
    Ceiling,
    /// The compressed stream itself could not be decoded.
    Decode(Compression),
}

#[derive(Debug)]
struct IngestFailure {
    kind: IngestKind,
    source: Option<anyhow::Error>,
}

impl std::fmt::Display for IngestFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.kind {
            IngestKind::Ceiling => formatter.write_str("EPG_XML_LIMIT"),
            IngestKind::Decode(compression) => formatter.write_str(compression.decode_failure()),
        }
    }
}

impl std::error::Error for IngestFailure {}

const CEILING_REACHED: u8 = 1;
const DECODE_FAILED: u8 = 2;

/// Shared between the reader stack and the event loop so a truncated read can
/// be told apart from malformed XML once quick-xml has wrapped it.
struct SourceState {
    reason: AtomicU8,
    compression: Compression,
}

impl Default for SourceState {
    fn default() -> Self {
        Self {
            reason: AtomicU8::new(0),
            compression: Compression::Plain,
        }
    }
}

impl SourceState {
    fn reason(&self) -> u8 {
        self.reason.load(Ordering::Relaxed)
    }

    fn compression(&self) -> Compression {
        self.compression
    }
}

/// Inflate one source and parse it as it arrives: the compressed body is the
/// only whole-document buffer this path ever holds.
#[cfg(test)]
fn parse_xmltv_stream(
    content: Vec<u8>,
    gzip: bool,
    native: bool,
    work: Option<&crate::background_work::WorkLease>,
) -> anyhow::Result<(Channels, Programs)> {
    parse_xmltv_stream_kind(
        content,
        if gzip {
            Compression::Gzip
        } else {
            Compression::Plain
        },
        native,
        work,
    )
}

fn parse_xmltv_stream_kind(
    content: Vec<u8>,
    compression: Compression,
    native: bool,
    work: Option<&crate::background_work::WorkLease>,
) -> anyhow::Result<(Channels, Programs)> {
    parse_xmltv_stream_kind_with_limit(content, compression, native, work, XML_LIMIT)
}

#[cfg(test)]
fn parse_xmltv_stream_with_limit(
    content: Vec<u8>,
    gzip: bool,
    native: bool,
    work: Option<&crate::background_work::WorkLease>,
    limit: usize,
) -> anyhow::Result<(Channels, Programs)> {
    parse_xmltv_stream_kind_with_limit(
        content,
        if gzip {
            Compression::Gzip
        } else {
            Compression::Plain
        },
        native,
        work,
        limit,
    )
}

fn parse_xmltv_stream_kind_with_limit(
    content: Vec<u8>,
    compression: Compression,
    native: bool,
    work: Option<&crate::background_work::WorkLease>,
    limit: usize,
) -> anyhow::Result<(Channels, Programs)> {
    let state = Arc::new(SourceState {
        reason: AtomicU8::new(0),
        compression,
    });
    let source: Box<dyn Read> = match compression {
        Compression::Gzip => Box::new(GzDecoder::new(std::io::Cursor::new(content))),
        Compression::Xz => Box::new(XzDecoder::new_stream(
            Cursor::new(content),
            xz2::stream::Stream::new_auto_decoder(
                XZ_MEMORY_LIMIT,
                xz2::stream::CONCATENATED,
            )?,
        )),
        Compression::Plain => Box::new(std::io::Cursor::new(content)),
    };
    let limited = CeilingReader {
        inner: source,
        limit,
        produced: 0,
        state: state.clone(),
    };
    let reader = BufReader::with_capacity(64 * 1024, LossyUtf8Reader::new(limited));
    let mut records = new_records(native)?;
    parse_xmltv_events(reader, native, &mut records, work, &state)
}

/// Decompressed-byte ceiling. One byte of headroom keeps a document of exactly
/// the limit acceptable while a larger one fails instead of feeding the parser.
struct CeilingReader<R> {
    inner: R,
    limit: usize,
    produced: usize,
    state: Arc<SourceState>,
}

impl<R: Read> Read for CeilingReader<R> {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if out.is_empty() {
            return Ok(0);
        }
        let room = out.len().min(self.limit + 1 - self.produced);
        let read = match self.inner.read(&mut out[..room]) {
            Ok(read) => read,
            Err(error) => {
                self.state.reason.store(DECODE_FAILED, Ordering::Relaxed);
                return Err(error);
            }
        };
        self.produced += read;
        if self.produced > self.limit {
            self.state.reason.store(CEILING_REACHED, Ordering::Relaxed);
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "EPG_XML_LIMIT",
            ));
        }
        Ok(read)
    }
}

/// Replace invalid UTF-8 instead of rejecting the document, as the previous
/// whole-body `String::from_utf8_lossy` did. An incomplete sequence at a read
/// boundary is carried into the next read rather than split into two
/// replacement characters.
struct LossyUtf8Reader<R> {
    inner: R,
    scratch: Vec<u8>,
    carry: Vec<u8>,
    pending: Vec<u8>,
    offset: usize,
}

impl<R: Read> LossyUtf8Reader<R> {
    const SCRATCH: usize = 64 * 1024;

    fn new(inner: R) -> Self {
        Self {
            inner,
            scratch: vec![0; Self::SCRATCH],
            carry: Vec::new(),
            pending: Vec::new(),
            offset: 0,
        }
    }
}

impl<R: Read> Read for LossyUtf8Reader<R> {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        loop {
            if self.offset < self.pending.len() {
                let take = (self.pending.len() - self.offset).min(out.len());
                out[..take].copy_from_slice(&self.pending[self.offset..self.offset + take]);
                self.offset += take;
                if self.offset == self.pending.len() {
                    self.pending.clear();
                    self.offset = 0;
                }
                return Ok(take);
            }
            let read = self.inner.read(&mut self.scratch)?;
            if read == 0 {
                if self.carry.is_empty() {
                    return Ok(0);
                }
                self.pending = String::from_utf8_lossy(&std::mem::take(&mut self.carry))
                    .into_owned()
                    .into_bytes();
                self.offset = 0;
                continue;
            }
            let mut data = std::mem::take(&mut self.carry);
            data.extend_from_slice(&self.scratch[..read]);
            let (converted, consumed) = lossy_prefix(&data);
            self.carry = data[consumed..].to_vec();
            self.pending = converted.into_bytes();
            self.offset = 0;
        }
    }
}

/// Decode the longest fully valid UTF-8 prefix, replacing each invalid sequence
/// with one replacement character, and report how many bytes that consumed. A
/// trailing incomplete sequence is left for the next read.
fn lossy_prefix(data: &[u8]) -> (String, usize) {
    let mut converted = String::with_capacity(data.len());
    let mut rest = data;
    loop {
        match std::str::from_utf8(rest) {
            Ok(valid) => {
                converted.push_str(valid);
                return (converted, data.len());
            }
            Err(error) => {
                let valid = error.valid_up_to();
                converted.push_str(std::str::from_utf8(&rest[..valid]).expect("validated prefix"));
                match error.error_len() {
                    Some(length) => {
                        converted.push('\u{fffd}');
                        rest = &rest[valid + length..];
                    }
                    None => return (converted, data.len() - rest.len() + valid),
                }
            }
        }
    }
}

fn parse_xmltv_with_records(
    xml: &str,
    native: bool,
    records: &mut Records,
    work: Option<&crate::background_work::WorkLease>,
) -> anyhow::Result<(Channels, Programs)> {
    parse_xmltv_events(xml.as_bytes(), native, records, work, &SourceState::default())
}

fn parse_xmltv_events<R: BufRead>(
    source: R,
    native: bool,
    records: &mut Records,
    work: Option<&crate::background_work::WorkLease>,
    state: &SourceState,
) -> anyhow::Result<(Channels, Programs)> {
    let mut reader = Reader::from_reader(source);
    // quick-xml 0.41 emits references separately. Preserve whitespace between
    // text/reference/CDATA events and trim once when the complete field closes.
    reader.config_mut().trim_text(false);

    let mut channels: Channels = HashMap::new();
    let mut programs: Programs = HashMap::new();

    let mut buf = Vec::new();
    let mut depth = 0usize;
    let mut root_seen = false;
    let mut root_closed = false;
    let hosted = matches!(records, Records::Hosted(_));
    let mut work_events = 0u32;
    loop {
        work_events = work_events.wrapping_add(1);
        if work_events.is_multiple_of(128) {
            if let Some(work) = work {
                work.check().map_err(anyhow::Error::msg)?;
            }
        }
        let event = reader.read_event_into(&mut buf);
        let validation = (|| -> anyhow::Result<()> {
            if native || hosted {
                // quick_xml can return EOF after complete channels inside an unclosed root.
                // Such a partial download must never replace the native cache.
                match &event {
                    Ok(Event::Start(element)) => {
                        if depth == 0 {
                            anyhow::ensure!(
                                !root_seen && element.name().as_ref() == b"tv",
                                "Invalid XMLTV root"
                            );
                            root_seen = true;
                        }
                        depth += 1;
                        anyhow::ensure!(!hosted || depth <= 16, "EPG_XML_DEPTH");
                    }
                    Ok(Event::Empty(element)) if depth == 0 => {
                        anyhow::ensure!(
                            !root_seen && element.name().as_ref() == b"tv",
                            "Invalid XMLTV root"
                        );
                        root_seen = true;
                        root_closed = true;
                    }
                    Ok(Event::Empty(_)) if hosted => {
                        anyhow::ensure!(depth < 16, "EPG_XML_DEPTH");
                    }
                    Ok(Event::End(element)) => {
                        anyhow::ensure!(depth > 0, "Unexpected XMLTV closing element");
                        depth -= 1;
                        if depth == 0 {
                            anyhow::ensure!(
                                element.name().as_ref() == b"tv",
                                "Invalid XMLTV closing root"
                            );
                            root_closed = true;
                        }
                    }
                    Ok(Event::Text(text)) if depth == 0 => {
                        anyhow::ensure!(
                            text.decode()?.trim().is_empty(),
                            "Text outside XMLTV root"
                        );
                    }
                    Ok(Event::GeneralRef(_)) if depth == 0 => {
                        anyhow::bail!("Entity outside XMLTV root")
                    }
                    Ok(Event::CData(_)) if depth == 0 => anyhow::bail!("CDATA outside XMLTV root"),
                    Ok(Event::Eof) => anyhow::ensure!(
                        root_seen && root_closed && depth == 0,
                        "Incomplete XMLTV document"
                    ),
                    _ => {}
                }
            }
            Ok(())
        })();
        if let Err(error) = validation {
            records.flush(&mut channels, &mut programs)?;
            return Err(error);
        }
        match event {
            Ok(Event::DocType(value)) if hosted => {
                let value = value.decode()?;
                anyhow::ensure!(hosted_records::inert_doctype(&value), "EPG_XML_DTD");
            }
            Ok(Event::Empty(element)) if hosted => {
                records.start(&element, &mut channels, &mut programs)?;
                records.end(element.name().as_ref(), &mut channels, &mut programs)?;
            }
            Ok(Event::Start(element)) | Ok(Event::Empty(element)) => {
                // Empty elements have always supplied only a start event here.
                records.start(&element, &mut channels, &mut programs)?;
            }
            Ok(Event::Text(text)) => {
                records.text(
                    text.decode().map_err(Into::into),
                    &mut channels,
                    &mut programs,
                )?;
            }
            Ok(Event::CData(text)) => {
                records.text(
                    text.decode().map_err(Into::into),
                    &mut channels,
                    &mut programs,
                )?;
            }
            Ok(Event::GeneralRef(reference)) => {
                let decoded = (|| -> anyhow::Result<Cow<'_, str>> {
                    if let Some(character) = reference.resolve_char_ref()? {
                        return Ok(Cow::Owned(character.to_string()));
                    }
                    let name = reference.decode()?;
                    match quick_xml::escape::resolve_predefined_entity(&name) {
                        Some(value) => Ok(value.into()),
                        None => anyhow::bail!("Unsupported XML entity: &{name};"),
                    }
                })();
                records.text(decoded, &mut channels, &mut programs)?;
            }
            Ok(Event::End(element)) => {
                records.end(element.name().as_ref(), &mut channels, &mut programs)?
            }
            Ok(Event::Eof) => break,
            Err(error) => {
                // A prior batched decode error keeps its original precedence.
                records.flush(&mut channels, &mut programs)?;
                // The reader stack owns the reason a truncated read happened, so
                // a ceiling stop and a broken gzip stream are not reported as
                // malformed XML.
                match state.reason() {
                    CEILING_REACHED => {
                        return Err(anyhow::Error::new(IngestFailure {
                            kind: IngestKind::Ceiling,
                            source: None,
                        }))
                    }
                    DECODE_FAILED => {
                        let source = match error {
                            quick_xml::Error::Io(error) => anyhow::Error::new(error),
                            error => anyhow::anyhow!("{error}"),
                        };
                        return Err(anyhow::Error::new(IngestFailure {
                            kind: IngestKind::Decode(state.compression()),
                            source: Some(source),
                        }));
                    }
                    _ => anyhow::bail!("XML parse error at {}: {error}", reader.buffer_position()),
                }
            }
            _ => {}
        }
        buf.clear();
    }

    records.flush(&mut channels, &mut programs)?;
    if native {
        let Records::Shared(records) = records else {
            unreachable!("native custom feeds use the shared reducer");
        };
        for entries in programs.values_mut() {
            let order = records
                .core
                .order(entries.iter().map(|entry| entry.start as f64).collect())?;
            anyhow::ensure!(order.len() == entries.len(), "Invalid shared XMLTV order");
            let mut original: Vec<_> = std::mem::take(entries).into_iter().map(Some).collect();
            for index in order {
                entries.push(
                    original
                        .get_mut(index)
                        .and_then(Option::take)
                        .ok_or_else(|| anyhow::anyhow!("Invalid shared XMLTV order"))?,
                );
            }
        }
    }
    Ok((channels, programs))
}

// Both profiles share tokenization, attribute normalization and error handling.
// Only the server's per-event record/calendar work avoids the QuickJS bridge.
enum Records {
    Server(server_records::ServerRecords),
    Hosted(hosted_records::HostedRecords),
    Shared(RecordTokens),
}

impl Records {
    fn start(
        &mut self,
        element: &quick_xml::events::BytesStart<'_>,
        channels: &mut Channels,
        programs: &mut Programs,
    ) -> anyhow::Result<()> {
        match self {
            Self::Hosted(records) => records.start(element),
            Self::Server(records) => {
                records.start(element);
                Ok(())
            }
            Self::Shared(records) => {
                let mut row = vec![
                    "start".into(),
                    String::from_utf8_lossy(element.name().as_ref()).into_owned(),
                ];
                for key in ["id", "channel", "start", "stop", "src"] {
                    if let Some(value) = attr(element, key) {
                        row.push(key.into());
                        row.push(value);
                    }
                }
                records.push(row, channels, programs)
            }
        }
    }

    fn text(
        &mut self,
        value: anyhow::Result<Cow<'_, str>>,
        channels: &mut Channels,
        programs: &mut Programs,
    ) -> anyhow::Result<()> {
        match self {
            Self::Hosted(records) => records.text(value),
            Self::Server(records) => records.text(value),
            Self::Shared(records) => records.text(value.map(Cow::into_owned), channels, programs),
        }
    }

    fn end(
        &mut self,
        name: &[u8],
        channels: &mut Channels,
        programs: &mut Programs,
    ) -> anyhow::Result<()> {
        match self {
            Self::Hosted(records) => records.end(channels, programs),
            Self::Server(records) => {
                records.end(name, channels, programs);
                Ok(())
            }
            Self::Shared(records) => records.push(
                vec!["end".into(), String::from_utf8_lossy(name).into_owned()],
                channels,
                programs,
            ),
        }
    }

    fn flush(&mut self, channels: &mut Channels, programs: &mut Programs) -> anyhow::Result<()> {
        match self {
            Self::Server(_) | Self::Hosted(_) => Ok(()),
            Self::Shared(records) => records.flush(channels, programs),
        }
    }
}

/// The bounded transport queue contains XML tokens and original decoder errors.
/// Only the shared reducer decides whether a text token belongs to a field.
struct RecordTokens {
    core: crate::shared_guide::GuideRecords,
    rows: Vec<Vec<String>>,
    bytes: usize,
    errors: Vec<Option<anyhow::Error>>,
    interner: text::Interner,
}

impl RecordTokens {
    const MAX_ROWS: usize = 256;
    const MAX_BYTES: usize = 64 * 1024;

    fn new(native: bool) -> anyhow::Result<Self> {
        Ok(Self {
            core: crate::shared_guide::GuideRecords::new(native)?,
            rows: Vec::new(),
            bytes: 0,
            errors: Vec::new(),
            interner: text::Interner::default(),
        })
    }

    fn push(
        &mut self,
        row: Vec<String>,
        channels: &mut Channels,
        programs: &mut Programs,
    ) -> anyhow::Result<()> {
        self.bytes += row.iter().map(String::len).sum::<usize>();
        self.rows.push(row);
        if self.rows.len() >= Self::MAX_ROWS || self.bytes >= Self::MAX_BYTES {
            self.flush(channels, programs)?;
        }
        Ok(())
    }

    fn text(
        &mut self,
        value: anyhow::Result<String>,
        channels: &mut Channels,
        programs: &mut Programs,
    ) -> anyhow::Result<()> {
        let row = match value {
            Ok(value) => vec!["text".into(), value],
            Err(error) => {
                let index = self.errors.len();
                self.errors.push(Some(error));
                vec!["text-error".into(), index.to_string()]
            }
        };
        self.push(row, channels, programs)
    }

    fn flush(&mut self, channels: &mut Channels, programs: &mut Programs) -> anyhow::Result<()> {
        if self.rows.is_empty() {
            return Ok(());
        }
        let actions = self.core.accept(std::mem::take(&mut self.rows))?;
        for action in actions {
            match action.first().map(String::as_str) {
                Some("replace-channel") if action.len() >= 4 => {
                    let mut fields = action.into_iter().skip(1);
                    let id = fields.next().expect("checked length");
                    channels.insert(
                        id.clone(),
                        Channel {
                            id,
                            name: fields.next().expect("checked length"),
                            icon: fields.next().expect("checked length"),
                            names: fields.collect(),
                        },
                    );
                }
                Some("programme") if action.len() == 7 => {
                    let mut fields = action.into_iter().skip(1);
                    let channel = fields.next().expect("checked length");
                    let start = fields.next().expect("checked length").parse::<f64>()? as i64;
                    let stop = fields.next().expect("checked length").parse::<f64>()? as i64;
                    let title = fields.next().expect("checked length");
                    let desc = fields.next().expect("checked length");
                    let icon = fields.next().expect("checked length");
                    programs.entry(channel).or_default().push(Programme {
                        start,
                        stop,
                        title: self.interner.intern(&title),
                        desc: self.interner.intern(&desc),
                        icon: self.interner.intern(&icon),
                    });
                }
                Some("error") if action.len() == 2 => {
                    let index: usize = action[1].parse()?;
                    return Err(self
                        .errors
                        .get_mut(index)
                        .and_then(Option::take)
                        .ok_or_else(|| anyhow::anyhow!("Invalid shared XMLTV decoder error"))?);
                }
                _ => anyhow::bail!("Invalid shared XMLTV action"),
            }
        }
        self.bytes = 0;
        self.errors.clear();
        Ok(())
    }
}

fn attr_value<'a>(e: &'a quick_xml::events::BytesStart<'_>, key: &str) -> Option<Cow<'a, str>> {
    for a in e.attributes().flatten() {
        if a.key.as_ref() == key.as_bytes() {
            return a
                .decoded_and_normalized_value(quick_xml::XmlVersion::Implicit1_0, e.decoder())
                .ok();
        }
    }
    None
}

fn attr(e: &quick_xml::events::BytesStart<'_>, key: &str) -> Option<String> {
    attr_value(e, key).map(Cow::into_owned)
}

/// Parse XMLTV timestamps through the pinned shared core (seconds).
pub fn parse_xmltv_time(ts: &str) -> anyhow::Result<i64> {
    crate::shared_guide::text::<f64>("nativeGuideTime", ts).map(|value| value as i64)
}

pub use crate::shared_guide::GuideIndex as MatchIndex;
pub use crate::shared_guide::GuideMatchBudget as MatchBudget;

pub fn normalize_name(name: &str) -> anyhow::Result<String> {
    crate::shared_guide::text("nativeGuideName", name)
}

pub fn build_match_index(channels: &Channels) -> anyhow::Result<MatchIndex> {
    MatchIndex::new(
        channels
            .iter()
            .map(|(id, c)| vec![id.clone(), c.name.clone()])
            .collect(),
    )
}

/// The HTTP companion can match any retained alias without discarding regional
/// shift markers before the shared core's unique exact-name decision.
pub fn build_http_match_index(channels: &Channels) -> anyhow::Result<MatchIndex> {
    let rows = channels.iter().map(|(id, channel)| vec![id.clone(), channel.name.clone()]).collect();
    let aliases = channels.iter().flat_map(|(id, channel)| {
        let names = if channel.names.is_empty() { std::slice::from_ref(&channel.name) } else { &channel.names };
        names.iter().map(move |name| vec![id.clone(), name.clone()])
    }).collect();
    MatchIndex::with_aliases(rows, aliases)
}

pub fn match_in_index(name: &str, index: &MatchIndex) -> anyhow::Result<Option<(String, f32)>> {
    index.match_name(name)
}

pub fn match_channel(name: &str, channels: &Channels) -> anyhow::Result<Option<(String, f32)>> {
    match_in_index(name, &build_match_index(channels)?)
}

pub fn strip_time_shift(name: &str) -> anyhow::Result<String> {
    crate::shared_guide::text("nativeGuideStripShift", name)
}

pub fn extract_time_shift(name: &str) -> anyhow::Result<i64> {
    crate::shared_guide::text::<i32>("nativeGuideShift", name).map(i64::from)
}

#[cfg(test)]
fn parse_xmltv_shared_reference(xml: &str) -> anyhow::Result<(Channels, Programs)> {
    parse_xmltv_with_records(xml, false, &mut Records::Shared(RecordTokens::new(false)?), None)
}

#[cfg(test)]
#[path = "xmltv_differential_tests.rs"]
mod differential_tests;

#[cfg(test)]
#[path = "http_alias_tests.rs"]
mod http_alias_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_minimal_xmltv() {
        let xml = r#"<?xml version="1.0"?>
<tv>
  <channel id="c1">
    <display-name>Channel One</display-name>
  </channel>
  <programme start="20260101000000 +0000" stop="20260101010000 +0000" channel="c1">
    <title>News</title>
    <desc>Headlines</desc>
  </programme>
</tv>"#;
        let (ch, pr) = parse_xmltv(xml).unwrap();
        assert_eq!(ch.len(), 1);
        assert_eq!(ch.get("c1").unwrap().name, "Channel One");
        let progs = pr.get("c1").expect("c1 should have progs");
        assert_eq!(progs.len(), 1);
        assert_eq!(progs[0].title, "News");
        assert_eq!(progs[0].desc, "Headlines");
    }

    #[test]
    fn xmltv_preserves_fragmented_entities_cdata_and_attribute_values() {
        let xml = r#"<tv>
<channel id="c1"><display-name>Channel &amp; &#x41;&#66;</display-name>
<icon src="https://example.test/icon?a=1&amp;b=2"/></channel>
<programme start="20260101000000 +0000" stop="20260101010000 +0000" channel="c1">
<title>  News &amp; Sport &#x1f3c6;  </title>
<desc>Before <![CDATA[<raw>&]]> after &quot;quotes&quot; &apos;ok&apos;</desc>
</programme></tv>"#;
        let (channels, programmes) = parse_xmltv(xml).unwrap();
        assert_eq!(channels["c1"].name, "Channel & AB");
        assert_eq!(channels["c1"].icon, "https://example.test/icon?a=1&b=2");
        assert_eq!(programmes["c1"][0].title, "News & Sport 🏆");
        assert_eq!(
            programmes["c1"][0].desc,
            "Before <raw>& after \"quotes\" 'ok'"
        );
    }

    #[test]
    fn xmltv_rejects_unresolved_entities_without_external_resolution() {
        assert!(parse_xmltv(
            "<tv><channel id='c1'><display-name>&external;</display-name></channel></tv>"
        )
        .is_err());
    }

    #[test]
    fn malformed_multibyte_timestamps_do_not_panic() {
        assert_eq!(parse_xmltv_time("2026010100000💥").unwrap(), 0);
        assert_eq!(parse_xmltv_time("20260101000000 +0💥").unwrap(), 0);
    }

    #[test]
    fn time_parse_utc() {
        let t = parse_xmltv_time("20260101120000 +0000").unwrap();
        assert!(t > 0);
    }

    #[test]
    fn time_parse_positive_offset() {
        let utc = parse_xmltv_time("20260101120000 +0000").unwrap();
        let plus3 = parse_xmltv_time("20260101120000 +0300").unwrap();
        assert_eq!(utc - plus3, 3 * 3600, "+0300 local noon is 09:00 UTC");
        let minus530 = parse_xmltv_time("20260101120000 -0530").unwrap();
        assert_eq!(minus530 - utc, 5 * 3600 + 30 * 60);
    }

    #[test]
    fn normalize_strip_hd() {
        assert_eq!(normalize_name("HD First").unwrap(), "first");
        assert_eq!(normalize_name("First HD").unwrap(), "first");
        assert_eq!(normalize_name("First +4h").unwrap(), "first");
        assert_eq!(normalize_name("First (Алания)").unwrap(), "first");
    }

    #[test]
    fn match_exact() {
        let mut ch = Channels::new();
        ch.insert(
            "c1".into(),
            Channel {
                id: "c1".into(),
                name: "Первый канал".into(),
                names: vec!["Первый канал".into()],
                icon: String::new(),
            },
        );
        let m = match_channel("Первый канал", &ch).unwrap();
        assert!(m.is_some());
        assert_eq!(m.unwrap().0, "c1");
    }
}
