//! Stores an uploaded file without what an image says about whoever took it
//! and where. The picture stays exactly as it was made, with its colors and the
//! right way up. It works on the file as it arrives, so it holds only a little
//! of it at a time.
//!
//! It keeps the parts that it knows to belong to the picture. Whatever it
//! doesn't know is left out, so that nothing new slips through. A PDF stays as
//! it is.

use std::{io::SeekFrom, mem};

use axum::body::{Body, BodyDataStream, Bytes};
use futures_util::StreamExt;
use image::metadata::Orientation;
use tokio::{
    fs::File,
    io::{AsyncSeekExt, AsyncWriteExt, BufWriter},
    time,
};

use crate::{
    error::Error,
    files::{Media, PATIENCE},
};

const REFUSED: Error = Error::Conflict("not_a_file_we_take");
/// How much of an Exif part is read. The orientation is at its start.
const MOST_EXIF: u64 = 64 * 1024;

/// A file on its way here.
pub struct Upload {
    stream: BodyDataStream,
    /// What arrived and isn't used yet.
    held: Bytes,
    /// How much arrived, in bytes.
    size: u64,
    longest: u64,
}

impl Upload {
    pub fn new(body: Body, longest: u64) -> Self {
        Self {
            stream: body.into_data_stream(),
            held: Bytes::new(),
            size: 0,
            longest,
        }
    }

    /// The next piece as it arrives, or none at the end.
    async fn arrives(&mut self) -> Result<Option<Bytes>, Error> {
        // They may stand still too long, hang up, or lose the connection.
        let piece = time::timeout(PATIENCE, self.stream.next())
            .await
            .map_err(|_| Error::Invalid)?;
        let piece = piece.transpose().map_err(|_| Error::Invalid)?;
        self.size += piece.as_ref().map_or(0, |piece| piece.len() as u64);
        Ok(piece)
    }

    /// Lets the rest go by, as a browser only hears why a file was refused once
    /// it has sent all. There is a limit to that.
    pub async fn finish(&mut self) -> Result<(), Error> {
        while self.size <= 2 * self.longest && self.arrives().await?.is_some() {}
        self.fits()
    }

    fn fits(&self) -> Result<(), Error> {
        if self.size > self.longest {
            Err(Error::Conflict("too_large"))
        } else {
            Ok(())
        }
    }

    /// Holds at least so many bytes, or all if there are fewer.
    async fn hold(&mut self, bytes: usize) -> Result<(), Error> {
        if self.held.len() >= bytes {
            return Ok(());
        }
        let mut held = Vec::from(mem::take(&mut self.held));
        while held.len() < bytes {
            let Some(piece) = self.arrives().await? else { break };
            self.fits()?;
            held.extend(piece);
        }
        self.held = held.into();
        Ok(())
    }

    /// The next piece of at most so many bytes, or an empty one at the end.
    async fn piece(&mut self, most: u64) -> Result<Bytes, Error> {
        self.hold(1).await?;
        let length = self.held.len().min(usize::try_from(most).unwrap_or(usize::MAX));
        Ok(self.held.split_to(length))
    }

    /// Exactly so many bytes, or none if there are fewer.
    async fn take(&mut self, bytes: usize) -> Result<Option<Bytes>, Error> {
        self.hold(bytes).await?;
        Ok((self.held.len() >= bytes).then(|| self.held.split_to(bytes)))
    }

    async fn need(&mut self, bytes: usize) -> Result<Bytes, Error> {
        self.take(bytes).await?.ok_or(REFUSED)
    }

    async fn skip(&mut self, mut bytes: u64) -> Result<(), Error> {
        while bytes > 0 {
            let piece = self.piece(bytes).await?;
            if piece.is_empty() {
                return Err(REFUSED);
            }
            bytes -= piece.len() as u64;
        }
        Ok(())
    }

    async fn copy(&mut self, mut bytes: u64, out: &mut Out) -> Result<(), Error> {
        while bytes > 0 {
            let piece = self.piece(bytes).await?;
            if piece.is_empty() {
                return Err(REFUSED);
            }
            bytes -= piece.len() as u64;
            out.write(&piece).await?;
        }
        Ok(())
    }

