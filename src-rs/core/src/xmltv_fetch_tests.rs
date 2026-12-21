use super::*;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

async fn http_fixture(
    status: u16,
    header_delay: Duration,
    chunks: Vec<(Duration, Vec<u8>)>,
) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let task = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut request = Vec::new();
        while !request.ends_with(b"\r\n\r\n") {
            request.push(stream.read_u8().await.unwrap());
        }
        tokio::time::sleep(header_delay).await;
        let length: usize = chunks.iter().map(|(_, bytes)| bytes.len()).sum();
        let header = format!(
            "HTTP/1.1 {status} Test\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
        );
        if stream.write_all(header.as_bytes()).await.is_err() {
            return;
        }
        for (delay, bytes) in chunks {
            tokio::time::sleep(delay).await;
            if stream.write_all(&bytes).await.is_err() {
                return;
            }
        }
    });
    (
        format!("http://user:password@{address}/private-key?token=secret#fragment"),
        task,
    )
}

fn client(read_ms: u64, total_ms: u64) -> Client {
    Client::builder()
        .no_proxy()
        .read_timeout(Duration::from_millis(read_ms))
        .timeout(Duration::from_millis(total_ms))
        .build()
        .unwrap()
}

#[tokio::test]
async fn progressing_body_can_outlast_idle_deadline_but_stall_and_total_are_bounded() {
    let chunks = vec![(Duration::from_millis(40), vec![b'x']); 8];
    for native in [false, true] {
        let (url, task) = http_fixture(200, Duration::ZERO, chunks.clone()).await;
        assert_eq!(
            fetch_remote(&url, &client(200, 2000), native)
                .await
                .unwrap(),
            b"xxxxxxxx"
        );
        task.await.unwrap();
    }

    // Each read makes progress within the idle deadline, but the total expires.
    let (url, task) = http_fixture(200, Duration::ZERO, chunks).await;
    let error = fetch_remote(&url, &client(200, 100), false)
        .await
        .unwrap_err();
    assert_eq!(format!("{error:#}"), "HTTP timeout");
    task.abort();

    for before_headers in [true, false] {
        let delay = Duration::from_millis(500);
        let (url, task) = http_fixture(
            200,
            if before_headers {
                delay
            } else {
                Duration::ZERO
            },
            vec![(
                if before_headers {
                    Duration::ZERO
                } else {
                    delay
                },
                vec![b'x'],
            )],
        )
        .await;
        let error = fetch_remote(&url, &client(80, 2000), false)
            .await
            .unwrap_err();
        assert_eq!(format!("{error:#}"), "HTTP timeout");
        task.abort();
    }
}

#[tokio::test]
async fn status_gzip_and_xml_errors_never_expose_source_or_payload() {
    for (status, body, expected) in [
        (503, b"<tv/>".to_vec(), "HTTP status 503"),
        (404, b"secret response".to_vec(), "HTTP status 404"),
        (200, vec![0x1f, 0x8b, 0], "gzip decode failed"),
        (
            200,
            b"<tv><channel id='secret'></broken>".to_vec(),
            "XMLTV parse failed",
        ),
    ] {
        let (url, task) = http_fixture(status, Duration::ZERO, vec![(Duration::ZERO, body)]).await;
        let error = fetch_single(&url).await.unwrap_err();
        assert_eq!(format!("{error:#}"), expected);
        task.await.unwrap();
    }
    let (url, task) = http_fixture(503, Duration::ZERO, vec![]).await;
    let error = fetch_single_native(&url).await.unwrap_err();
    assert_eq!(
        error
            .downcast_ref::<reqwest::Error>()
            .unwrap()
            .status()
            .unwrap(),
        503
    );
    task.await.unwrap();
}

