//! Numbers and dates the way the web app shows them (`frontend/src/lib/format.ts`): Indonesian locale, dd/MM/yyyy.

/// `1234567` becomes `1.234.567` (the id-ID grouping), negative numbers keep their sign.
pub fn format_number(n: i64) -> String {
    let digits = n.unsigned_abs().to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3 + 1);
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(c);
    }
    if n < 0 { format!("-{out}") } else { out }
}

/// `2026-10-23` becomes `23/10/2026`; a UTC timestamp (`2026-11-23T17:30:00.000Z`) becomes the Jakarta date of that moment, like
/// the web `formatDate`. Empty gives `-`; anything else is returned as it came.
pub fn format_date(value: &str) -> String {
    let b = value.as_bytes();
    if value.is_empty() {
        return "-".into();
    }
    if b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return format!("{}/{}/{}", &value[8..10], &value[5..7], &value[0..4]);
    }
    let with_time = format_date_time(value);
    // Only a real timestamp grew a time part; keep the date of it.
    if with_time.len() == 16 && with_time != value { with_time[..10].to_string() } else { value.to_string() }
}

/// The first letters of the first two words of a name, in capitals: `Admin Rust` becomes `AR` (the sidebar avatar).
pub fn initials(name: &str) -> String {
    name.split_whitespace().take(2).filter_map(|w| w.chars().next()).flat_map(char::to_uppercase).collect()
}

/// `1536` (KB) becomes `1.5 MB`, `300` becomes `300 KB`, like the web `formatSize`.
pub fn format_size(kb: i64) -> String {
    if kb >= 1024 { format!("{:.1} MB", kb as f64 / 1024.0) } else { format!("{kb} KB") }
}

/// `2026-10-23` becomes `2026-10`.
pub fn month_key(date: &str) -> &str {
    date.get(..7).unwrap_or(date)
}

/// `2026-11` becomes `November 2026`. The web app writes the month names in English in both languages, so this does too.
pub fn month_label(key: &str) -> String {
    const NAMES: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    match key.split_once('-') {
        Some((y, m)) => m.parse::<usize>().ok().and_then(|m| NAMES.get(m.wrapping_sub(1))).map_or_else(|| key.to_string(), |name| format!("{name} {y}")),
        None => key.to_string(),
    }
}

/// The first day of the month `n` months before today, `YYYY-MM-DD` (the expenses "last 12 months" button).
/// "2026-12" as the short month name of a chart axis: "Dec" or "Des".
pub fn month_short(english: bool, key: &str) -> &str {
    const EN: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const ID: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    let names = if english { EN } else { ID };
    key.get(5..7).and_then(|m| m.parse::<usize>().ok()).and_then(|m| names.get(m.wrapping_sub(1)).copied()).unwrap_or(key)
}

pub fn first_day_months_back(n: i64) -> String {
    let (y, m, _) = parse_date(&today()).unwrap_or((1970, 1, 1));
    let index = y * 12 + (m - 1) - n;
    format!("{:04}-{:02}-01", index.div_euclid(12), index.rem_euclid(12) + 1)
}

// The web app shows every date in Asia/Jakarta, which is UTC+7 all year (no daylight saving), so a fixed offset is exact.
const JAKARTA_SECONDS: i64 = 7 * 3600;

/// (year, month, day) of a day count since 1970-01-01 (Howard Hinnant's civil-from-days).
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = y - i64::from(m <= 2);
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn date_of(unix_seconds: i64) -> String {
    let (y, m, d) = civil_from_days((unix_seconds + JAKARTA_SECONDS).div_euclid(86_400));
    format!("{y:04}-{m:02}-{d:02}")
}

fn now_seconds() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// Today as `YYYY-MM-DD` in Jakarta, like `today()` in the web app.
pub fn today() -> String {
    date_of(now_seconds())
}

/// The date `n` days from today (negative = past), like `daysFromToday` in the web app.
pub fn days_from_today(n: i64) -> String {
    date_of(now_seconds() + n * 86_400)
}

/// Days from `from` to `to` (both `YYYY-MM-DD`), like `dayDiff`; None when either is not a real date.
pub fn day_diff(from: &str, to: &str) -> Option<i64> {
    let (a, b) = (parse_date(from)?, parse_date(to)?);
    Some(days_from_civil(b.0, b.1, b.2) - days_from_civil(a.0, a.1, a.2))
}

fn parse_date(value: &str) -> Option<(i64, i64, i64)> {
    let b = value.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || !b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return None;
    }
    let (y, m, d): (i64, i64, i64) = (value[0..4].parse().ok()?, value[5..7].parse().ok()?, value[8..10].parse().ok()?);
    // A real calendar date: going through the day count and back must give the same date.
    (m >= 1 && d >= 1 && civil_from_days(days_from_civil(y, m, d)) == (y, m, d)).then_some((y, m, d))
}

/// Whether `value` is a real `YYYY-MM-DD` date (the form's check before the server's).
pub fn is_date(value: &str) -> bool {
    parse_date(value).is_some()
}

