//! The colour tokens of the web app (Kanagawa Lotus for light, Dragon for dark), defined once for the desktop client.
//! A test reads `frontend/src/app/globals.css` and fails when a value here differs, so the two cannot drift apart.
//! Sizes (sidebar width, row height, text sizes) follow `docs/DESIGN.md` and are the constants at the bottom.

/// An sRGB colour.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rgb(pub u8, pub u8, pub u8);

impl Rgb {
    /// `#rrggbb` (the `#` is required).
    pub fn from_hex(s: &str) -> Option<Rgb> {
        let h = s.strip_prefix('#')?;
        if h.len() != 6 || !h.is_ascii() {
            return None;
        }
        let n = u32::from_str_radix(h, 16).ok()?;
        Some(Rgb((n >> 16) as u8, (n >> 8) as u8, n as u8))
    }

    /// `0xRRGGBB`, the form UI toolkits take.
    pub fn as_u32(self) -> u32 {
        (u32::from(self.0) << 16) | (u32::from(self.1) << 8) | u32::from(self.2)
    }

    /// WCAG relative luminance.
    pub fn luminance(self) -> f64 {
        let lin = |c: u8| {
            let c = f64::from(c) / 255.0;
            if c <= 0.03928 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
        };
        0.2126 * lin(self.0) + 0.7152 * lin(self.1) + 0.0722 * lin(self.2)
    }
}

/// WCAG contrast ratio between two colours, from 1.0 to 21.0.
pub fn contrast(a: Rgb, b: Rgb) -> f64 {
    let (la, lb) = (a.luminance(), b.luminance());
    let (hi, lo) = if la >= lb { (la, lb) } else { (lb, la) };
    (hi + 0.05) / (lo + 0.05)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Light,
    Dark,
}

macro_rules! tokens {
    ($($variant:ident => $css:literal, $light:literal, $dark:literal;)*) => {
        /// One colour token. `css_name` is the CSS variable of the web app without the leading `--`.
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        pub enum Token { $($variant,)* }

        impl Token {
            pub const ALL: &'static [Token] = &[$(Token::$variant,)*];
            pub fn css_name(self) -> &'static str {
                match self { $(Token::$variant => $css,)* }
            }
            fn hex(self, mode: Mode) -> &'static str {
                match (self, mode) { $((Token::$variant, Mode::Light) => $light, (Token::$variant, Mode::Dark) => $dark,)* }
            }
        }
    };
}

tokens! {
    Background => "background", "#e9e7de", "#181616";
    Foreground => "foreground", "#545464", "#c5c9c5";
    Heading => "heading", "#43436c", "#dcd7ba";
    Card => "card", "#f4f2ec", "#1d1c19";
    CardForeground => "card-foreground", "#545464", "#c5c9c5";
    Popover => "popover", "#f4f2ec", "#1d1c19";
    PopoverForeground => "popover-foreground", "#545464", "#c5c9c5";
    Primary => "primary", "#4d699b", "#7e9cd8";
    PrimaryForeground => "primary-foreground", "#ffffff", "#181616";
    PrimaryHover => "primary-hover", "#445c88", "#8ba7dc";
    Link => "link", "#405781", "#7e9cd8";
    Secondary => "secondary", "#dfddd2", "#282727";
    SecondaryForeground => "secondary-foreground", "#545464", "#c5c9c5";
    Muted => "muted", "#dfddd2", "#282727";
    MutedForeground => "muted-foreground", "#605e52", "#a6a69c";
    Accent => "accent", "#dfddd2", "#282727";
    AccentForeground => "accent-foreground", "#545464", "#c5c9c5";
    Destructive => "destructive", "#98313f", "#ff5d62";
    DestructiveForeground => "destructive-foreground", "#ffffff", "#181616";
    DestructiveHover => "destructive-hover", "#872c38", "#ff7378";
    DestructiveActive => "destructive-active", "#772631", "#ff898d";
    Border => "border", "#d3d1c4", "#393836";
    Input => "input", "#83827a", "#625e5a";
    Ring => "ring", "#4d699b", "#7e9cd8";
    Ghost => "ghost", "#b9b7aa", "#4a4846";
    SuccessSoft => "success-soft", "#d3d8c4", "#232b1d";
    SuccessIcon => "success-icon", "#4d5f36", "#98bb6c";
    WarningSoft => "warning-soft", "#eedcb1", "#33291a";
    WarningIcon => "warning-icon", "#7c5500", "#e6c384";
    DangerSoft => "danger-soft", "#ebcecd", "#3a2326";
    DangerIcon => "danger-icon", "#98313f", "#ff5d62";
    InfoSoft => "info-soft", "#d3d7dc", "#1e2433";
    InfoIcon => "info-icon", "#405781", "#7e9cd8";
    Violet => "violet", "#624c83", "#957fb8";
    VioletSoft => "violet-soft", "#dad3e3", "#2a2433";
    FillSafe => "fill-safe", "#6f894e", "#98bb6c";
    FillLow => "fill-low", "#de9800", "#e6c384";
    FillOut => "fill-out", "#c84053", "#ff5d62";
    BoxRight => "box-right", "#5b6f42", "#758f52";
    Hero => "hero", "#3d3d66", "#1e2433";
    HeroForeground => "hero-foreground", "#faf8f1", "#dcd7ba";
    HeroMuted => "hero-muted", "#c9c7dd", "#a6a69c";
    SegSafe => "seg-safe", "#98bb6c", "#98bb6c";
    SegLow => "seg-low", "#e6c384", "#e6c384";
    SegOut => "seg-out", "#ff5d62", "#ff5d62";
    QrBg => "qr-bg", "#f8f6ef", "#f8f6ef";
    QrModule => "qr-module", "#1f1f28", "#1f1f28";
    Sidebar => "sidebar", "#e9e7de", "#181616";
    SidebarForeground => "sidebar-foreground", "#545464", "#c5c9c5";
    SidebarActive => "sidebar-active", "#d3d8c4", "#232b1d";
    SidebarActiveIcon => "sidebar-active-icon", "#4d5f36", "#98bb6c";
    SidebarBorder => "sidebar-border", "#d3d1c4", "#393836";
}

