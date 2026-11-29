//! Reads the H.264 track of an MP4 (the recording's fragmented one, or a plain one): the decoder's
//! configuration (`avcC`) and every sample's place, time and key-frame flag. The editor's export
//! decodes the samples with WebCodecs, faster than playing them.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use serde::Serialize;

/// One coded frame: where it is in the file, when it is shown (µs), whether it starts a GOP.
#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
pub struct Sample {
    pub offset: u64,
    pub size: u32,
    pub pts_us: i64,
    pub key: bool,
}

#[derive(Debug, Default, Serialize)]
pub struct Track {
    /// «avc1.64002a»: the profile and level for WebCodecs.
    pub codec: String,
    pub width: u32,
    pub height: u32,
    /// The avcC box's body (the decoder's `description`).
    pub avcc: Vec<u8>,
    pub samples: Vec<Sample>,
}

struct Boxes<'a> {
    data: &'a [u8],
    at: usize,
}

/// The boxes inside a body: (type, body, the body's start in `data`).
impl<'a> Iterator for Boxes<'a> {
    type Item = ([u8; 4], &'a [u8], usize);
    fn next(&mut self) -> Option<Self::Item> {
        let d = self.data;
        if self.at + 8 > d.len() {
            return None;
        }
        let mut size = u64::from(u32::from_be_bytes(d[self.at..self.at + 4].try_into().ok()?));
        let kind: [u8; 4] = d[self.at + 4..self.at + 8].try_into().ok()?;
        let mut head = 8;
        if size == 1 {
            size = u64::from_be_bytes(d.get(self.at + 8..self.at + 16)?.try_into().ok()?);
            head = 16;
        } else if size == 0 {
            size = (d.len() - self.at) as u64;
        }
        let end = self.at.checked_add(size as usize)?;
        if size < head as u64 || end > d.len() {
            return None;
        }
        let body = &d[self.at + head..end];
        let start = self.at + head;
        self.at = end;
        Some((kind, body, start))
    }
}

fn boxes(data: &[u8]) -> Boxes<'_> {
    Boxes { data, at: 0 }
}

fn find<'a>(data: &'a [u8], kind: &[u8; 4]) -> Option<&'a [u8]> {
    boxes(data).find(|(k, _, _)| k == kind).map(|(_, b, _)| b)
}

fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(i..i + 4)?.try_into().ok()?))
}

fn u64_at(b: &[u8], i: usize) -> Option<u64> {
    Some(u64::from_be_bytes(b.get(i..i + 8)?.try_into().ok()?))
}

/// What the moov says about the video track.
#[derive(Default)]
struct Moov {
    track_id: u32,
    timescale: u32,
    width: u32,
    height: u32,
    avcc: Vec<u8>,
    /// A plain MP4's samples (from stbl), in decode order.
    plain: Vec<Sample>,
    default_duration: u32,
}

fn read_moov(moov: &[u8]) -> Option<Moov> {
    for (k, trak, _) in boxes(moov) {
        if &k != b"trak" {
            continue;
        }
        let mdia = find(trak, b"mdia")?;
        let hdlr = find(mdia, b"hdlr")?;
        if hdlr.get(8..12) != Some(b"vide") {
            continue;
        }
        let tkhd = find(trak, b"tkhd")?;
        let track_id = if tkhd[0] == 1 { u32_at(tkhd, 20)? } else { u32_at(tkhd, 12)? };
        let mdhd = find(mdia, b"mdhd")?;
        let timescale = if mdhd[0] == 1 { u32_at(mdhd, 20)? } else { u32_at(mdhd, 12)? };
        let stbl = find(find(mdia, b"minf")?, b"stbl")?;
        let stsd = find(stbl, b"stsd")?;
        // stsd: version/flags 4, count 4, then the entries
        let entry = boxes(stsd.get(8..)?).next()?;
        if &entry.0 != b"avc1" && &entry.0 != b"avc3" {
            return None;
        }
        let avc1 = entry.1;
        let width = u32::from(u16::from_be_bytes(avc1.get(24..26)?.try_into().ok()?));
        let height = u32::from(u16::from_be_bytes(avc1.get(26..28)?.try_into().ok()?));
        let avcc = find(avc1.get(78..)?, b"avcC")?.to_vec();
        let mut m = Moov { track_id, timescale: timescale.max(1), width, height, avcc, ..Default::default() };
        m.plain = plain_samples(stbl, m.timescale).unwrap_or_default();
        if let Some(mvex) = find(moov, b"mvex") {
            for (k, trex, _) in boxes(mvex) {
                if &k == b"trex" && u32_at(trex, 4) == Some(track_id) {
                    m.default_duration = u32_at(trex, 12).unwrap_or(0);
                }
            }
        }
        return Some(m);
    }
    None
}