/// An ISO timestamp (`2026-11-22T17:30:00.000Z`) as `dd/MM/yyyy HH:mm` in Jakarta, like `formatDateTime`.
/// Anything that is not a UTC timestamp is returned as it came.
pub fn format_date_time(value: &str) -> String {
    let b = value.as_bytes();
    let utc = b.len() >= 19 && b[10] == b'T' && value.ends_with('Z');
    let (Some((y, m, d)), true) = (value.get(0..10).and_then(parse_date), utc) else { return if value.is_empty() { "-".into() } else { value.to_string() } };
    let (Ok(h), Ok(min), Ok(s)) = (value[11..13].parse::<i64>(), value[14..16].parse::<i64>(), value[17..19].parse::<i64>()) else { return value.to_string() };
    let seconds = days_from_civil(y, m, d) * 86_400 + h * 3600 + min * 60 + s + JAKARTA_SECONDS;
    let (ly, lm, ld) = civil_from_days(seconds.div_euclid(86_400));
    let in_day = seconds.rem_euclid(86_400);
    format!("{ld:02}/{lm:02}/{ly:04} {:02}:{:02}", in_day / 3600, in_day % 3600 / 60)
}

/// Width of a stock bar, 0 to 1: the minimum sits in the middle, so twice the minimum fills it (web `lib/stock-fill.ts`).
pub fn stock_fill(stock: i64, minimum: i64) -> f32 {
    if stock <= 0 {
        0.0
    } else if minimum <= 0 {
        1.0
    } else {
        (stock as f32 / (2 * minimum) as f32).min(1.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stock_fill_puts_the_minimum_in_the_middle() {
        assert_eq!([stock_fill(0, 10), stock_fill(10, 10), stock_fill(5, 0), stock_fill(99, 10), stock_fill(-1, 10)], [0.0, 0.5, 1.0, 1.0, 0.0]);
    }

    #[test]
    fn groups_thousands_like_id_id() {
        for (n, want) in [(0, "0"), (7, "7"), (999, "999"), (1000, "1.000"), (12_345, "12.345"), (1_234_567, "1.234.567"), (-1500, "-1.500"), (100_000_000, "100.000.000")] {
            assert_eq!(format_number(n), want);
        }
    }

    #[test]
    fn jakarta_dates_and_timestamps() {
        assert_eq!(date_of(0), "1970-01-01");
        assert_eq!(date_of(1_700_000_000), "2023-11-15"); // 2023-11-14T22:13:20Z is already the 15th in Jakarta
        assert_eq!((date_of(1_764_000_000).as_str(), date_of(1_764_010_000).as_str()), ("2025-11-24", "2025-11-25")); // 16:00Z and 18:46Z: the second is past midnight in Jakarta
        assert_eq!(format_date_time("2026-11-22T17:30:00.000Z"), "23/11/2026 00:30");
        assert_eq!(format_date_time("2026-12-31T20:00:00.000Z"), "01/01/2027 03:00");
        assert_eq!((format_date_time(""), format_date_time("nope")), ("-".to_string(), "nope".to_string()));
        assert!(is_date("2026-02-28") && !is_date("2026-02-30") && !is_date("2026-13-01") && !is_date("26-1-1") && is_date("2028-02-29") && !is_date("2027-02-29"));
        assert_eq!((day_diff("2026-11-22", "2026-11-25"), day_diff("2026-12-30", "2027-01-02"), day_diff("x", "2026-01-01")), (Some(3), Some(3), None));
        assert!(is_date(&today()) && is_date(&days_from_today(7)));
        assert_eq!(day_diff(&today(), &days_from_today(7)), Some(7));
    }

    #[test]
    fn initials_read_like_the_web_app() {
        assert_eq!((initials("Admin Rust").as_str(), initials("staf").as_str(), initials("  ani budi  cahyo ").as_str(), initials("").as_str()), ("AR", "S", "AB", ""));
    }

    #[test]
    fn sizes_read_like_the_web_app() {
        assert_eq!((format_size(300).as_str(), format_size(1023).as_str(), format_size(1024).as_str(), format_size(1536).as_str()), ("300 KB", "1023 KB", "1.0 MB", "1.5 MB"));
    }

    #[test]
    fn chart_months_are_short_in_both_languages() {
        assert_eq!((month_short(true, "2026-08"), month_short(false, "2026-08"), month_short(false, "bad"), month_short(true, "2026-00")), ("Aug", "Agu", "bad", "2026-00"));
    }

    #[test]
    fn months_read_like_the_web_app() {
        assert_eq!((month_key("2026-10-23"), month_label("2026-11"), month_label("2027-01"), month_label("bad")), ("2026-10", "November 2026".to_string(), "January 2027".to_string(), "bad".to_string()));
        let (y, m) = (today()[..4].parse::<i64>().unwrap(), today()[5..7].parse::<i64>().unwrap());
        let back = first_day_months_back(11);
        let (by, bm) = (back[..4].parse::<i64>().unwrap(), back[5..7].parse::<i64>().unwrap());
        assert_eq!((y * 12 + m) - (by * 12 + bm), 11, "{back}");
        assert!(back.ends_with("-01") && first_day_months_back(0).ends_with("-01"));
    }

    #[test]
    fn formats_dates_as_day_month_year() {
        assert_eq!(format_date("2026-10-23"), "23/10/2026");
        assert_eq!(format_date(""), "-");
        assert_eq!(format_date("not a date"), "not a date");
        assert_eq!((format_date("2026-11-23T10:58:14.128Z").as_str(), format_date("2026-11-23T20:00:00.000Z").as_str()), ("23/11/2026", "24/11/2026"), "a timestamp shows its Jakarta date");
    }
}