/// The colours of one mode.
#[derive(Clone, Copy, Debug)]
pub struct Palette {
    mode: Mode,
}

impl Palette {
    pub const LIGHT: Palette = Palette { mode: Mode::Light };
    pub const DARK: Palette = Palette { mode: Mode::Dark };

    pub fn of(mode: Mode) -> Palette {
        Palette { mode }
    }
    pub fn mode(&self) -> Mode {
        self.mode
    }
    pub fn color(&self, token: Token) -> Rgb {
        Rgb::from_hex(token.hex(self.mode)).expect("token table holds valid #rrggbb values")
    }
    /// The scrim behind dialogs: foreground at 30% in light, sidebar at 70% in dark (as in the web app).
    pub fn overlay(&self) -> (Rgb, f32) {
        match self.mode {
            Mode::Light => (self.color(Token::Foreground), 0.30),
            Mode::Dark => (self.color(Token::Sidebar), 0.70),
        }
    }
}

// Sizes in logical pixels, from `docs/DESIGN.md` and the layout tokens of globals.css.
pub const SIDEBAR_WIDTH: f32 = 248.0;
pub const CONTENT_MAX: f32 = 1112.0;
pub const TABLE_ROW_HEIGHT: f32 = 72.0;
pub const TABLE_HEADER_HEIGHT: f32 = 40.0;
pub const CONTROL_HEIGHT: f32 = 44.0;
pub const INPUT_HEIGHT: f32 = 48.0;
pub const NAV_ITEM_HEIGHT: f32 = 44.0;
pub const NAV_GROUP_HEIGHT: f32 = 24.0;
pub const TEXT_TITLE: f32 = 38.0;
pub const TEXT_SECTION: f32 = 20.0;
pub const TEXT_HERO: f32 = 82.0;
pub const TEXT_BIG: f32 = 56.0;
pub const TEXT_KPI: f32 = 34.0;
pub const TEXT_BODY: f32 = 15.0;
pub const TEXT_LABEL: f32 = 14.0;
pub const TEXT_TABLE: f32 = 14.0;
pub const TEXT_META: f32 = 13.0;
pub const RADIUS: f32 = 12.0;
pub const RADIUS_CARD: f32 = 28.0;
/// Rounded corners between the control (12) and the panel (28): inputs, small blocks, the sign-in art panel.
pub const RADIUS_INPUT: f32 = 14.0;
pub const RADIUS_BLOCK: f32 = 20.0;
pub const RADIUS_ART: f32 = 32.0;
/// Page spacing (`--panel-gap`, `--page-x`, `--page-top`) and the padding inside a panel.
pub const PANEL_GAP: f32 = 20.0;
pub const PAGE_X: f32 = 40.0;
pub const PAGE_TOP: f32 = 36.0;
pub const CARD_PADDING: f32 = 28.0;
/// Line icons, and the squares they sit in.
pub const ICON_SMALL: f32 = 16.0;
pub const ICON: f32 = 18.0;
pub const ICON_LARGE: f32 = 26.0;
pub const TILE_SMALL: f32 = 36.0;
pub const TILE: f32 = 40.0;
pub const TILE_LARGE: f32 = 56.0;
/// The stock panel: its ribbon and the dot beside each statistic.
pub const RIBBON_HEIGHT: f32 = 22.0;
pub const RIBBON_MIN: f32 = 12.0;
pub const DOT: f32 = 10.0;
/// The stock bar: its box, the track, the minimum mark and the widest it gets.
pub const STOCK_BAR_BOX: f32 = 16.0;
pub const STOCK_BAR_TRACK: f32 = 8.0;
pub const STOCK_BAR_MARK: f32 = 2.0;
pub const STOCK_BAR_WIDTH: f32 = 160.0;
pub const LOGO_RADIUS: f32 = 10.0;
/// Columns of the dashboard tables.
pub const COL_CATEGORY: f32 = 170.0;
pub const COL_STOCK_BAR: f32 = 290.0;
pub const COL_STATUS: f32 = 180.0;
/// Fits the longest loan or purchase badge ("Menunggu persetujuan") with its icon.
pub const COL_STATUS_WIDE: f32 = 220.0;
pub const COL_PERSON: f32 = 220.0;
pub const COL_NUMBER: f32 = 160.0;
pub const COL_DATE_SHORT: f32 = 120.0;
/// "Opening stock" and "Stok awal" without cutting the heading.
pub const COL_STOCK_OPENING: f32 = 120.0;
pub const COL_DATE: f32 = 180.0;
pub const AMOUNT_WIDTH: f32 = 100.0;
pub const COL_MINIMUM: f32 = 100.0;
/// The sign-in screens: the art panel's share of the window, its picture, and the form.
pub const AUTH_ART_SHARE: f32 = 0.53;
pub const AUTH_ART_MIN_WINDOW: f32 = 1024.0;
pub const AUTH_FORM_WIDTH: f32 = 400.0;
pub const AUTH_INPUT_HEIGHT: f32 = 52.0;
pub const BOXES_WIDTH: f32 = 378.0;
pub const BOXES_HEIGHT: f32 = 402.0;
pub const BOXES_EDGE: f32 = 4.0;
/// The bundled fonts (`ezi-app/assets/fonts`): the interface, and item codes and reference numbers.
pub const FONT_SANS: &str = "Plus Jakarta Sans";
pub const FONT_MONO: &str = "JetBrains Mono";