#[test]
fn failed_refresh_preserves_sqlite_and_partial_success_keeps_existing_merge_rules() {
    // A child process owns DATABASE_URL: no test or user's environment is mutated.
    const CHILD: &str = "OTTPLAY_EPG_RECOVERY_TEST_CHILD";
    if std::env::var_os(CHILD).is_none() {
        let directory =
            std::env::temp_dir().join(format!("ottplay-recovery-{}", std::process::id()));
        std::fs::create_dir(&directory).unwrap();
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "xmltv::fetch_tests::failed_refresh_preserves_sqlite_and_partial_success_keeps_existing_merge_rules", "--nocapture"])
            .env(CHILD, &directory)
            .env("DATABASE_URL", format!("sqlite://{}?mode=rwc", directory.join("guide.db").display()))
            .output().unwrap();
        std::fs::remove_dir_all(directory).unwrap();
        assert!(
            output.status.success(),
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        return;
    }
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let directory = std::path::PathBuf::from(std::env::var_os(CHILD).unwrap());
        let pool = crate::db::pool().await.unwrap().unwrap();
        sqlx::query("INSERT INTO xmltv_channels(id,name) VALUES ('old','Last good')").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO xmltv_programmes(channel_id,start_ts,stop_ts,title) VALUES ('old',0,1,'Last programme')").execute(&pool).await.unwrap();
        let absent = directory.join("missing-private-token.xml").to_string_lossy().into_owned();
        let error = crate::fetch_xmltv(&[absent.clone(), absent.clone()]).await.unwrap_err();
        assert_eq!(format!("{error:#}"), "source 2: source read failed");
        for table in ["xmltv_channels", "xmltv_programmes"] {
            let count: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}")).fetch_one(&pool).await.unwrap();
            assert_eq!(count, 1, "a completely failed fetch cannot clear {table}");
        }
        let first = directory.join("first.xml");
        let second = directory.join("second.xml");
        std::fs::write(&first, "<tv><channel id='a'><display-name>First</display-name></channel><programme channel='a' start='20260928000000 +0000' stop='20260928010000 +0000'><title>One</title></programme></tv>").unwrap();
        std::fs::write(&second, "<tv><channel id='a'><display-name>Second</display-name></channel><programme channel='a' start='20260928010000 +0000' stop='20260928020000 +0000'><title>Two</title></programme></tv>").unwrap();
        let cache = crate::fetch_xmltv(&[absent.clone(), first.to_string_lossy().into_owned(), second.to_string_lossy().into_owned(), absent]).await.unwrap();
        assert_eq!(cache.channels["a"].name, "First");
        assert_eq!(cache.programs["a"].iter().map(|p| p.title.as_str()).collect::<Vec<_>>(), ["One", "Two"]);
        let persisted: Vec<String> = sqlx::query_scalar("SELECT title FROM xmltv_programmes ORDER BY start_ts").fetch_all(&pool).await.unwrap();
        assert_eq!(persisted, ["One", "Two"]);
        // Empty-but-successful feeds and zero configured feeds keep their prior contract.
        std::fs::write(&first, "<tv/>").unwrap();
        assert!(crate::fetch_xmltv(&[first.to_string_lossy().into_owned()]).await.unwrap().channels.is_empty());
        assert!(crate::fetch_xmltv(&[]).await.unwrap().channels.is_empty());
        pool.close().await;
    });
}

#[test]
fn shared_retry_intervals_accept_full_host_counter_range() {
    for (failures, seconds) in [
        (0, 7200),
        (1, 60),
        (2, 120),
        (3, 240),
        (4, 480),
        (5, 900),
        (u32::MAX, 900),
    ] {
        assert_eq!(crate::epg_refresh_interval(failures).unwrap(), seconds);
    }
}

const STREAM_FIXTURE: &str = "<?xml version=\"1.0\" encoding=\"utf-8\" ?>
<tv><channel id=\"c1\"><display-name>Канал &amp; Co</display-name><icon src=\"https://example.test/i.png\"/></channel>
<programme channel=\"c1\" start=\"20260101000000 +0000\" stop=\"20260101010000 +0000\"><title>Новости &amp; спорт</title><desc>Перед <![CDATA[<raw>&]]> после &quot;цитат&quot;</desc></programme>
</tv>";

pub(super) fn gzip(bytes: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(bytes).unwrap();
    encoder.finish().unwrap()
}

pub(super) fn xz(bytes: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut encoder = xz2::write::XzEncoder::new(Vec::new(), 6);
    encoder.write_all(bytes).unwrap();
    encoder.finish().unwrap()
}