/// The samples a plain MP4's sample table lists.
fn plain_samples(stbl: &[u8], timescale: u32) -> Option<Vec<Sample>> {
    let stsz = find(stbl, b"stsz")?;
    let fixed = u32_at(stsz, 4)?;
    let count = u32_at(stsz, 8)? as usize;
    if count == 0 {
        return Some(Vec::new());
    }
    let sizes: Vec<u32> = (0..count).map(|i| if fixed != 0 { Some(fixed) } else { u32_at(stsz, 12 + i * 4) }).collect::<Option<_>>()?;
    let offsets: Vec<u64> = if let Some(stco) = find(stbl, b"stco") {
        (0..u32_at(stco, 4)? as usize).map(|i| u32_at(stco, 8 + i * 4).map(u64::from)).collect::<Option<_>>()?
    } else {
        let co64 = find(stbl, b"co64")?;
        (0..u32_at(co64, 4)? as usize).map(|i| u64_at(co64, 8 + i * 8)).collect::<Option<_>>()?
    };
    // stsc: first chunk, samples per chunk
    let stsc = find(stbl, b"stsc")?;
    let runs: Vec<(u32, u32)> = (0..u32_at(stsc, 4)? as usize).map(|i| Some((u32_at(stsc, 8 + i * 12)?, u32_at(stsc, 12 + i * 12)?))).collect::<Option<_>>()?;
    let mut places = Vec::with_capacity(count);
    for (ci, &chunk_off) in offsets.iter().enumerate() {
        let chunk = ci as u32 + 1;
        let per = runs.iter().rev().find(|(first, _)| *first <= chunk).map_or(1, |r| r.1);
        let mut off = chunk_off;
        for _ in 0..per {
            if places.len() == count {
                break;
            }
            let size = sizes[places.len()];
            places.push((off, size));
            off += u64::from(size);
        }
    }
    // stts: decode times
    let stts = find(stbl, b"stts")?;
    let mut dts = Vec::with_capacity(count);
    let mut t: i64 = 0;
    for i in 0..u32_at(stts, 4)? as usize {
        let (n, d) = (u32_at(stts, 8 + i * 8)?, u32_at(stts, 12 + i * 8)?);
        for _ in 0..n {
            dts.push(t);
            t += i64::from(d);
        }
    }
    let mut cts = vec![0i64; count];
    if let Some(ctts) = find(stbl, b"ctts") {
        let mut k = 0;
        for i in 0..u32_at(ctts, 4)? as usize {
            let (n, off) = (u32_at(ctts, 8 + i * 8)?, u32_at(ctts, 12 + i * 8)? as i32);
            for _ in 0..n {
                if k < count {
                    cts[k] = i64::from(off);
                    k += 1;
                }
            }
        }
    }
    let keys: Option<Vec<u32>> = find(stbl, b"stss").and_then(|stss| (0..u32_at(stss, 4)? as usize).map(|i| u32_at(stss, 8 + i * 4)).collect());
    let ts = i64::from(timescale);
    Some(
        places
            .iter()
            .enumerate()
            .take(dts.len())
            .map(|(i, &(offset, size))| Sample { offset, size, pts_us: (dts[i] + cts[i]) * 1_000_000 / ts, key: keys.as_ref().is_none_or(|k| k.contains(&(i as u32 + 1))) })
            .collect(),
    )
}