/// A QR code is always dark modules on a light field, in both themes: phone cameras need that contrast.
pub const QR_INK: Rgb = Rgb(0, 0, 0);
pub const QR_PAPER: Rgb = Rgb(255, 255, 255);
/// Widths of the list filters (search box, category and subcategory, stock status, record status) and of the side cards of a detail page.
pub const FILTER_SEARCH_WIDTH: f32 = 210.0;
pub const FILTER_SELECT_WIDTH: f32 = 160.0;
pub const FILTER_STOCK_WIDTH: f32 = 180.0;
pub const FILTER_STATUS_WIDTH: f32 = 150.0;
pub const SIDE_CARD_WIDTH: f32 = 280.0;
/// Widest a form may be: about 65 characters of text (PRD_REDESIGN.md 10.2).
pub const FORM_MAX_WIDTH: f32 = 560.0;
/// A form with two fields side by side.
pub const FORM_WIDE_WIDTH: f32 = 900.0;
/// The columns of an item line (`LinesEditor`): quantity, unit price, and the gap that lines the remove button up with the inputs.
pub const LINE_QUANTITY_WIDTH: f32 = 130.0;
pub const LINE_PRICE_WIDTH: f32 = 150.0;
pub const LINE_REMOVE_OFFSET: f32 = 28.0;
/// The dot of a step on a progress card.
pub const STEP_DOT: f32 = 20.0;
/// Side of the square photo of an item.
pub const PHOTO_SIZE: f32 = 144.0;

