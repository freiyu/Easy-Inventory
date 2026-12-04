//! What the encoder draws must scan: the modules are painted into a grey image and read back by an independent decoder.
//! The matrices the web app produces (`frontend/src/lib/qr-golden.json`) are read the same way, which proves the web labels scan.

use ezi_core::qr;
use rxing::{helpers::detect_in_luma, BarcodeFormat};

const CODES: [&str; 6] = ["KTR-ELK-0001", "AUL-ELK-0001", "OFF-FUR-12345", "A", "abc xyz 09 ~", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"];

/// Paints `rows` (true = dark) at `scale` pixels per module with a 4-module quiet zone, and reads them back.
fn read(rows: &[Vec<bool>], scale: usize) -> Option<String> {
    let side = (rows.len() + 8) * scale;
    let mut luma = vec![255u8; side * side];
    for (y, row) in rows.iter().enumerate() {
        for (x, &dark) in row.iter().enumerate() {
            if dark {
                for py in (y + 4) * scale..(y + 5) * scale {
                    luma[py * side + (x + 4) * scale..py * side + (x + 5) * scale].fill(0);
                }
            }
        }
    }
    detect_in_luma(luma, side as u32, side as u32, Some(BarcodeFormat::QR_CODE)).ok().map(|r| r.getText().to_string())
}

fn rows_of(code: &str) -> Vec<Vec<bool>> {
    let m = qr::matrix(code).expect("encodable");
    (0..m.width).map(|y| (0..m.width).map(|x| m.is_dark(x, y)).collect()).collect()
}

#[test]
fn item_codes_scan_back_to_the_same_text() {
    for code in CODES {
        assert_eq!(read(&rows_of(code), 6).as_deref(), Some(code), "{code}");
    }
}

#[test]
fn nothing_to_encode_gives_nothing() {
    assert!(qr::matrix("").is_none());
    assert!(qr::matrix("   ").is_none());
    assert!(qr::png("", 8).is_none());
    assert!(qr::png("  ", 8).is_none());
}

#[test]
fn the_png_file_scans_back_to_the_same_text_and_is_a_valid_png() {
    for code in ["KTR-ELK-0001", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"] {
        let bytes = qr::png(code, 8).expect("encodable");
        assert_eq!(&bytes[..8], &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);
        let mut reader = png::Decoder::new(std::io::Cursor::new(&bytes)).read_info().unwrap();
        let mut luma = vec![0u8; reader.output_buffer_size()];
        let info = reader.next_frame(&mut luma).unwrap();
        assert_eq!((info.color_type, info.bit_depth), (png::ColorType::Grayscale, png::BitDepth::Eight));
        let width = qr::matrix(code).unwrap().width as u32;
        assert_eq!((info.width, info.height), ((width + 8) * 8, (width + 8) * 8), "modules plus the quiet zone");
        let text = detect_in_luma(luma, info.width, info.height, Some(BarcodeFormat::QR_CODE)).map(|r| r.getText().to_string()).ok();
        assert_eq!(text.as_deref(), Some(code));
    }
}

#[test]
fn the_web_golden_matrices_scan() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../frontend/src/lib/qr-golden.json");
    let golden: std::collections::BTreeMap<String, Vec<String>> = serde_json::from_str(&std::fs::read_to_string(path).expect("golden file")).unwrap();
    assert!(golden.len() >= CODES.len());
    for (code, lines) in golden {
        let rows: Vec<Vec<bool>> = lines.iter().map(|l| l.chars().map(|c| c == '1').collect()).collect();
        assert_eq!(read(&rows, 6).as_deref(), Some(code.as_str()), "web QR for {code}");
    }
}