#[test]
fn streamed_xz_ingest_matches_the_document_parser() {
    let expected = parse_xmltv(STREAM_FIXTURE).unwrap();
    let (channels, programs) =
        parse_xmltv_stream_kind(xz(STREAM_FIXTURE.as_bytes()), Compression::Xz, false, None)
            .unwrap();
    assert_eq!(channels.len(), expected.0.len());
    assert_eq!(channels["c1"].name, expected.0["c1"].name);
    assert_eq!(channels["c1"].icon, expected.0["c1"].icon);
    let rows = &programs["c1"];
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].start, expected.1["c1"][0].start);
    assert_eq!(rows[0].stop, expected.1["c1"][0].stop);
    assert_eq!(rows[0].title, "Новости & спорт");
    assert_eq!(rows[0].desc, "Перед <raw>& после \"цитат\"");
}

#[test]
fn streamed_xz_ingest_honors_the_decompressed_ceiling() {
    let mut document = String::from("<tv>");
    document.push_str(
        &"<channel id=\"c1\"><display-name>Channel</display-name></channel>".repeat(140),
    );
    document.push_str("</tv>");
    let content = xz(document.as_bytes());
    let error = parse_xmltv_stream_kind_with_limit(content, Compression::Xz, false, None, 4096)
        .unwrap_err();
    assert_eq!(format!("{error:#}"), "EPG_XML_LIMIT");
    assert_eq!(format!("{}", ingest_failure(error, false)), "EPG_XML_LIMIT");
}

#[test]
fn streamed_xz_reports_truncated_or_corrupt_bodies_as_decode_failures() {
    let mut truncated = xz(
        b"<tv><channel id='a'><display-name>Channel</display-name></channel></tv>",
    );
    truncated.truncate(truncated.len() - 8);
    let error = parse_xmltv_stream_kind(truncated, Compression::Xz, false, None).unwrap_err();
    assert_eq!(format!("{}", ingest_failure(error, false)), "xz decode failed");
}

fn xz_crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for &byte in bytes {
        crc ^= byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 {
                (crc >> 1) ^ 0xedb8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

fn xz_with_dictionary_property(property: u8) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"\xfd7zXZ\0");
    let flags = [0u8, 1];
    out.extend_from_slice(&flags);
    out.extend_from_slice(&xz_crc32(&flags).to_le_bytes());
    let fields = [0u8, 0x21, 1, property, 0, 0, 0];
    out.push(((fields.len() + 4) / 4 - 1) as u8);
    out.extend_from_slice(&fields);
    out.extend_from_slice(&xz_crc32(&fields).to_le_bytes());
    out
}

#[test]
fn streamed_xz_accepts_concatenated_streams_and_rejects_oversized_dictionaries() {
    let document = "<tv><channel id='a'><display-name>A</display-name></channel></tv>";
    let (head, tail) = document.split_at(document.len() / 2);
    let mut concatenated = xz(head.as_bytes());
    concatenated.extend(xz(tail.as_bytes()));
    let (channels, _) =
        parse_xmltv_stream_kind(concatenated, Compression::Xz, false, None).unwrap();
    assert_eq!(channels.len(), 1);
    assert_eq!(channels["a"].name, "A");

    // Property 36 requests a 1 GiB dictionary, beyond the explicit 128 MiB limit.
    let error =
        parse_xmltv_stream_kind(xz_with_dictionary_property(36), Compression::Xz, false, None)
            .unwrap_err();
    assert_eq!(format!("{}", ingest_failure(error, false)), "xz decode failed");
}

#[tokio::test]
async fn xz_content_magic_is_detected_without_an_extension() {
    let (url, task) = http_fixture(
        200,
        Duration::ZERO,
        vec![(Duration::ZERO, xz(STREAM_FIXTURE.as_bytes()))],
    )
    .await;
    let (channels, programs) = fetch_single(&url).await.unwrap();
    assert_eq!(channels["c1"].name, "Канал & Co");
    assert_eq!(programs["c1"][0].title, "Новости & спорт");
    task.await.unwrap();
}