/// The samples of one `moof` (its start in the file is `moof_at`).
fn fragment(moof: &[u8], moof_at: u64, m: &Moov, next_dts: &mut i64, out: &mut Vec<Sample>) -> Option<()> {
    for (k, traf, _) in boxes(moof) {
        if &k != b"traf" {
            continue;
        }
        let tfhd = find(traf, b"tfhd")?;
        let flags = u32_at(tfhd, 0)? & 0x00ff_ffff;
        if u32_at(tfhd, 4)? != m.track_id {
            continue;
        }
        let mut i = 8;
        let mut base = moof_at;
        if flags & 0x01 != 0 {
            base = u64_at(tfhd, i)?;
            i += 8;
        }
        if flags & 0x02 != 0 {
            i += 4;
        }
        let mut def_dur = m.default_duration;
        if flags & 0x08 != 0 {
            def_dur = u32_at(tfhd, i)?;
            i += 4;
        }
        let mut def_size = 0;
        if flags & 0x10 != 0 {
            def_size = u32_at(tfhd, i)?;
            i += 4;
        }
        let mut def_flags = 0;
        if flags & 0x20 != 0 {
            def_flags = u32_at(tfhd, i)?;
        }
        if let Some(tfdt) = find(traf, b"tfdt") {
            *next_dts = if tfdt[0] == 1 { u64_at(tfdt, 4)? as i64 } else { i64::from(u32_at(tfdt, 4)?) };
        }
        let mut data_end = base;
        for (k, trun, _) in boxes(traf) {
            if &k != b"trun" {
                continue;
            }
            let version = trun[0];
            let tf = u32_at(trun, 0)? & 0x00ff_ffff;
            let count = u32_at(trun, 4)? as usize;
            let mut j = 8;
            let mut off = data_end;
            if tf & 0x01 != 0 {
                off = base.wrapping_add(i64::from(u32_at(trun, j)? as i32) as u64);
                j += 4;
            }
            let mut first_flags = None;
            if tf & 0x04 != 0 {
                first_flags = Some(u32_at(trun, j)?);
                j += 4;
            }
            for s in 0..count {
                let mut dur = def_dur;
                let mut size = def_size;
                let mut sflags = if s == 0 { first_flags.unwrap_or(def_flags) } else { def_flags };
                let mut cto = 0i64;
                if tf & 0x100 != 0 {
                    dur = u32_at(trun, j)?;
                    j += 4;
                }
                if tf & 0x200 != 0 {
                    size = u32_at(trun, j)?;
                    j += 4;
                }
                if tf & 0x400 != 0 {
                    sflags = u32_at(trun, j)?;
                    j += 4;
                }
                if tf & 0x800 != 0 {
                    let v = u32_at(trun, j)?;
                    cto = if version == 0 { i64::from(v) } else { i64::from(v as i32) };
                    j += 4;
                }
                let ts = i64::from(m.timescale);
                out.push(Sample { offset: off, size, pts_us: (*next_dts + cto) * 1_000_000 / ts, key: sflags & 0x0001_0000 == 0 });
                off += u64::from(size);
                *next_dts += i64::from(dur);
            }
            data_end = off;
        }
    }
    Some(())
}