#[test]
fn a_photo_file_of_a_label_is_read_and_other_files_are_told_apart() {
    let png = |image: image::GrayImage| {
        let mut out = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageLuma8(image).write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    };
    let rows = rows_of("KTR-ELK-0001");
    let (scale, side) = (8u32, rows.len() as u32);
    // A label with no quiet zone, in the corner of a bigger grey photo.
    let photo = image::GrayImage::from_fn(900, 700, |x, y| {
        let (cx, cy) = (x.wrapping_sub(60) / scale, y.wrapping_sub(60) / scale);
        let inside = x >= 60 && y >= 60 && cx < side && cy < side;
        let margin = x < 60 + (side + 4) * scale && y < 60 + (side + 4) * scale && x >= 28 && y >= 28;
        image::Luma([if inside && rows[cy as usize][cx as usize] { 0 } else if inside || margin { 255 } else { 150 }])
    });
    assert_eq!(qr::read_photo(&png(photo)), Ok(Some("KTR-ELK-0001".into())));
    assert_eq!(qr::read_photo(&png(image::GrayImage::from_pixel(300, 200, image::Luma([255])))), Ok(None));
    assert_eq!(qr::read_photo(b"not a picture"), Err(()));
}

/// A 900 px "photo" of a label, 20 px per module, symbol about half the frame (the web tests use the same).
fn label_photo(code: &str) -> image::GrayImage {
    let rows = rows_of(code);
    let (side, from) = (rows.len() as u32, 450 - rows.len() as u32 * 10);
    image::GrayImage::from_fn(900, 900, |x, y| {
        let (c, r) = (x.wrapping_sub(from) / 20, y.wrapping_sub(from) / 20);
        let dark = x >= from && y >= from && c < side && r < side && rows[r as usize][c as usize];
        image::Luma([if dark { 40 } else { 225 }])
    })
}

/// Each pixel becomes the weighted average of the pixels at `offsets` around it.
fn smear(g: &image::GrayImage, offsets: &[(i64, i64, f64)]) -> image::GrayImage {
    let total: f64 = offsets.iter().map(|o| o.2).sum();
    image::GrayImage::from_fn(g.width(), g.height(), |x, y| {
        let sum: f64 = offsets.iter().map(|&(dx, dy, w)| {
            let px = (i64::from(x) + dx).clamp(0, i64::from(g.width()) - 1) as u32;
            let py = (i64::from(y) + dy).clamp(0, i64::from(g.height()) - 1) as u32;
            w * f64::from(g.get_pixel(px, py).0[0])
        }).sum();
        image::Luma([(sum / total).round() as u8])
    })
}

fn read_image(image: image::GrayImage) -> Option<String> {
    let mut out = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageLuma8(image).write_to(&mut out, image::ImageFormat::Png).unwrap();
    qr::read_photo(&out.into_inner()).unwrap()
}

#[test]
fn a_label_with_two_columns_cut_off_is_read() {
    let cut = image::imageops::crop_imm(&label_photo("OFF-ELK-0001"), 280, 0, 620, 900).to_image();
    assert_eq!(read_image(cut).as_deref(), Some("OFF-ELK-0001"));
}

#[test]
fn a_soft_photo_of_a_label_is_read() {
    // a lens out of focus: a bell curve (sigma 15 px, 0.75 module), across then down
    let bell = |down: bool| (-37i64..=37).map(|d| {
        let w = (-((d * d) as f64) / 450.0).exp();
        if down { (0, d, w) } else { (d, 0, w) }
    }).collect::<Vec<_>>();
    let soft = smear(&smear(&label_photo("OFF-ELK-0001"), &bell(false)), &bell(true));
    assert_eq!(read_image(soft).as_deref(), Some("OFF-ELK-0001"));
}

#[test]
fn a_shaken_photo_of_a_label_is_read_and_a_busy_picture_without_one_is_not() {
    let down: Vec<_> = (-25i64..25).map(|d| (0, d, 1.0)).collect();
    assert_eq!(read_image(smear(&label_photo("OFF-ELK-0001"), &down)).as_deref(), Some("OFF-ELK-0001"));
    let busy = image::GrayImage::from_fn(900, 900, |x, y| image::Luma([(128.0 + 100.0 * (f64::from(x) / 37.0).sin() * (f64::from(y * 900 + x) / 4111.0).cos()) as u8]));
    assert_eq!(read_image(busy), None);
}
