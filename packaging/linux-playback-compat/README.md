# App-private Noble playback compatibility build

This recipe builds only `libgstplayback.so` from Ubuntu's
`gst-plugins-base1.0` source version `1.24.2-1ubuntu0.9`, preserving all 30
distribution patches. It then applies GStreamer's
[stream-synchronizer flush fix](https://github.com/GStreamer/gstreamer/commit/03febb5048d0612157fad0ddadeaaeed924aadf0).
`upstream.patch` preserves the original change; `backport.patch` adjusts only
its indentation to the older Noble source. The exact before/after source
hashes, archives, patch series and original host plugin hashes are pinned in
`sources.json`.

The build does not install or overwrite any system library. It requires
Ubuntu 24.04 and the exact reviewed official `gstreamer1.0-plugins-base`
package bytes for the current architecture. A newer or locally modified
package fails closed and requires a reviewed source/pin update. This is a
small compatibility build, not a replacement distribution of GStreamer.

## Build and corresponding source

On a matching Ubuntu 24.04 amd64 or arm64 builder, install the normal native
build dependencies plus `python3`, `build-essential`, `dpkg-dev`, `meson`,
`ninja-build`, `pkg-config`, `patch`, `patchelf`, `binutils`,
`libgstreamer1.0-dev`, `libgstreamer-plugins-base1.0-dev`, and
`gstreamer1.0-tools`. Then run from the repository root:

```sh
python3 scripts/build-linux-playback-compat.py --output build/linux-playback-compat
```

The output directory must not already exist. The recipe enforces Debian's
`hardening=+all` flags, verifies immediate binding and RELRO, removes build
RPATHs, compares the original plugin's ABI/dependencies/glibc requirements,
and checks actual dynamic loading with `ldd -r` and `gst-inspect-1.0`.
It also compiles the pinned `regression.c` and runs its bounded
stream-start/flush/segment sequence against the newly built plugin. The
segment must complete and be accepted, without needing a cleanup flush.
Compiler file/debug prefix mappings keep the temporary build directory out
of the plugin's source paths.
`build-receipt.json` records source and binary identities, flags, the builder's
package inventory, ABI checks and source archive digest. These build checks
are not native playback acceptance.

Every full CI run builds and qualifies this exact recipe on the hosted
Ubuntu 24.04 AMD64 and ARM64 runners before the pull request can merge.
The existing documentation-only change scope skips the full CI workflow;
ordinary source changes and release validation require both native builds.
Their `ci-linux-playback-compat-*` artifacts preserve the receipts and logs
separately from the release package evidence. Neither build is a fuzz run.

Outputs are `private/gstreamer-1.0/libgstplayback.so`, deterministic
`runtime-manifest.json`, a full `appimage-plugins/` directory with exactly
the playback plugin replaced, and `corresponding-source.tar.xz`. The source
archive contains the original and Debian source archives, patch files,
license notices, this documentation, input manifest, regression source and
exact build script.
After extracting that archive, enter `linux-playback-compat/` and rebuild
without downloads using:

```sh
python3 scripts/build-linux-playback-compat.py --source-cache sources --output rebuilt
```

`COPYING` is the upstream LGPL license; `debian-copyright` preserves the
distribution's file-specific copyright and license notices. Modified source
is reproducible by applying the recorded Debian patch series and then
`backport.patch`; the recipe verifies the final source file digest. There is
no change to the surrounding application's license.

## Updates and retirement

Review this recipe whenever Ubuntu updates `gst-plugins-base1.0`, including
security updates. Recheck official source/package identities for both
architectures, retain distribution security fixes, build and compare the
ABI/hardening, and rerun actual native acceptance before updating pins.
Retire the compatibility replacement when the supported host package
includes the upstream fix. Do not weaken the exact host-byte check to retain
an old override on newer, unknown, or customized systems.

### Earlier Noble security input review (2026-11-10; superseded)

The `1ubuntu0.6` update retains the earlier 15 distribution patches and adds
`CVE-2026-111183.patch` in audio channel-position handling. Both AMD64 and ARM64
package hashes and original playback-plugin hashes were reviewed against
`noble-security` Packages indexes authenticated by Ubuntu archive key
`F6ECB3762474EDA9D21B7022871920D1991BC93C`. At that revision, `sources.json` recorded the signed
InRelease digest, compressed by-hash package/source index URLs and digests,
and exact package identities for both architectures. The source archives are
authenticated by the same signed Sources index; no separate trust in a DSC
uploader key is assumed.

The compatibility backport and its before/after stream-synchronizer hashes
remain unchanged. The builder derives the Debian archive name from the
reviewed host-package revision and rejects a missing or ambiguous archive.
Older or newer host revisions still fail closed, as do modified plugin bytes.

### Noble security input review (2026-11-16)

The current `1ubuntu0.7` inputs follow
[Ubuntu USN-9094-1](https://ubuntu.com/security/notices/USN-9094-1).
Both AMD64 and ARM64 package/plugin identities and the source archives were
verified through fresh signed `noble-security` InRelease files and their
compressed by-hash Packages/Sources indexes, using the same Ubuntu archive
signing fingerprint recorded above. Both original plugin digests changed;
the builder and runtime selector require the newly reviewed bytes together.

All 16 earlier distribution patches remain byte-for-byte intact. Four added
patch files cover RTSP authentication parsing, audio/video metadata validation
and its overlap-check follow-up, and MicroDVD subtitle null handling. None
changes `gststreamsynchronizer.c`; the compatibility backport, exact before/
after target hashes, upstream patch, regression source and license notices
remain unchanged.

This input review does not claim a native 0.7 rebuild or playback result.
The new source revision still requires both Ubuntu architecture CI builds,
the existing regression/ELF/ABI/hardening/package checks, and the separate
native playback acceptance. Older 0.6, future unreviewed revisions such as
0.8, and altered host plugin bytes remain outside the qualified runtime.

### Noble security input review (2026-12-19)

The current `1ubuntu0.9` inputs continue the same `noble-security` series and
add `CVE-2026-145195`, `CVE-2026-145198-1`, `-2` and `-3` to the distribution
patch series, which is now 30 patches. Both AMD64 and ARM64 package and
original playback-plugin identities, the Debian archive and the DSC were
taken from signed InRelease and compressed by-hash Packages/Sources indexes
under the same Ubuntu archive signing fingerprint. The patched
stream-synchronizer before/after digests are unchanged from `1ubuntu0.8`.