    /// Reads an Exif part of this length, and gives how to turn the picture if it needs that.
    async fn orientation(&mut self, bytes: u64) -> Result<Option<u8>, Error> {
        let start = self.need(bytes.min(MOST_EXIF) as usize).await?;
        self.skip(bytes - start.len() as u64).await?;
        Ok(turned(&start))
    }
}

/// The file as it is stored.
struct Out {
    file: BufWriter<File>,
    size: u64,
}

impl Out {
    async fn write(&mut self, bytes: &[u8]) -> Result<(), Error> {
        self.file.write_all(bytes).await?;
        self.size += bytes.len() as u64;
        Ok(())
    }

    /// Writes over what is there already.
    async fn patch(&mut self, at: u64, bytes: &[u8]) -> Result<(), Error> {
        self.file.seek(SeekFrom::Start(at)).await?;
        self.file.write_all(bytes).await?;
        self.file.seek(SeekFrom::Start(self.size)).await?;
        Ok(())
    }
}

/// Stores a file, and gives what it is and how many bytes it has now. Refuses
/// anything that isn't a [`Media`], or is broken.
pub async fn store(upload: &mut Upload, file: File) -> Result<(Media, u64), Error> {
    upload.hold(Media::HEAD).await?;
    let media = Media::of(&upload.held).ok_or(REFUSED)?;
    let mut out = Out {
        file: BufWriter::with_capacity(64 * 1024, file),
        size: 0,
    };
    match media {
        Media::Pdf => pdf(upload, &mut out).await?,
        Media::Jpeg => jpeg(upload, &mut out).await?,
        Media::Png => png(upload, &mut out).await?,
        Media::Webp => webp(upload, &mut out).await?,
    }
    out.file.flush().await?;
    // Not only in memory, once the database says it is there.
    out.file.get_ref().sync_all().await?;
    Ok((media, out.size))
}

async fn pdf(upload: &mut Upload, out: &mut Out) -> Result<(), Error> {
    loop {
        let piece = upload.piece(u64::MAX).await?;
        if piece.is_empty() {
            return Ok(());
        }
        out.write(&piece).await?;
    }
}

const EXIF: &[u8] = b"Exif\0\0";

/// How an Exif part says to turn the picture, or none if it is upright already.
fn turned(exif: &[u8]) -> Option<u8> {
    let exif = exif.strip_prefix(EXIF).unwrap_or(exif);
    let orientation = Orientation::from_exif_chunk(exif)?.to_exif();
    (orientation != 1).then_some(orientation)
}

/// An Exif part that says how to turn the picture, and nothing else.
fn only_turned(orientation: u8) -> [u8; 26] {
    let mut exif = *b"MM\0\x2A\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\0\0\0\0\0\0\0";
    exif[19] = orientation;
    exif
}

/// A JPEG is a row of segments, each with a marker. The pixels follow the start
/// of a scan without a length, and more segments and scans can follow them.
async fn jpeg(upload: &mut Upload, out: &mut Out) -> Result<(), Error> {
    const END: u8 = 0xD9;
    out.write(&upload.need(2).await?).await?;
    let mut next = None;
    let (mut scans, mut oriented) = (false, false);
    loop {
        let marker = match next.take() {
            Some(marker) => marker,
            None => marker(upload).await?,
        };
        match marker {
            END if scans => return out.write(&[0xFF, END]).await,
            END => return Err(REFUSED),
            // These have nothing to them, and no place outside a scan.
            0x01 | 0xD0..=0xD8 => continue,
            _ => {}
        }
        let length = upload.need(2).await?;
        let length = usize::from(u16::from_be_bytes([length[0], length[1]]));
        let segment = upload.need(length.checked_sub(2).ok_or(REFUSED)?).await?;
        match marker {
            // Sizes, tables and scans.
            0xC0..=0xCF | 0xDA..=0xDF => put_segment(out, marker, &segment).await?,
            // What it is, without the small picture that can follow.
            0xE0 if segment.starts_with(b"JFIF\0") && segment.len() >= 14 => {
                put_segment(out, marker, &[&segment[..12], &[0, 0]].concat()).await?;
            }
            0xE1 if segment.starts_with(EXIF) && !oriented => {
                oriented = true;
                if let Some(orientation) = turned(&segment) {
                    put_segment(out, marker, &[EXIF, &only_turned(orientation)].concat()).await?;
                }
            }
            0xE2 if segment.starts_with(b"ICC_PROFILE\0") => put_segment(out, marker, &segment).await?,
            // How its colors are stored.
            0xEE if segment.starts_with(b"Adobe") && segment.len() >= 12 => {
                put_segment(out, marker, &segment[..12]).await?;
            }
            _ => {}
        }
        if marker == 0xDA {
            scans = true;
            next = scan(upload, out).await?;
            if next.is_none() {
                return Ok(());
            }
        }
    }
}