/// The H.264 track of the MP4 at `path`.
pub fn read(path: &Path) -> Result<Track, String> {
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let len = f.metadata().map_err(|e| e.to_string())?.len();
    let mut moov: Option<Moov> = None;
    let mut samples = Vec::new();
    let mut next_dts = 0i64;
    let mut at = 0u64;
    // walk the top-level boxes; read only the small ones (moov, moof), skip mdat
    while at + 8 <= len {
        f.seek(SeekFrom::Start(at)).map_err(|e| e.to_string())?;
        let mut head = [0u8; 16];
        f.read_exact(&mut head[..8]).map_err(|e| e.to_string())?;
        let mut size = u64::from(u32::from_be_bytes(head[0..4].try_into().unwrap_or_default()));
        let kind: [u8; 4] = head[4..8].try_into().unwrap_or_default();
        let mut hl = 8;
        if size == 1 {
            f.read_exact(&mut head[8..16]).map_err(|e| e.to_string())?;
            size = u64::from_be_bytes(head[8..16].try_into().unwrap_or_default());
            hl = 16;
        } else if size == 0 {
            size = len - at;
        }
        if size < hl || at + size > len {
            // a box cut off at the end (a recording that broke off): what is before it stands
            break;
        }
        if &kind == b"moov" || &kind == b"moof" {
            if size > 64 * 1024 * 1024 {
                return Err("MP4: index box too big".into());
            }
            let mut body = vec![0u8; (size - hl) as usize];
            f.read_exact(&mut body).map_err(|e| e.to_string())?;
            if &kind == b"moov" {
                moov = read_moov(&body);
            } else if let Some(m) = moov.as_ref() {
                fragment(&body, at, m, &mut next_dts, &mut samples).ok_or("MP4: a fragment does not read")?;
            }
        }
        at += size;
    }
    let m = moov.ok_or("MP4: no H.264 track")?;
    if samples.is_empty() {
        samples = m.plain.clone();
    }
    // a fragment whose data runs past the end (cut off) is dropped
    samples.retain(|s| s.offset + u64::from(s.size) <= len);
    if samples.is_empty() {
        return Err("MP4: no frames".into());
    }
    let codec = if m.avcc.len() >= 4 { format!("avc1.{:02x}{:02x}{:02x}", m.avcc[1], m.avcc[2], m.avcc[3]) } else { "avc1.640028".into() };
    Ok(Track { codec, width: m.width, height: m.height, avcc: m.avcc, samples })
}