/// Tallest bar of the trends chart, and the height of a bar in the top list.
pub const CHART_PLOT_HEIGHT: f32 = 160.0;
pub const CHART_BAR_HEIGHT: f32 = 12.0;
/// The condition choice of a returned unit: wide enough for "Belum kembali".
pub const RETURN_CHOICE_WIDTH: f32 = 190.0;
/// The unit picker scrolls past this height (the web's `max-h-52`).
pub const UNIT_LIST_HEIGHT: f32 = 208.0;

// Spacing scale (Tailwind's, as the web app uses it): 1 = 4 px.
pub const SPACE_HALF: f32 = 2.0;
pub const SPACE_1: f32 = 4.0;
pub const SPACE_1_5: f32 = 6.0;
pub const SPACE_2: f32 = 8.0;
pub const SPACE_3: f32 = 12.0;
pub const SPACE_4: f32 = 16.0;
pub const SPACE_6: f32 = 24.0;
pub const SPACE_8: f32 = 32.0;
// Fixed sizes of single widgets.
pub const BADGE_HEIGHT: f32 = 30.0;
pub const TABLE_FOOTER_HEIGHT: f32 = 64.0;
/// The sidebar pictures (`app-shell.tsx`): the logo square and its wordmark, the page icon, the count pill, the user avatar.
pub const LOGO_SIZE: f32 = 36.0;
pub const LOGO_SIZE_LG: f32 = 40.0;
pub const TEXT_LOGO_LG: f32 = 24.0;
pub const LOGO_GAP: f32 = 10.0;
pub const TEXT_LOGO: f32 = 20.0;
pub const NAV_ICON: f32 = 20.0;
pub const AVATAR_SIZE: f32 = 40.0;
pub const BADGE_MIN_WIDTH: f32 = 24.0;
pub const COUNT_HEIGHT: f32 = 22.0;
pub const USER_MENU_ITEM: f32 = 44.0;
pub const USER_ROW_HEIGHT: f32 = 64.0;
pub const HAIRLINE: f32 = 1.0;
/// The web `--hero-line` is `--hero-muted` at this opacity.
pub const HERO_LINE_ALPHA: f32 = 0.25;
/// The grey bars of a loading screen (skeleton) and how many.
pub const SKELETON_BAR_HEIGHT: f32 = 14.0;
pub const SKELETON_BARS: usize = 3;
/// How much the skeleton dims at the dimmest point of its pulse.
pub const SKELETON_LOW: f32 = 0.5;
pub const DIALOG_WIDTH: f32 = 480.0;
/// Longest line of running text (about 65 characters at 15 px).
pub const TEXT_MAX_WIDTH: f32 = 480.0;

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::fs;

    /// `--name: value;` lines of every block that starts with `selector {` (globals.css has two `:root` blocks).
    fn css_block(css: &str, selector: &str) -> HashMap<String, String> {
        let marker = format!("\n{selector} {{");
        let mut out = HashMap::new();
        let mut from = 0;
        while let Some(i) = css[from..].find(&marker) {
            let start = from + i;
            let body = &css[start..];
            let end = body[1..].find("\n}").expect("block end") + 1;
            for l in body[..end].lines() {
                if let Some((name, value)) = l.trim().strip_prefix("--").and_then(|l| l.split_once(':')) {
                    out.insert(name.trim().to_string(), value.trim().trim_end_matches(';').trim().to_string());
                }
            }
            from = start + end;
        }
        assert!(!out.is_empty(), "{selector} block not found in globals.css");
        out
    }

    fn globals() -> String {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../frontend/src/app/globals.css");
        fs::read_to_string(path).unwrap_or_else(|e| panic!("cannot read {path}: {e}"))
    }

    #[test]
    fn every_token_equals_the_web_apps_css_variable() {
        let css = globals();
        for (selector, palette) in [(":root", Palette::LIGHT), (".dark", Palette::DARK)] {
            let block = css_block(&css, selector);
            for &t in Token::ALL {
                let want = block.get(t.css_name()).unwrap_or_else(|| panic!("--{} missing in {selector}", t.css_name()));
                assert_eq!(Rgb::from_hex(want), Some(palette.color(t)), "--{} in {selector}", t.css_name());
            }
        }
    }

    #[test]
    fn layout_sizes_equal_the_css_layout_tokens() {
        let block = css_block(&globals(), ":root");
        for (name, value) in [
            ("sidebar-width", SIDEBAR_WIDTH), ("content-max", CONTENT_MAX), ("table-row-height", TABLE_ROW_HEIGHT), ("table-header-height", TABLE_HEADER_HEIGHT),
            ("control-height", CONTROL_HEIGHT), ("input-height", INPUT_HEIGHT), ("badge-height", BADGE_HEIGHT), ("text-hero", TEXT_HERO), ("text-big", TEXT_BIG), ("text-meta", TEXT_META), ("nav-item-height", NAV_ITEM_HEIGHT), ("nav-group-height", NAV_GROUP_HEIGHT), ("text-title", TEXT_TITLE),
            ("text-section", TEXT_SECTION), ("text-kpi", TEXT_KPI), ("text-body", TEXT_BODY), ("text-label", TEXT_LABEL), ("text-table", TEXT_TABLE),
        ] {
            let css = block.get(name).unwrap_or_else(|| panic!("--{name} missing"));
            assert_eq!(css.trim_end_matches("px").parse::<f32>().ok(), Some(value), "--{name}");
        }
    }

    #[test]
    fn contrast_helper_matches_known_values() {
        let (black, white) = (Rgb(0, 0, 0), Rgb(255, 255, 255));
        assert!((contrast(black, white) - 21.0).abs() < 1e-9);
        assert!((contrast(white, white) - 1.0).abs() < 1e-9);
        assert!((contrast(Rgb(0x76, 0x76, 0x76), white) - 4.54).abs() < 0.01); // #767676 on white is the classic AA edge
    }

    #[test]
    fn text_pairs_have_at_least_4_5_to_1_in_both_modes() {
        use Token::*;
        let pairs = [
            (Foreground, Background), (CardForeground, Card), (PopoverForeground, Popover), (PrimaryForeground, Primary), (DestructiveForeground, Destructive),
            (MutedForeground, Background), (MutedForeground, Muted), (SecondaryForeground, Secondary), (AccentForeground, Accent), (Link, Background),
            (SidebarForeground, Sidebar), (SuccessIcon, SuccessSoft), (WarningIcon, WarningSoft), (DangerIcon, DangerSoft), (InfoIcon, InfoSoft),
            (SidebarActiveIcon, SidebarActive), (DangerIcon, Background), (DestructiveHover, Background),
            (Heading, Background), (Heading, Card), (HeroForeground, Hero), (HeroMuted, Hero), (QrModule, QrBg),
        ];
        let mut failures = Vec::new();
        for palette in [Palette::LIGHT, Palette::DARK] {
            for (fg, bg) in pairs {
                let c = contrast(palette.color(fg), palette.color(bg));
                if c < 4.5 {
                    failures.push(format!("{:?} {} on {}: {c:.2}", palette.mode(), fg.css_name(), bg.css_name()));
                }
            }
        }
        assert!(failures.is_empty(), "text pairs below 4.5:1: {failures:#?}");
    }

    #[test]
    fn control_edges_and_focus_ring_have_at_least_3_to_1() {
        let mut failures = Vec::new();
        for palette in [Palette::LIGHT, Palette::DARK] {
            for (edge, bg) in [(Token::Input, Token::Background), (Token::Input, Token::Card), (Token::Ring, Token::Background)] {
                let c = contrast(palette.color(edge), palette.color(bg));
                if c < 3.0 {
                    failures.push(format!("{:?} {} on {}: {c:.2}", palette.mode(), edge.css_name(), bg.css_name()));
                }
            }
        }
        // Known gaps of the 1.3 palette, kept exactly as designed (docs/DESIGN.md "Contrast"); any other failure is new.
        assert_eq!(failures, ["Dark input on background: 2.80", "Dark input on card: 2.65"], "UI edges below 3:1");
    }

    #[test]
    fn hex_parsing_and_u32() {
        assert_eq!(Rgb::from_hex("#f4f2ec"), Some(Rgb(0xf4, 0xf2, 0xec)));
        assert_eq!(Rgb::from_hex("f4f2ec"), None);
        assert_eq!(Rgb::from_hex("#fff"), None);
        assert_eq!(Rgb(0x1f, 0x1f, 0x28).as_u32(), 0x1f1f28);
    }
}
