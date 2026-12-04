//! What to try when the reader gives up on a photo of an EZI label (V13-06), the same two ways as the web app
//! (`frontend/src/lib/qr-rescue.ts`). Both only make new pictures; the reader still checks what it reads.
//!  - `rebuild`: corner squares cut off or hidden are drawn again from the ones that can be seen.
//!  - `deblur`: a guessed blur (out of focus, or the hand moved) is taken back out.
// shortcut: perspective is ignored and only versions 1 and 2 are rebuilt (EZI item codes), extend if codes get longer.

use image::{GrayImage, Luma};
use std::f64::consts::PI;

/// 1 for the dark pixels, split at Otsu's threshold.
fn dark_pixels(g: &GrayImage) -> Vec<bool> {
    let mut hist = [0f64; 256];
    for p in g.as_raw() {
        hist[usize::from(*p)] += 1.0;
    }
    let all = g.as_raw().len() as f64;
    let total: f64 = hist.iter().enumerate().map(|(v, n)| v as f64 * n).sum();
    let (mut count, mut sum, mut best, mut cut) = (0.0, 0.0, 0.0, 127usize);
    for (v, n) in hist.iter().enumerate() {
        count += n;
        sum += v as f64 * n;
        let rest = all - count;
        if count == 0.0 || rest == 0.0 {
            continue;
        }
        let between = count * rest * (sum / count - (total - sum) / rest).powi(2);
        if between > best {
            best = between;
            cut = v;
        }
    }
    g.as_raw().iter().map(|&p| usize::from(p) <= cut).collect()
}

/// The middle of a corner square, and the size of one module there.
#[derive(Clone, Copy)]
struct Corner {
    x: f64,
    y: f64,
    m: f64,
    score: f64,
}

/// Dark squares with a white ring and then a dark ring around them, whole or cut by the edge of the picture.
fn corners(dark: &[bool], w: usize, h: usize) -> Vec<Corner> {
    let mut seen = vec![false; w * h];
    let mut stack = Vec::new();
    let mut out = Vec::new();
    for start in 0..w * h {
        if !dark[start] || seen[start] {
            continue;
        }
        let (mut area, mut x0, mut x1, mut y0, mut y1, mut sx, mut sy) = (0usize, w, 0, h, 0, 0usize, 0usize);
        stack.push(start);
        seen[start] = true;
        while let Some(i) = stack.pop() {
            let (x, y) = (i % w, i / w);
            area += 1;
            sx += x;
            sy += y;
            (x0, x1, y0, y1) = (x0.min(x), x1.max(x), y0.min(y), y1.max(y));
            let near = [(x > 0).then(|| i - 1), (x + 1 < w).then(|| i + 1), i.checked_sub(w), (i + w < w * h).then_some(i + w)];
            for j in near.into_iter().flatten() {
                if dark[j] && !seen[j] {
                    seen[j] = true;
                    stack.push(j);
                }
            }
        }
        let (bw, bh) = ((x1 - x0 + 1) as f64, (y1 - y0 + 1) as f64);
        let side = bw.max(bh);
        if area < 30 || bw.min(bh) < side * 0.55 || (area as f64) < bw * bh * 0.65 || side > w.min(h) as f64 / 3.0 {
            continue;
        }
        // The area stays the same when the label is turned; a square cut by the edge keeps its other side whole.
        let (cut_x, cut_y) = (x0 == 0 || x1 == w - 1, y0 == 0 || y1 == h - 1);
        let m = if cut_x { bh / 3.2 } else if cut_y { bw / 3.2 } else { (area as f64).sqrt() / 3.0 };
        let x = if x0 == 0 { x1 as f64 + 0.5 - bh / 2.0 } else if x1 == w - 1 { x0 as f64 - 0.5 + bh / 2.0 } else { sx as f64 / area as f64 };
        let y = if y0 == 0 { y1 as f64 + 0.5 - bw / 2.0 } else if y1 == h - 1 { y0 as f64 - 0.5 + bw / 2.0 } else { sy as f64 / area as f64 };
        let ring = |r: f64, want: bool| {
            let (mut right, mut inside) = (0, 0);
            for (dx, dy) in [(1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)] {
                let (px, py) = ((x + dx * r * m).round(), (y + dy * r * m).round());
                if px < 0.0 || py < 0.0 || px >= w as f64 || py >= h as f64 {
                    continue; // cut off: does not count
                }
                inside += 1;
                right += i32::from(dark[py as usize * w + px as usize] == want);
            }
            if inside < 3 { 0.0 } else { f64::from(right) / f64::from(inside) }
        };
        let score = ring(2.0, false).min(ring(3.0, true));
        if score >= 0.65 {
            out.push(Corner { x, y, m, score });
        }
    }
    out.sort_by(|a: &Corner, b| b.score.total_cmp(&a.score));
    out.truncate(5);
    out
}