async fn put_segment(out: &mut Out, marker: u8, segment: &[u8]) -> Result<(), Error> {
    let [high, low] = (segment.len() as u16 + 2).to_be_bytes();
    out.write(&[0xFF, marker, high, low]).await?;
    out.write(segment).await
}

/// The next marker. Programs that show a JPEG pass over anything in front of it.
async fn marker(upload: &mut Upload) -> Result<u8, Error> {
    let mut marked = false;
    loop {
        match upload.need(1).await?[0] {
            0xFF => marked = true,
            0 => marked = false,
            marker if marked => return Ok(marker),
            _ => {}
        }
    }
}

/// Copies pixels up to the marker that follows them, and gives that. None if
/// the file just ends, of which a browser shows as much as there is.
async fn scan(upload: &mut Upload, out: &mut Out) -> Result<Option<u8>, Error> {
    let mut marked = false;
    loop {
        let mut piece = upload.piece(u64::MAX).await?;
        if piece.is_empty() {
            return Ok(None);
        }
        while !piece.is_empty() {
            if !marked {
                let pixels = piece.iter().position(|byte| *byte == 0xFF);
                out.write(&piece.split_to(pixels.unwrap_or(piece.len()))).await?;
                if pixels.is_some() {
                    marked = true;
                    piece = piece.slice(1..);
                }
                continue;
            }
            let after = piece.split_to(1)[0];
            match after {
                // A byte that only looks like a marker, or one that belongs to the pixels.
                0 | 0xD0..=0xD7 => {
                    out.write(&[0xFF, after]).await?;
                    marked = false;
                }
                0xFF => {}
                marker => {
                    // Nothing else is held, as the piece was all of it.
                    upload.held = piece;
                    return Ok(Some(marker));
                }
            }
        }
    }
}

/// A PNG is a row of chunks, each with its length, its name and a checksum.
async fn png(upload: &mut Upload, out: &mut Out) -> Result<(), Error> {
    out.write(&upload.need(8).await?).await?;
    let (mut first, mut pixels) = (true, false);
    loop {
        let head = upload.need(8).await?;
        let length = u64::from(u32::from_be_bytes([head[0], head[1], head[2], head[3]]));
        let name = &head[4..];
        if mem::take(&mut first) != (name == b"IHDR") {
            return Err(REFUSED);
        }
        match name {
            b"IHDR" | b"PLTE" | b"IDAT" | b"IEND" | b"tRNS" | b"bKGD" | b"pHYs"
            // Its colors.
            | b"gAMA" | b"cHRM" | b"sRGB" | b"iCCP" | b"sBIT" | b"cICP" | b"mDCV" | b"cLLI"
            // What moves in it.
            | b"acTL" | b"fcTL" | b"fdAT" => {
                out.write(&head).await?;
                upload.copy(length + 4, out).await?;
                pixels |= name == b"IDAT";
                if name == b"IEND" {
                    return if pixels { Ok(()) } else { Err(REFUSED) };
                }
            }
            b"eXIf" => {
                if let Some(orientation) = upload.orientation(length).await? {
                    let chunk = [b"eXIf".as_slice(), &only_turned(orientation)].concat();
                    out.write(&(chunk.len() as u32 - 4).to_be_bytes()).await?;
                    out.write(&chunk).await?;
                    out.write(&checksum(&chunk).to_be_bytes()).await?;
                }
                upload.skip(4).await?;
            }
            _ => upload.skip(length + 4).await?,
        }
    }
}

/// The CRC-32 of a chunk's name and contents.
fn checksum(chunk: &[u8]) -> u32 {
    !chunk.iter().fold(u32::MAX, |sum, byte| {
        (0..8).fold(sum ^ u32::from(*byte), |sum, _| {
            (sum >> 1) ^ if sum & 1 == 1 { 0xEDB8_8320 } else { 0 }
        })
    })
}