/// The bytes of samples `[from, to)` back to back (the page slices them by their sizes).
pub fn sample_bytes(path: &Path, samples: &[Sample]) -> Result<Vec<u8>, String> {
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let total: usize = samples.iter().map(|s| s.size as usize).sum();
    let mut out = vec![0u8; total];
    let mut at = 0;
    for s in samples {
        f.seek(SeekFrom::Start(s.offset)).map_err(|e| e.to_string())?;
        f.read_exact(&mut out[at..at + s.size as usize]).map_err(|e| e.to_string())?;
        at += s.size as usize;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bx(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut v = ((body.len() + 8) as u32).to_be_bytes().to_vec();
        v.extend_from_slice(kind);
        v.extend_from_slice(body);
        v
    }

    fn full(kind: &[u8; 4], version_flags: u32, body: &[u8]) -> Vec<u8> {
        let mut b = version_flags.to_be_bytes().to_vec();
        b.extend_from_slice(body);
        bx(kind, &b)
    }

    /// A tiny fragmented MP4: a moov with an avc1 entry and one fragment of three samples.
    fn tiny() -> Vec<u8> {
        let mut avc1 = vec![0u8; 78];
        avc1[24..26].copy_from_slice(&640u16.to_be_bytes());
        avc1[26..28].copy_from_slice(&360u16.to_be_bytes());
        avc1.extend(bx(b"avcC", &[1, 0x64, 0x00, 0x1f, 0xff]));
        let stsd = full(b"stsd", 0, &[&1u32.to_be_bytes()[..], &bx(b"avc1", &avc1)].concat());
        let stbl = bx(b"stbl", &[stsd, full(b"stsz", 0, &[0; 8]), full(b"stco", 0, &[0; 4]), full(b"stsc", 0, &[0; 4]), full(b"stts", 0, &[0; 4])].concat());
        let minf = bx(b"minf", &stbl);
        let mut hdlr_body = vec![0u8; 4];
        hdlr_body.extend_from_slice(b"vide");
        hdlr_body.extend_from_slice(&[0; 12]);
        let mut mdhd = vec![0u8; 8];
        mdhd.extend_from_slice(&600u32.to_be_bytes());
        mdhd.extend_from_slice(&[0; 8]);
        let mdia = bx(b"mdia", &[full(b"mdhd", 0, &mdhd), full(b"hdlr", 0, &hdlr_body), minf].concat());
        let mut tkhd = vec![0u8; 8];
        tkhd.extend_from_slice(&1u32.to_be_bytes());
        tkhd.extend_from_slice(&[0; 68]);
        let trak = bx(b"trak", &[full(b"tkhd", 0, &tkhd), mdia].concat());
        let trex = full(b"trex", 0, &[&1u32.to_be_bytes()[..], &1u32.to_be_bytes(), &10u32.to_be_bytes(), &[0; 8]].concat());
        let moov = bx(b"moov", &[trak, bx(b"mvex", &trex)].concat());
        // the fragment: tfhd (default-base-is-moof), tfdt 0, trun with sizes and flags
        let tfhd = full(b"tfhd", 0x020000, &1u32.to_be_bytes());
        let tfdt = full(b"tfdt", 0, &0u32.to_be_bytes());
        let mut trun_body = 3u32.to_be_bytes().to_vec();
        trun_body.extend_from_slice(&0u32.to_be_bytes()); // data offset, filled below
        for (size, flags) in [(5u32, 0x0200_0000u32), (3, 0x0101_0000), (4, 0x0101_0000)] {
            trun_body.extend_from_slice(&size.to_be_bytes());
            trun_body.extend_from_slice(&flags.to_be_bytes());
        }
        let trun = full(b"trun", 0x000601, &trun_body);
        let mut moof = bx(b"moof", &[full(b"mfhd", 0, &1u32.to_be_bytes()), bx(b"traf", &[tfhd, tfdt, trun].concat())].concat());
        // the data offset: from the moof's start to the mdat's body
        let off = (moof.len() + 8) as u32;
        let pos = moof.windows(4).position(|w| w == b"trun").unwrap() + 4 + 8;
        moof[pos..pos + 4].copy_from_slice(&off.to_be_bytes());
        let mdat = bx(b"mdat", b"AAAAABBBCCCC");
        let ftyp = bx(b"ftyp", b"isom\0\0\0\0");
        [ftyp, moov, moof, mdat].concat()
    }

    #[test]
    fn a_fragmented_file_reads() {
        let dir = std::env::temp_dir().join(format!("luxcast-demux-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("t.mp4");
        std::fs::write(&p, tiny()).unwrap();
        let t = read(&p).unwrap();
        assert_eq!((t.width, t.height, t.codec.as_str()), (640, 360, "avc1.64001f"));
        assert_eq!(t.samples.len(), 3);
        assert_eq!(t.samples.iter().map(|s| (s.size, s.key)).collect::<Vec<_>>(), vec![(5, true), (3, false), (4, false)]);
        assert_eq!(t.samples.iter().map(|s| s.pts_us).collect::<Vec<_>>(), vec![0, 16_666, 33_333]);
        let bytes = sample_bytes(&p, &t.samples[1..]).unwrap();
        assert_eq!(bytes, b"BBBCCCC");
        // cut off in the middle of the mdat: the frames that are whole stay
        let whole = std::fs::read(&p).unwrap();
        std::fs::write(&p, &whole[..whole.len() - 3]).unwrap();
        assert!(read(&p).is_err() || read(&p).unwrap().samples.len() < 3);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn junk_is_refused() {
        let dir = std::env::temp_dir().join(format!("luxcast-demux-junk-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("j.mp4");
        std::fs::write(&p, b"not an mp4 at all").unwrap();
        assert!(read(&p).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
