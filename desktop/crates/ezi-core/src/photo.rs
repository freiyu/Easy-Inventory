//! Makes a chosen picture fit what the server accepts (JPEG, PNG or WebP up to 2 MB) before it is sent.
//! The server checks the same rules again (`backend/src/services/photos.ts`).

use crate::api::Lang;
use crate::i18n::strings;

/// 2 MB, as on the server and in the web app (`PHOTO_MAX_BYTES`).
pub const PHOTO_MAX_BYTES: usize = 2 * 1024 * 1024;

/// [longer side, JPEG quality], tried until the result fits (the web app's steps).
const STEPS: [(u32, u8); 3] = [(1600, 85), (1600, 70), (1000, 70)];

fn sniff(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        Some("image/png")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// The picture ready to upload with its content type, or the message to show. A picture that already fits is sent
/// as it is; a larger one, or another format that can be opened, becomes a JPEG that fits.
pub fn prepare(lang: Lang, bytes: Vec<u8>) -> Result<(Vec<u8>, &'static str), String> {
    let s = strings(lang);
    if bytes.is_empty() {
        return Err(s.errors_photo_empty.to_string());
    }
    if let Some(kind) = sniff(&bytes).filter(|_| bytes.len() <= PHOTO_MAX_BYTES) {
        return Ok((bytes, kind));
    }
    let img = open(&bytes).ok_or_else(|| s.items_photo_unusable.to_string())?;
    for (side, quality) in STEPS {
        let small = if img.width() > side || img.height() > side { img.thumbnail(side, side) } else { img.clone() };
        let mut out = Vec::new();
        let jpeg = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality);
        if on_white(&small).write_with_encoder(jpeg).is_ok() && out.len() <= PHOTO_MAX_BYTES {
            return Ok((out, "image/jpeg"));
        }
    }
    Err(s.errors_photo_too_big.to_string())
}

/// 5 MB, as on the server (`ATTACHMENT_MAX_BYTES`).
pub const ATTACHMENT_MAX_BYTES: usize = 5 * 1024 * 1024;

/// A receipt ready to upload. A file within the limit goes as it is (the server checks its type); a larger photo is made
/// smaller, and anything that cannot be (a PDF) is refused as too big, as in the web app.
pub fn attachment(lang: Lang, bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    if bytes.len() <= ATTACHMENT_MAX_BYTES {
        return Ok(bytes);
    }
    prepare(lang, bytes).map(|(small, _)| small).map_err(|_| strings(lang).errors_attachment_too_big.to_string())
}

/// Far above any phone camera; a file declaring more would only exhaust memory.
const MAX_PIXELS: u64 = 120_000_000;

/// Decodes the picture the way a camera meant it to be seen (phone photos carry their rotation as a tag).
pub(crate) fn open(bytes: &[u8]) -> Option<image::DynamicImage> {
    use image::ImageDecoder;
    let mut decoder = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().ok()?.into_decoder().ok()?;
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return None;
    }
    let turned = decoder.orientation().ok();
    let mut img = image::DynamicImage::from_decoder(decoder).ok()?;
    if let Some(o) = turned {
        img.apply_orientation(o);
    }
    Some(img)
}

/// JPEG has no transparency: see-through parts become white, as in the web app.
fn on_white(img: &image::DynamicImage) -> image::RgbImage {
    let src = img.to_rgba8();
    image::RgbImage::from_fn(src.width(), src.height(), |x, y| {
        let [r, g, b, a] = src.get_pixel(x, y).0;
        let mix = |c: u8| ((u16::from(c) * u16::from(a) + 255 * (255 - u16::from(a))) / 255) as u8;
        image::Rgb([mix(r), mix(g), mix(b)])
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(format: image::ImageFormat, width: u32, height: u32) -> Vec<u8> {
        // Noise does not compress, so a large PNG really is over the limit.
        let mut seed = 1u32;
        let img = image::RgbImage::from_fn(width, height, |_, _| {
            seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            image::Rgb([(seed >> 24) as u8, (seed >> 16) as u8, (seed >> 8) as u8])
        });
        let mut out = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img).write_to(&mut out, format).unwrap();
        out.into_inner()
    }

    #[test]
    fn an_attachment_within_the_limit_goes_as_it_is_and_a_larger_photo_shrinks() {
        let pdf = b"%PDF-1.4 test".to_vec();
        assert_eq!(attachment(Lang::En, pdf.clone()), Ok(pdf));
        let photo = picture(image::ImageFormat::Png, 2400, 1200);
        assert!(photo.len() > ATTACHMENT_MAX_BYTES);
        assert!(attachment(Lang::En, photo).unwrap().starts_with(&[0xff, 0xd8, 0xff]));
        let mut big_pdf = b"%PDF-".to_vec();
        big_pdf.resize(ATTACHMENT_MAX_BYTES + 1, b' ');
        assert_eq!(attachment(Lang::En, big_pdf), Err(strings(Lang::En).errors_attachment_too_big.to_string()));
    }

    #[test]
    fn keeps_a_picture_that_already_fits_naming_its_type_by_content() {
        let png = picture(image::ImageFormat::Png, 8, 8);
        assert_eq!(prepare(Lang::En, png.clone()), Ok((png, "image/png")));
    }

    #[test]
    fn makes_a_large_photo_or_another_format_fit_as_jpeg() {
        let big = picture(image::ImageFormat::Png, 2400, 1200);
        assert!(big.len() > PHOTO_MAX_BYTES);
        for input in [big, picture(image::ImageFormat::Gif, 8, 8)] {
            let (out, kind) = prepare(Lang::En, input).unwrap();
            assert_eq!(kind, "image/jpeg");
            assert!(out.len() <= PHOTO_MAX_BYTES && out.starts_with(&[0xff, 0xd8, 0xff]));
            let back = image::load_from_memory(&out).unwrap();
            assert!(back.width() <= 1600 && back.height() <= 1600);
        }
    }

    #[test]
    fn refuses_a_small_file_that_declares_an_enormous_picture() {
        // A 1 x 1 GIF frame on a 12000 x 12000 canvas: a few bytes that would decode into hundreds of megabytes.
        let mut gif = b"GIF89a".to_vec();
        gif.extend([0xe0, 0x2e, 0xe0, 0x2e, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]);
        gif.extend([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b]);
        assert_eq!(prepare(Lang::En, gif), Err("This picture cannot be used. Choose another one, such as a JPG or PNG.".into()));
    }

    #[test]
    fn refuses_what_is_not_a_picture_with_the_web_messages() {
        assert_eq!(prepare(Lang::En, b"<script>.jpg".to_vec()), Err("This picture cannot be used. Choose another one, such as a JPG or PNG.".into()));
        assert_eq!(prepare(Lang::Id, Vec::new()), Err("Pilih file foto.".into()));
    }
}