/// Top left, top right, bottom left: every choice of three, and the third worked out where only two are seen.
fn triples(c: &[Corner]) -> Vec<[Corner; 3]> {
    let mut out = Vec::new();
    for (i, a) in c.iter().enumerate() {
        for (j, b) in c.iter().enumerate() {
            for (k, d) in c.iter().enumerate() {
                if i != j && i != k && j != k {
                    out.push([*a, *b, *d]);
                }
            }
        }
    }
    for (i, &p) in c.iter().enumerate() {
        for (j, &q) in c.iter().enumerate() {
            if i == j {
                continue;
            }
            let (dx, dy, m) = (q.x - p.x, q.y - p.y, (p.m + q.m) / 2.0);
            let third = |x, y| Corner { x, y, m, score: 0.0 };
            out.push([p, q, third(p.x - dy, p.y + dx)]); // p top left, q to its right
            out.push([p, third(p.x + dy, p.y - dx), q]); // p top left, q below it
            out.push([third(p.x + (dx + dy) / 2.0, p.y + (dy - dx) / 2.0), p, q]); // p top right, q bottom left
        }
    }
    out
}

/// The label drawn again, flat and clean: modules sampled from the photo, fixed patterns drawn as they must be.
fn draw(dark: &[bool], w: usize, h: usize, [tl, tr, bl]: [Corner; 3], n: i64) -> GrayImage {
    const QUIET: u32 = 4;
    const PX: u32 = 6;
    let size = (n as u32 + 2 * QUIET) * PX;
    let mut sheet = GrayImage::from_pixel(size, size, Luma([255]));
    for r in 0..n {
        for c in 0..n {
            let (u, v) = ((c - 3) as f64 / (n - 7) as f64, (r - 3) as f64 / (n - 7) as f64);
            let x = (tl.x + u * (tr.x - tl.x) + v * (bl.x - tl.x)).round();
            let y = (tl.y + u * (tr.y - tl.y) + v * (bl.y - tl.y)).round();
            let mut on = x >= 0.0 && y >= 0.0 && x < w as f64 && y < h as f64 && dark[y as usize * w + x as usize];
            for (cx, cy) in [(0, 0), (n - 7, 0), (0, n - 7)] {
                // the square and the white line around it
                if (cx - 1..=cx + 7).contains(&c) && (cy - 1..=cy + 7).contains(&r) {
                    let ring = (c - cx - 3).abs().max((r - cy - 3).abs());
                    on = ring <= 1 || ring == 3;
                }
            }
            if (r == 6 && c > 7 && c < n - 8) || (c == 6 && r > 7 && r < n - 8) {
                on = (r + c) % 2 == 0; // timing lines
            }
            if on {
                for yy in 0..PX {
                    for xx in 0..PX {
                        sheet.put_pixel((c as u32 + QUIET) * PX + xx, (r as u32 + QUIET) * PX + yy, Luma([0]));
                    }
                }
            }
        }
    }
    sheet
}

/// Clean redrawings of the label for each believable placing of its corner squares; most pictures give none.
pub fn rebuild(image: &GrayImage) -> Vec<GrayImage> {
    let (w, h) = (image.width() as usize, image.height() as usize);
    let dark = dark_pixels(image);
    let mut out = Vec::new();
    for t in triples(&corners(&dark, w, h)) {
        let [tl, tr, bl] = t;
        let (ax, ay, bx, by) = (tr.x - tl.x, tr.y - tl.y, bl.x - tl.x, bl.y - tl.y);
        let (a, b, m) = (ax.hypot(ay), bx.hypot(by), (tl.m + tr.m + bl.m) / 3.0);
        // Two sides of equal length at a right angle, turning the right way.
        if ax * by - ay * bx <= 0.0 || (a - b).abs() > 0.15 * a || (ax * bx + ay * by).abs() > 0.2 * a * b {
            continue;
        }
        for n in [21i64, 25] {
            if ((a + b) / 2.0 / m - (n - 7) as f64).abs() <= (n - 7) as f64 * 0.18 {
                out.push(draw(&dark, w, h, t, n));
            }
            if out.len() == 24 {
                return out;
            }
        }
    }
    out
}

