//! Moves an MP4's index (`moov`) in front of its data (`mdat`), so a browser or a messenger can start
//! playing it before it has all of it. Media Foundation writes the index at the end; its own way of
//! putting it in front breaks the file. The chunk offsets inside the index grow by the index's size.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

/// The top-level boxes: (type, start, size).
fn top_boxes(f: &mut std::fs::File, len: u64) -> std::io::Result<Vec<([u8; 4], u64, u64)>> {
    let mut out = Vec::new();
    let mut at = 0u64;
    while at + 8 <= len {
        f.seek(SeekFrom::Start(at))?;
        let mut h = [0u8; 16];
        f.read_exact(&mut h[..8])?;
        let mut size = u64::from(u32::from_be_bytes([h[0], h[1], h[2], h[3]]));
        let kind = [h[4], h[5], h[6], h[7]];
        if size == 1 {
            f.read_exact(&mut h[8..16])?;
            size = u64::from_be_bytes(h[8..16].try_into().unwrap_or_default());
        } else if size == 0 {
            size = len - at;
        }
        if size < 8 || at + size > len {
            break;
        }
        out.push((kind, at, size));
        at += size;
    }
    Ok(out)
}

/// Adds `by` to every chunk offset (stco, co64) inside `moov` (the box's whole bytes). False when a
/// 32-bit offset would overflow.
pub fn shift_offsets(moov: &mut [u8], by: u64) -> bool {
    fn walk(b: &mut [u8], by: u64) -> bool {
        let mut at = 0usize;
        while at + 8 <= b.len() {
            let size = u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) as usize;
            if size < 8 || at + size > b.len() {
                return true;
            }
            let kind = [b[at + 4], b[at + 5], b[at + 6], b[at + 7]];
            let body = &mut b[at + 8..at + size];
            match &kind {
                b"moov" | b"trak" | b"mdia" | b"minf" | b"stbl" | b"edts" | b"dinf" => {
                    if !walk(body, by) {
                        return false;
                    }
                }
                b"stco" if body.len() >= 8 => {
                    let n = u32::from_be_bytes([body[4], body[5], body[6], body[7]]) as usize;
                    for i in 0..n {
                        let p = 8 + i * 4;
                        if p + 4 > body.len() {
                            break;
                        }
                        let v = u64::from(u32::from_be_bytes([body[p], body[p + 1], body[p + 2], body[p + 3]])) + by;
                        let Ok(v) = u32::try_from(v) else {
                            return false;
                        };
                        body[p..p + 4].copy_from_slice(&v.to_be_bytes());
                    }
                }
                b"co64" if body.len() >= 8 => {
                    let n = u32::from_be_bytes([body[4], body[5], body[6], body[7]]) as usize;
                    for i in 0..n {
                        let p = 8 + i * 8;
                        if p + 8 > body.len() {
                            break;
                        }
                        let v = u64::from_be_bytes(body[p..p + 8].try_into().unwrap_or_default()) + by;
                        body[p..p + 8].copy_from_slice(&v.to_be_bytes());
                    }
                }
                _ => {}
            }
            at += size;
        }
        true
    }
    walk(moov, by)
}

/// Rewrites `path` with its index in front. Nothing happens when it already is, or when it cannot be
/// done (a file past 4 GB with 32-bit offsets): the file stays playable either way.
pub fn run(path: &Path) -> Result<bool, String> {
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let len = f.metadata().map_err(|e| e.to_string())?.len();
    let boxes = top_boxes(&mut f, len).map_err(|e| e.to_string())?;
    let Some(&(_, moov_at, moov_size)) = boxes.iter().find(|b| &b.0 == b"moov") else {
        return Ok(false);
    };
    let Some(&(_, mdat_at, _)) = boxes.iter().find(|b| &b.0 == b"mdat") else {
        return Ok(false);
    };
    if moov_at < mdat_at {
        return Ok(false);
    }
    let mut moov = vec![0u8; moov_size as usize];
    f.seek(SeekFrom::Start(moov_at)).map_err(|e| e.to_string())?;
    f.read_exact(&mut moov).map_err(|e| e.to_string())?;
    if !shift_offsets(&mut moov, moov_size) {
        return Ok(false);
    }
    let tmp = path.with_extension("faststart.tmp");
    {
        let mut out = std::io::BufWriter::with_capacity(1 << 20, std::fs::File::create(&tmp).map_err(|e| e.to_string())?);
        let mut copy = |at: u64, size: u64, out: &mut std::io::BufWriter<std::fs::File>| -> std::io::Result<()> {
            f.seek(SeekFrom::Start(at))?;
            std::io::copy(&mut (&mut f).take(size), out)?;
            Ok(())
        };
        // what comes before the data (ftyp and the like), the index, then everything else in order
        for &(kind, at, size) in &boxes {
            if at < mdat_at && &kind != b"moov" {
                copy(at, size, &mut out).map_err(|e| e.to_string())?;
            }
        }
        out.write_all(&moov).map_err(|e| e.to_string())?;
        for &(kind, at, size) in &boxes {
            if at >= mdat_at && &kind != b"moov" {
                copy(at, size, &mut out).map_err(|e| e.to_string())?;
            }
        }
        out.flush().map_err(|e| e.to_string())?;
    }
    drop(f);
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(true)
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

    #[test]
    fn the_index_moves_in_front_and_the_offsets_follow() {
        let dir = std::env::temp_dir().join(format!("luxcast-faststart-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.mp4");
        let ftyp = bx(b"ftyp", b"isom\0\0\0\0");
        let mdat = bx(b"mdat", b"DATA");
        // one chunk at the mdat's body: 16 (ftyp) + 8 (mdat's header)
        let mut stco = vec![0u8; 4];
        stco.extend_from_slice(&1u32.to_be_bytes());
        stco.extend_from_slice(&24u32.to_be_bytes());
        let moov = bx(b"moov", &bx(b"trak", &bx(b"mdia", &bx(b"minf", &bx(b"stbl", &bx(b"stco", &stco))))));
        std::fs::write(&p, [ftyp.clone(), mdat.clone(), moov.clone()].concat()).unwrap();
        assert!(run(&p).unwrap());
        let b = std::fs::read(&p).unwrap();
        assert_eq!(&b[..16], &ftyp[..]);
        assert_eq!(&b[20..24], b"moov");
        // the chunk offset now points at the data again
        let stco_at = b.windows(4).position(|w| w == b"stco").unwrap() + 4;
        let new = u32::from_be_bytes(b[stco_at + 8..stco_at + 12].try_into().unwrap()) as usize;
        assert_eq!(&b[new..new + 4], b"DATA");
        assert!(!run(&p).unwrap(), "already in front");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn offsets_that_would_overflow_leave_the_file_alone() {
        let mut stco = vec![0u8; 4];
        stco.extend_from_slice(&1u32.to_be_bytes());
        stco.extend_from_slice(&(u32::MAX - 4).to_be_bytes());
        let mut moov = bx(b"moov", &bx(b"stco", &stco));
        assert!(!shift_offsets(&mut moov, 100));
    }
}
