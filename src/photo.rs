//! Makes a photo anew from what was uploaded, so that only its pixels are
//! kept: where and when it was taken, with what, and whatever else a file can
//! carry, stay behind. What arrives is only ever in memory.

use std::sync::Arc;

use anyhow::Context;
use image::{RgbImage, imageops};
use jpeg_encoder::{ColorType, Encoder, SamplingFactor};
use tokio::{sync::Semaphore, task};
use zune_jpeg::{
    JpegDecoder,
    zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions},
};

use crate::error::Error;

/// The most pixels a photo has on its long side. Pages shrink it to that.
const LONGEST_SIDE: u16 = 2560;
/// The same for the version in lists and in lettering.
const LONGEST_SMALL_SIDE: u16 = 1024;
const QUALITY: u8 = 85;

/// The largest upload, in bytes. A photo of 2560 pixels has 1 to 4 million.
pub const LARGEST_UPLOAD: usize = 10 << 20;

/// A photo without anything but its pixels, in two sizes, as JPEG files.
pub struct Remade {
    pub width: u16,
    pub height: u16,
    pub large: Vec<u8>,
    pub small: Vec<u8>,
}

/// Keeps many photos at once from filling the memory of a household's machine.
/// At the most, four uploads and the pixels of one photo are in it.
pub struct Darkroom {
    /// For whoever reads an upload. Others wait, and so does their browser.
    pub arriving: Semaphore,
    remaking: Arc<Semaphore>,
}

impl Default for Darkroom {
    fn default() -> Self {
        Self {
            arriving: Semaphore::new(4),
            remaking: Arc::new(Semaphore::new(1)),
        }
    }
}

impl Darkroom {
    /// Refuses what isn't a JPEG of at most 2560 pixels on its long side.
    pub async fn remake(&self, upload: Vec<u8>) -> Result<Remade, Error> {
        let turn = self.remaking.clone().acquire_owned().await?;
        task::spawn_blocking(move || {
            let _turn = turn;
            let photo = read(upload)?;
            write(&photo).map_err(Error::Internal)
        })
        .await
        // Something in the file made the decoder give up in the middle.
        .unwrap_or(Err(Error::Invalid))
    }
}

fn read(upload: Vec<u8>) -> Result<RgbImage, Error> {
    // It reads the size first, and takes no memory for one that is too large.
    let options = DecoderOptions::default()
        .set_max_width(LONGEST_SIDE.into())
        .set_max_height(LONGEST_SIDE.into())
        .jpeg_set_out_colorspace(ColorSpace::RGB);
    let mut photo = JpegDecoder::new_with_options(ZCursor::new(upload), options);
    let pixels = photo.decode().map_err(|_| Error::Invalid)?;
    let (width, height) = photo.dimensions().ok_or(Error::Invalid)?;
    RgbImage::from_raw(width as u32, height as u32, pixels).ok_or(Error::Invalid)
}

fn write(photo: &RgbImage) -> anyhow::Result<Remade> {
    let long = photo.width().max(photo.height());
    let small = u32::from(LONGEST_SMALL_SIDE);
    let small = if long > small {
        let shrunk = |side: u32| (side * small).div_ceil(long);
        jpeg(&imageops::thumbnail(
            photo,
            shrunk(photo.width()),
            shrunk(photo.height()),
        ))?
    } else {
        jpeg(photo)?
    };
    Ok(Remade {
        width: photo.width().try_into()?,
        height: photo.height().try_into()?,
        large: jpeg(photo)?,
        small,
    })
}

fn jpeg(photo: &RgbImage) -> anyhow::Result<Vec<u8>> {
    let mut file = Vec::new();
    let mut encoder = Encoder::new(&mut file, QUALITY);
    encoder.set_sampling_factor(SamplingFactor::F_2_2);
    encoder.set_optimized_huffman_tables(true);
    encoder
        .encode(
            photo,
            photo.width().try_into()?,
            photo.height().try_into()?,
            ColorType::Rgb,
        )
        .context("writing a photo")?;
    Ok(file)
}