/// In-place radix-2 FFT.
fn fft(re: &mut [f64], im: &mut [f64], inverse: bool) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let angle = 2.0 * PI / len as f64 * if inverse { 1.0 } else { -1.0 };
        let (wi, wr) = angle.sin_cos();
        for i in (0..n).step_by(len) {
            let (mut cr, mut ci) = (1.0, 0.0);
            for k in 0..len / 2 {
                let (p, q) = (i + k, i + k + len / 2);
                let (tr, ti) = (re[q] * cr - im[q] * ci, re[q] * ci + im[q] * cr);
                re[q] = re[p] - tr;
                im[q] = im[p] - ti;
                re[p] += tr;
                im[p] += ti;
                (cr, ci) = (cr * wr - ci * wi, cr * wi + ci * wr);
            }
        }
        len <<= 1;
    }
}

/// FFT of a square n by n picture: rows, then columns.
fn fft2(re: &mut [f64], im: &mut [f64], n: usize, inverse: bool) {
    for (r, i) in re.chunks_mut(n).zip(im.chunks_mut(n)) {
        fft(r, i, inverse);
    }
    let (mut r, mut i) = (vec![0.0; n], vec![0.0; n]);
    for x in 0..n {
        for y in 0..n {
            r[y] = re[y * n + x];
            i[y] = im[y * n + x];
        }
        fft(&mut r, &mut i, inverse);
        for y in 0..n {
            re[y * n + x] = r[y];
            im[y * n + x] = i[y];
        }
    }
}

/// A blur as (x, y, weight) around the pixel.
type Blur = Vec<(i64, i64, f64)>;

fn out_of_focus(sigma: f64) -> Blur {
    let r = (3.0 * sigma).ceil() as i64;
    (-r..=r).flat_map(|y| (-r..=r).map(move |x| (x, y, (-((x * x + y * y) as f64) / (2.0 * sigma * sigma)).exp()))).collect()
}

fn moved(length: i64, angle: f64) -> Blur {
    (0..length)
        .map(|i| {
            let d = i as f64 - (length - 1) as f64 / 2.0;
            // `+ 0.5` then floor rounds halves upwards, as JavaScript does, so both apps guess the same blurs.
            ((d * angle.cos() + 0.5).floor() as i64, (d * angle.sin() + 0.5).floor() as i64, 1.0)
        })
        .collect()
}

/// Which guesses to try.
#[derive(Clone, Copy)]
pub enum Kind {
    Soft,
    Shake,
}

/// The picture with each guessed blur of one kind removed (Wiener filter). The guesses are in pixels of a picture
/// 200 wide.
pub fn deblur(image: &GrayImage, kind: Kind) -> impl Iterator<Item = GrayImage> {
    // How much to trust the photo's noise (smaller sharpens harder), and the blurs.
    let (noise, blurs): (f64, Vec<Blur>) = match kind {
        Kind::Soft => (0.001, [1.5, 2.2, 2.8, 3.5, 4.5].map(out_of_focus).into()),
        Kind::Shake => (0.01, [5, 7, 9, 11, 13].iter().flat_map(|&l| (0..12).map(move |i| moved(l, f64::from(i) * PI / 12.0))).collect()),
    };
    let (w, h) = (image.width() as usize, image.height() as usize);
    let n = (w.max(h) * 6).div_ceil(5).next_power_of_two();
    let (left, top) = ((n - w) / 2, (n - h) / 2);
    // The edge pixels are carried outwards, so the border of the picture does not ring.
    let mut re: Vec<f64> = (0..n * n)
        .map(|i| {
            let x = (i % n).saturating_sub(left).min(w - 1);
            let y = (i / n).saturating_sub(top).min(h - 1);
            f64::from(image.get_pixel(x as u32, y as u32).0[0])
        })
        .collect();
    let mut im = vec![0.0; n * n];
    fft2(&mut re, &mut im, n, false);
    blurs.into_iter().map(move |blur| {
        let (mut hr, mut hi) = (vec![0.0; n * n], vec![0.0; n * n]);
        let total: f64 = blur.iter().map(|p| p.2).sum();
        for (x, y, weight) in blur {
            hr[y.rem_euclid(n as i64) as usize * n + x.rem_euclid(n as i64) as usize] += weight / total;
        }
        fft2(&mut hr, &mut hi, n, false);
        for i in 0..n * n {
            let d = hr[i] * hr[i] + hi[i] * hi[i] + noise;
            let r = (re[i] * hr[i] + im[i] * hi[i]) / d;
            hi[i] = (im[i] * hr[i] - re[i] * hi[i]) / d;
            hr[i] = r;
        }
        fft2(&mut hr, &mut hi, n, true);
        GrayImage::from_fn(w as u32, h as u32, |x, y| {
            let v = hr[(y as usize + top) * n + x as usize + left] / (n * n) as f64;
            Luma([v.round().clamp(0.0, 255.0) as u8])
        })
    })
}
