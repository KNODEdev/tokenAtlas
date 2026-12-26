use std::{
    fs::File,
    io::{self, Read, Write},
    path::Path,
};

/// Largest window the reader accepts; the encoder must never exceed it.
const WINDOW_LOG_MAX: u32 = 27;
/// Cold history is written once and read rarely: on samples, level 12 with long matches was 14 to 23 %
/// smaller than level 3, while level 19 took about seven times longer for 1 % more.
const ARCHIVE_LEVEL: i32 = 12;

pub fn compressed(file: &str) -> bool {
    let file = file.to_ascii_lowercase();
    file.ends_with(".jsonl.zst")
}

pub fn reader(file: &str, size: u64) -> io::Result<Box<dyn Read>> {
    let input = File::open(file)?;
    if input.metadata()?.len() != size {
        return Err(io::Error::other("rollout storage changed before decoding"));
    }
    if compressed(file) {
        let mut decoder = zstd::stream::read::Decoder::new(input.take(size))?;
        // Every archive frame fits this window; reject unbounded decoder windows.
        decoder.window_log_max(WINDOW_LOG_MAX)?;
        Ok(Box::new(decoder))
    } else {
        Ok(Box::new(input.take(size)))
    }
}

/// A cloud transition may leave both names; only compatible JSONL prefixes are readable.
pub fn select_jsonl_source(file: &str) -> io::Result<String> {
    let plain = file.strip_suffix(".zst").unwrap_or(file);
    let encoded = format!("{plain}.zst");
    if !Path::new(&encoded).exists() {
        return Ok(plain.into());
    }
    if !Path::new(plain).exists() {
        return Ok(encoded);
    }
    let mut a = reader(plain, std::fs::metadata(plain)?.len())?;
    let mut b = reader(&encoded, std::fs::metadata(&encoded)?.len())?;
    let mut left = [0u8; 65536];
    let mut right = [0u8; 65536];
    // Read exact blocks: a decoder is allowed to return shorter reads than a regular file.
    fn block(input: &mut dyn Read, buffer: &mut [u8]) -> io::Result<usize> {
        let mut n = 0;
        while n < buffer.len() {
            let read = input.read(&mut buffer[n..])?;
            if read == 0 {
                break;
            }
            n += read;
        }
        Ok(n)
    }
    loop {
        let x = block(&mut *a, &mut left)?;
        let y = block(&mut *b, &mut right)?;
        if left[..x.min(y)] != right[..x.min(y)] {
            return Err(io::Error::other(
                "Conflicting archive source representations",
            ));
        }
        if x < left.len() || y < right.len() {
            return Ok(if x >= y { plain.into() } else { encoded });
        }
    }
}

pub fn decode(source: &str, destination: &Path) -> io::Result<()> {
    let mut input = reader(source, std::fs::metadata(source)?.len())?;
    let mut output = File::options()
        .write(true)
        .create_new(true)
        .open(destination)?;
    io::copy(&mut input, &mut output)?;
    output.flush()?;
    output.sync_all()
}

pub fn encode(source: &str, destination: &Path) -> io::Result<()> {
    let input = File::open(source)?;
    let size = input.metadata()?.len();
    let output = File::options()
        .write(true)
        .create_new(true)
        .open(destination)?;
    let mut encoder = zstd::stream::write::Encoder::new(output, ARCHIVE_LEVEL)?;
    encoder.long_distance_matching(true)?;
    encoder.window_log(WINDOW_LOG_MAX)?;
    encoder.include_checksum(true)?;
    encoder.set_pledged_src_size(Some(size))?;
    io::copy(&mut input.take(size), &mut encoder)?;
    let mut output = encoder.finish()?;
    output.flush()?;
    output.sync_all()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_frames_find_distant_repeats_and_decode_within_the_reader_window() {
        let root = std::env::temp_dir().join(format!("rollout-codec-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let (plain, packed, back) = (root.join("a.jsonl"), root.join("a.jsonl.zst"), root.join("b.jsonl"));
        // Incompressible bytes repeated 12 MB apart: only a long window can match them.
        let mut state = 0x9E37_79B9_7F4A_7C15u64;
        let block: Vec<u8> = (0..12 << 20)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                state as u8
            })
            .collect();
        let source = [block.as_slice(), block.as_slice()].concat();
        std::fs::write(&plain, &source).unwrap();
        encode(plain.to_str().unwrap(), &packed).unwrap();
        assert!(std::fs::metadata(&packed).unwrap().len() < (block.len() + block.len() / 10) as u64);
        decode(packed.to_str().unwrap(), &back).unwrap();
        assert!(std::fs::read(&back).unwrap() == source);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
