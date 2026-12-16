//! Memory probe for the XMLTV ingest and refresh path.
//!
//! Runs the production ingest (`ottplay_core::fetch_xmltv`) twice against the
//! real feed, keeping the first generation resident while the second is built —
//! the same shape as the server's two-hourly refresh — and reports resident
//! bytes sampled from /proc once per 20 ms, plus the cgroup counters when the
//! process can see them. The record digest it prints is the behavioural check:
//! two builds that report the same digest published the same guide.
//!
//! `cargo run --release --example epg_refresh_probe -- <url> <cycles>`
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use ottplay_core::xmltv::{self, XmltvCache};
use sha2::{Digest, Sha256};

const DEFAULT_URL: &str = "http://epg.it999.ru/epg2.xml.gz";

struct Sampler {
    stop: Arc<AtomicBool>,
    peak: Arc<AtomicU64>,
    current: Arc<AtomicU64>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl Sampler {
    fn start() -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let peak = Arc::new(AtomicU64::new(0));
        let current = Arc::new(AtomicU64::new(0));
        let (s, p, c) = (stop.clone(), peak.clone(), current.clone());
        let handle = std::thread::spawn(move || {
            while !s.load(Ordering::Relaxed) {
                let rss = resident_bytes();
                c.store(rss, Ordering::Relaxed);
                p.fetch_max(rss, Ordering::Relaxed);
                std::thread::sleep(Duration::from_millis(20));
            }
        });
        Self {
            stop,
            peak,
            current,
            handle: Some(handle),
        }
    }

    fn begin(&self, label: &str) {
        self.peak.store(0, Ordering::Relaxed);
        eprintln!(
            "[probe] begin phase={label} rssMiB={} cgroupNowMiB={}",
            self.current.load(Ordering::Relaxed) / (1024 * 1024),
            cgroup_now_mib()
        );
    }

    fn report(&self, label: &str, started: Instant, detail: &str) {
        eprintln!(
            "[probe] result phase={label} elapsedMs={} peakRssMiB={} rssMiB={} cgroupPeakMiB={} cgroupNowMiB={} {detail}",
            started.elapsed().as_millis(),
            self.peak.load(Ordering::Relaxed) / (1024 * 1024),
            resident_bytes() / (1024 * 1024),
            cgroup_peak_mib(),
            cgroup_now_mib(),
        );
    }
}

impl Drop for Sampler {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

fn resident_bytes() -> u64 {
    let Ok(statm) = std::fs::read_to_string("/proc/self/statm") else {
        return 0;
    };
    statm
        .split_whitespace()
        .nth(1)
        .and_then(|value| value.parse::<u64>().ok())
        .map(|pages| pages * 4096)
        .unwrap_or(0)
}

fn cgroup_peak_mib() -> u64 {
    cgroup_value("/sys/fs/cgroup/memory.peak")
}

fn cgroup_now_mib() -> u64 {
    cgroup_value("/sys/fs/cgroup/memory.current")
}

fn cgroup_value(path: &str) -> u64 {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|value| value.trim().parse::<u64>().ok())
        .map(|bytes| bytes / (1024 * 1024))
        .unwrap_or(0)
}

fn digest(cache: &XmltvCache) -> String {
    let mut hasher = Sha256::new();
    let mut channels: Vec<_> = cache.channels.iter().collect();
    channels.sort_by(|a, b| a.0.cmp(b.0));
    for (id, channel) in channels {
        hasher.update(id.as_bytes());
        hasher.update([0]);
        hasher.update(channel.name.as_bytes());
        hasher.update([0]);
        hasher.update(channel.icon.as_bytes());
        for name in &channel.names {
            hasher.update([1]);
            hasher.update(name.as_bytes());
        }
    }
    let mut programs: Vec<_> = cache.programs.iter().collect();
    programs.sort_by(|a, b| a.0.cmp(b.0));
    let mut programmes = 0usize;
    for (id, rows) in programs {
        hasher.update(id.as_bytes());
        hasher.update([0]);
        for row in rows {
            programmes += 1;
            hasher.update(row.start.to_le_bytes());
            hasher.update(row.stop.to_le_bytes());
            hasher.update(row.title.as_bytes());
            hasher.update([0]);
            hasher.update(row.desc.as_bytes());
            hasher.update([0]);
            hasher.update(row.icon.as_bytes());
            hasher.update([2]);
        }
    }
    format!(
        "channels={} programmes={} sha256={:x}",
        cache.channels.len(),
        programmes,
        hasher.finalize()
    )
}

fn main() -> anyhow::Result<()> {
    let url = std::env::args().nth(1).unwrap_or_else(|| DEFAULT_URL.to_string());
    let cycles = std::env::args()
        .nth(2)
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(2);
    let sampler = Sampler::start();
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()?;

    let mut held: Option<XmltvCache> = None;
    for cycle in 1..=cycles {
        let label = if cycle == 1 { "ingest" } else { "refresh" };
        let started = Instant::now();
        sampler.begin(label);
        let fetched = runtime.block_on(ottplay_core::fetch_xmltv(&[url.clone()]))?;
        let detail = digest(&fetched);
        sampler.report(label, started, &detail);
        // Publish exactly like the server: build the index for the new
        // generation, then release the previous one outside the sampler's way.
        let index_started = Instant::now();
        let index = xmltv::build_http_match_index(&fetched.channels)?;
        std::hint::black_box(&index);
        eprintln!(
            "[probe] index elapsedMs={}",
            index_started.elapsed().as_millis()
        );
        let previous = std::mem::replace(&mut held, Some(fetched));
        if let Some(previous) = previous {
            let dropped = Instant::now();
            drop(previous);
            eprintln!(
                "[probe] droppedPreviousGeneration elapsedMs={}",
                dropped.elapsed().as_millis()
            );
        }
        sampler.report(&format!("{label}+index"), started, "");
    }

    let resting = Instant::now();
    sampler.begin("resting");
    std::thread::sleep(Duration::from_secs(3));
    sampler.report("resting", resting, "");
    eprintln!("[probe] done heldIsSome={}", held.is_some());
    Ok(())
}