/// A chunk of a WebP: its name, and how long it is.
async fn webp_chunk(upload: &mut Upload) -> Result<Option<([u8; 4], u64)>, Error> {
    let head = upload.take(8).await?;
    Ok(head.map(|head| {
        let length = u32::from_le_bytes([head[4], head[5], head[6], head[7]]);
        ([head[0], head[1], head[2], head[3]], u64::from(length))
    }))
}

/// A WebP is a row of chunks in one that says how long it all is. Each has an
/// even length, whatever it says.
async fn webp(upload: &mut Upload, out: &mut Out) -> Result<(), Error> {
    const HAS_EXIF: u8 = 0x08;
    const HAS_XMP: u8 = 0x04;
    let head = upload.need(12).await?;
    out.write(&head).await?;
    let mut left = u64::from(u32::from_le_bytes([head[4], head[5], head[6], head[7]])).saturating_sub(4);
    // Where it says what else there is, and what it says.
    let mut flags = None;
    let mut pixels = false;
    while left >= 8 {
        let Some((name, length)) = webp_chunk(upload).await? else {
            break;
        };
        let padded = length + length % 2;
        left = left.saturating_sub(8 + padded);
        match &name {
            b"VP8X" => {
                let mut chunk = upload.need(10).await?.to_vec();
                upload.skip(padded.checked_sub(10).ok_or(REFUSED)?).await?;
                chunk[0] &= !(HAS_EXIF | HAS_XMP);
                put_webp_head(out, &name, 10).await?;
                flags = Some((out.size, chunk[0]));
                out.write(&chunk).await?;
            }
            b"VP8 " | b"VP8L" | b"ALPH" | b"ICCP" | b"ANIM" => {
                put_webp_head(out, &name, length).await?;
                upload.copy(length, out).await?;
                pad(upload, out, length).await?;
                pixels |= name.starts_with(b"VP8");
            }
            b"ANMF" => {
                put_webp_head(out, &name, length).await?;
                frame(upload, out, padded).await?;
                pixels = true;
            }
            b"EXIF" => {
                let orientation = upload.orientation(length).await?;
                if left > 0 {
                    upload.skip(length % 2).await?;
                }
                if let (Some(orientation), Some((at, is))) = (orientation, flags) {
                    let exif = only_turned(orientation);
                    put_webp_head(out, &name, exif.len() as u64).await?;
                    out.write(&exif).await?;
                    out.patch(at, &[is | HAS_EXIF]).await?;
                    // Only the first one counts.
                    flags = None;
                }
            }
            _ => upload.skip(if left > 0 { padded } else { length }).await?,
        }
    }
    if !pixels {
        return Err(REFUSED);
    }
    out.patch(4, &(out.size as u32 - 8).to_le_bytes()).await
}

async fn put_webp_head(out: &mut Out, name: &[u8; 4], length: u64) -> Result<(), Error> {
    out.write(name).await?;
    out.write(&(length as u32).to_le_bytes()).await
}

/// The byte after a chunk of an odd length, which some programs forget at the end.
async fn pad(upload: &mut Upload, out: &mut Out, length: u64) -> Result<(), Error> {
    if length % 2 == 1 {
        upload.take(1).await?;
        out.write(&[0]).await?;
    }
    Ok(())
}

/// One picture of a WebP that moves, which has chunks of its own. Its length is
/// written already, so what isn't known becomes zeros.
async fn frame(upload: &mut Upload, out: &mut Out, length: u64) -> Result<(), Error> {
    const HEAD: u64 = 16;
    let mut left = length.checked_sub(HEAD).ok_or(REFUSED)?;
    upload.copy(HEAD, out).await?;
    while left > 0 {
        let (name, length) = webp_chunk(upload).await?.ok_or(REFUSED)?;
        let padded = length + length % 2;
        left = left.checked_sub(8 + padded).ok_or(REFUSED)?;
        put_webp_head(out, &name, length).await?;
        if matches!(&name, b"VP8 " | b"VP8L" | b"ALPH") {
            upload.copy(length, out).await?;
            pad(upload, out, length).await?;
        } else {
            upload.skip(padded).await?;
            for _ in 0..padded {
                out.write(&[0]).await?;
            }
        }
    }
    Ok(())
}