#[tokio::test]
async fn xz_extension_is_detected_for_local_files() {
    let directory = std::env::temp_dir().join(format!("ottplay-xz-{}", std::process::id()));
    std::fs::create_dir_all(&directory).unwrap();
    let path = directory.join("guide.xml.xz");
    std::fs::write(&path, xz(STREAM_FIXTURE.as_bytes())).unwrap();
    let (channels, _) = fetch_single(path.to_str().unwrap()).await.unwrap();
    assert_eq!(channels["c1"].name, "Канал & Co");
    // Content sniffing also works when the extension is misleading or absent.
    let plain_path = directory.join("guide.xml");
    std::fs::write(&plain_path, xz(STREAM_FIXTURE.as_bytes())).unwrap();
    let (channels, _) = fetch_single(plain_path.to_str().unwrap()).await.unwrap();
    assert_eq!(channels["c1"].name, "Канал & Co");
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn streamed_gzip_ingest_matches_the_document_parser() {
    let expected = parse_xmltv(STREAM_FIXTURE).unwrap();
    for (content, gzip_source) in [
        (gzip(STREAM_FIXTURE.as_bytes()), true),
        (STREAM_FIXTURE.as_bytes().to_vec(), false),
    ] {
        let (channels, programs) = parse_xmltv_stream(content, gzip_source, false, None).unwrap();
        assert_eq!(channels.len(), expected.0.len());
        assert_eq!(channels["c1"].name, expected.0["c1"].name);
        assert_eq!(channels["c1"].icon, expected.0["c1"].icon);
        assert_eq!(programs.len(), expected.1.len());
        let rows = &programs["c1"];
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].start, expected.1["c1"][0].start);
        assert_eq!(rows[0].stop, expected.1["c1"][0].stop);
        assert_eq!(rows[0].title, "Новости & спорт");
        assert_eq!(rows[0].desc, "Перед <raw>& после \"цитат\"");
    }
}

#[test]
fn streamed_ingest_fails_cleanly_past_the_decompressed_ceiling() {
    let mut document = String::from("<tv>");
    document.push_str(&"<channel id=\"c1\"><display-name>Channel</display-name></channel>".repeat(140));
    document.push_str("</tv>");
    let content = gzip(document.as_bytes());
    assert!(document.len() > 4096);
    let error = parse_xmltv_stream_with_limit(content, true, false, None, 4096).unwrap_err();
    assert_eq!(format!("{error:#}"), "EPG_XML_LIMIT");
    assert_eq!(format!("{}", ingest_failure(error, false)), "EPG_XML_LIMIT");
}

#[test]
fn streamed_ingest_reports_a_truncated_gzip_body_as_a_decode_failure() {
    // A partial download leaves an unfinished gzip stream: the refresh must fail
    // outright so the accepted snapshot is kept, never a partial guide.
    let mut truncated = gzip(b"<tv><channel id='a'><display-name>Channel</display-name></channel></tv>");
    truncated.truncate(truncated.len() - 12);
    let error = parse_xmltv_stream(truncated, true, false, None).unwrap_err();
    assert_eq!(format!("{}", ingest_failure(error, false)), "gzip decode failed");
}

#[test]
fn lossy_utf8_reader_joins_sequences_split_across_reads() {
    struct ByteAtATime<'a>(&'a [u8]);
    impl std::io::Read for ByteAtATime<'_> {
        fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
            let Some((first, rest)) = self.0.split_first() else {
                return Ok(0);
            };
            self.0 = rest;
            out[0] = *first;
            Ok(1)
        }
    }

    let mut decoded = Vec::new();
    std::io::Read::read_to_end(
        &mut LossyUtf8Reader::new(ByteAtATime("aїЖz".as_bytes())),
        &mut decoded,
    )
    .unwrap();
    assert_eq!(String::from_utf8(decoded).unwrap(), "aїЖz");

    let mut decoded = Vec::new();
    std::io::Read::read_to_end(
        &mut LossyUtf8Reader::new(ByteAtATime(b"a\xff\xfeb\xe2\x80")),
        &mut decoded,
    )
    .unwrap();
    assert_eq!(String::from_utf8(decoded).unwrap(), "a\u{fffd}\u{fffd}b\u{fffd}");
}

#[test]
fn decompressed_ceiling_accepts_a_document_of_exactly_the_limit() {
    let document = b"<tv></tv>";
    let mut reader = CeilingReader {
        inner: document.as_slice(),
        limit: document.len(),
        produced: 0,
        state: std::sync::Arc::new(SourceState::default()),
    };
    let mut out = Vec::new();
    std::io::Read::read_to_end(&mut reader, &mut out).unwrap();
    assert_eq!(out, document);

    let mut reader = CeilingReader {
        inner: document.as_slice(),
        limit: document.len() - 1,
        produced: 0,
        state: std::sync::Arc::new(SourceState::default()),
    };
    let mut out = Vec::new();
    let error = std::io::Read::read_to_end(&mut reader, &mut out).unwrap_err();
    assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);
}
