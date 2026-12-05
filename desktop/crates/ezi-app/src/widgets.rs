//! The widgets every screen reuses: badge, form field, state panel, data table, confirm dialog and toast.
//! Screens must use these and not draw their own, so the app looks the same everywhere.
//! Colours come from `ezi_core::theme` tokens through `state::color`; sizes are the constants of that module.

use std::rc::Rc;
use std::sync::Arc;

use ezi_core::i18n;
use ezi_core::theme::{self, Token};
use gpui_kit::assets::IconName;
use gpui_kit::component::button::*;
use gpui_kit::component::dialog::DialogButtonProps;
use gpui_kit::component::notification::Notification;
use gpui_kit::component::*;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::state::{color, state, t};

pub type Callback = Rc<dyn Fn(&mut Window, &mut App)>;

// ------------------------------------------------------------------ icons, buttons and panels

/// A Lucide line icon in one token colour.
pub fn icon(cx: &App, name: IconName, size: f32, token: Token) -> Svg {
    svg().path(name.path()).size(px(size)).flex_none().text_color(color(cx, token))
}

/// The 44 px button of the design. `primary` is the one filled action of a screen; the others are outlined.
pub fn action_button(id: impl Into<ElementId>, label: impl Into<SharedString>, picture: Option<IconName>, primary: bool) -> Button {
    let button = Button::new(id).h(px(theme::CONTROL_HEIGHT)).px(px(theme::SPACE_4)).label(label.into());
    let button = match picture {
        Some(name) => button.icon(Icon::default().path(name.path())),
        None => button,
    };
    if primary { button.primary().font_weight(FontWeight::BOLD) } else { button.outline().font_weight(FontWeight::SEMIBOLD) }
}

/// A big rounded panel without border or shadow: depth comes from the background.
pub fn card(cx: &App) -> Div {
    div().flex().flex_col().rounded(px(theme::RADIUS_CARD)).bg(color(cx, Token::Card))
}

/// An icon on a small rounded square.
pub fn tile(cx: &App, name: IconName, size: f32, bg: Token, fg: Token) -> Div {
    div().flex().items_center().justify_center().size(px(size)).flex_none().rounded(px(theme::RADIUS)).bg(color(cx, bg)).child(icon(cx, name, theme::NAV_ICON, fg))
}

/// The page title, one line of explanation, and the page's actions at the right.
pub fn page_header(cx: &App, title: impl Into<SharedString>, description: impl Into<SharedString>, actions: Vec<AnyElement>) -> impl IntoElement {
    div()
        .flex()
        .flex_wrap()
        .items_end()
        .justify_between()
        .gap(px(theme::PANEL_GAP))
        .child(
            div()
                .flex()
                .flex_col()
                .min_w_0()
                .max_w(px(theme::TEXT_MAX_WIDTH))
                .gap(px(theme::SPACE_1))
                .child(div().text_size(px(theme::TEXT_TITLE)).font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, Token::Heading)).line_height(relative(1.2)).child(title.into()))
                .map(|d| {
                    let description: SharedString = description.into();
                    d.when(!description.is_empty(), |d| d.child(div().text_size(px(theme::TEXT_BODY)).text_color(color(cx, Token::MutedForeground)).child(description)))
                }),
        )
        .when(!actions.is_empty(), |d| d.child(div().flex().flex_wrap().gap(px(theme::SPACE_3)).children(actions)))
}

/// "Items > PPR-0003": the parent is a link back, the current page is plain text.
/// For a clickable `div`: reachable with Tab, activated with Enter or Space (GPUI clicks a focused element), and ringed
/// while the keyboard is on it. Buttons already do this.
pub trait Keyboard: StatefulInteractiveElement + Sized {
    fn keyboard(self, cx: &App) -> Self {
        let ring = color(cx, Token::Ring);
        self.tab_index(0).focus_visible(move |s| s.border_2().border_color(ring))
    }
}

impl<E: StatefulInteractiveElement> Keyboard for E {}

/// One file from the system dialog. A dialog that cannot open says so instead of doing nothing.
pub fn pick_file<T: 'static>(window: &mut Window, cx: &mut Context<T>, then: impl FnOnce(&mut T, std::path::PathBuf, &mut Window, &mut Context<T>) + 'static) {
    let rx = cx.prompt_for_paths(PathPromptOptions { files: true, directories: false, multiple: false, prompt: None });
    cx.spawn_in(window, async move |this, cx| match rx.await {
        Ok(Ok(Some(paths))) => {
            if let Some(path) = paths.into_iter().next() {
                this.update_in(cx, |this, window, cx| then(this, path, window, cx)).ok();
            }
        }
        // Closed by the person: nothing to say.
        Ok(Ok(None)) => {}
        _ => {
            this.update_in(cx, |_, window, cx| {
                let text = t(cx).ui_file_dialog_failed;
                toast(window, cx, ToastKind::Error, text);
            })
            .ok();
        }
    })
    .detach();
}

pub fn breadcrumb(cx: &App, id: &'static str, parent: impl Into<SharedString>, current: impl Into<SharedString>, back: impl Fn(&mut Window, &mut App) + 'static) -> impl IntoElement {
    let current: SharedString = current.into();
    div()
        .flex()
        .items_center()
        .gap(px(theme::SPACE_1_5))
        .text_size(px(theme::TEXT_LABEL))
        .child(div().id(id).cursor_pointer().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Link)).hover(|s| s.underline()).keyboard(cx).on_click(move |_, w, cx| back(w, cx)).child(parent.into()))
        // Nothing to point at, for example when the record is gone.
        .when(!current.is_empty(), |d| {
            d.child(icon(cx, IconName::ChevronRight, theme::ICON_SMALL, Token::MutedForeground)).child(div().text_color(color(cx, Token::MutedForeground)).child(current))
        })
}

/// The title of a record with its badges, one line under it, and its actions at the right.
pub fn detail_header(cx: &App, title: impl Into<SharedString>, badges: Vec<AnyElement>, description: impl Into<SharedString>, actions: Vec<AnyElement>) -> impl IntoElement {
    let description: SharedString = description.into();
    div()
        .flex()
        .flex_wrap()
        .items_end()
        .justify_between()
        .gap(px(theme::PANEL_GAP))
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(theme::SPACE_1))
                .child(
                    div()
                        .flex()
                        .flex_wrap()
                        .items_center()
                        .gap(px(theme::SPACE_3))
                        .child(div().text_size(px(theme::TEXT_TITLE)).line_height(relative(1.2)).font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, Token::Heading)).child(title.into()))
                        .children(badges),
                )
                .when(!description.is_empty(), |d| d.child(div().text_size(px(theme::TEXT_BODY)).text_color(color(cx, Token::MutedForeground)).child(description))),
        )
        .when(!actions.is_empty(), |d| d.child(div().flex().flex_wrap().gap(px(theme::SPACE_3)).children(actions)))
}

/// Two fields side by side.
pub fn pair(left: impl IntoElement, right: impl IntoElement) -> Div {
    div().flex().items_start().gap(px(theme::SPACE_4)).child(div().flex_1().min_w_0().child(left)).child(div().flex_1().min_w_0().child(right))
}

/// A person in a table: initials in a circle, the name over `sub` (the record number).
pub fn person(cx: &App, name: &str, sub: &str) -> impl IntoElement {
    div()
        .flex()
        .items_center()
        .gap(px(theme::LOGO_GAP))
        .min_w_0()
        .child(
            div()
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .size(px(theme::AVATAR_SIZE))
                .rounded_full()
                .bg(color(cx, Token::Muted))
                .text_size(px(theme::TEXT_LABEL))
                .font_weight(FontWeight::BOLD)
                .text_color(color(cx, Token::Heading))
                .child(ezi_core::format::initials(name)),
        )
        .child(
            div()
                .min_w_0()
                .child(div().truncate().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(name.to_string()))
                .child(div().font_family(theme::FONT_MONO).text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(sub.to_string())),
        )
}

/// A record number in a table.
pub fn record_number(cx: &App, number: &str) -> impl IntoElement {
    div().font_family(theme::FONT_MONO).text_size(px(theme::TEXT_META)).text_color(color(cx, Token::Link)).child(number.to_string())
}

/// A label over a value, half the width of its card (a two-column details list).
pub fn detail_half(cx: &App, label: impl Into<SharedString>, value: impl IntoElement) -> Div {
    div().w(relative(0.5)).pr(px(theme::SPACE_4)).child(detail(cx, label, value))
}

/// One step of a record's progress card: done, current, or still to come (the mark says which in words).
pub fn progress_step(cx: &App, done: bool, current: bool, title: String, body: String) -> impl IntoElement {
    let tone = if done { Token::SuccessIcon } else if current { Token::Primary } else { Token::MutedForeground };
    div()
        .flex()
        .gap(px(theme::SPACE_3))
        .child(div().mt(px(theme::SPACE_HALF)).w(px(theme::STEP_DOT)).h(px(theme::STEP_DOT)).flex_none().rounded_full().border_2().border_color(color(cx, tone)).when(done, |d| d.bg(color(cx, Token::SuccessSoft))))
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(div().text_size(px(theme::TEXT_BODY)).font_weight(FontWeight::SEMIBOLD).text_color(color(cx, if done || current { Token::Heading } else { Token::MutedForeground })).child(title))
                .child(div().text_size(px(theme::TEXT_LABEL)).text_color(color(cx, Token::MutedForeground)).child(body)),
        )
}

/// The buttons at the end of a form: the way out first, the save last.
pub fn form_actions() -> Div {
    div().flex().flex_wrap().justify_end().gap(px(theme::SPACE_3))
}

/// A card with the design's inner space, for a block of details or a form.
pub fn section_card(cx: &App) -> Div {
    card(cx).p(px(theme::CARD_PADDING)).gap(px(theme::SPACE_4))
}

pub fn section_title(cx: &App, text: impl Into<SharedString>) -> impl IntoElement {
    div().text_size(px(theme::TEXT_SECTION)).font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, Token::Heading)).child(text.into())
}

/// A small label above its value.
pub fn detail(cx: &App, label: impl Into<SharedString>, value: impl IntoElement) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(px(theme::SPACE_HALF))
        .child(div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(label.into()))
        .child(div().text_size(px(theme::TEXT_BODY)).font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(value))
}

/// An item in a table row: the picture tile, its name and, for Admin, its code.
pub fn item_name(cx: &App, name: impl Into<SharedString>, code: Option<String>) -> impl IntoElement {
    div()
        .flex()
        .items_center()
        .gap(px(theme::RADIUS_INPUT))
        .min_w_0()
        .child(tile(cx, IconName::Package, theme::TILE, Token::Muted, Token::MutedForeground))
        .child(
            div()
                .min_w_0()
                .child(div().truncate().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(name.into()))
                .children(code.map(|c| div().font_family(theme::FONT_MONO).text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(c))),
        )
}

/// The stock number with its unit or minimum, then the bar. Admin screens only.
pub fn stock_level(cx: &App, stock: i64, note: String, minimum: i64, status: ezi_core::models::StockStatus) -> impl IntoElement {
    let amount = div()
        .flex()
        .items_baseline()
        .gap(px(theme::SPACE_1))
        .w(px(theme::AMOUNT_WIDTH))
        .child(div().text_size(px(theme::TEXT_SECTION)).font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, Token::Heading)).child(ezi_core::format::format_number(stock)))
        .child(div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(note));
    div().flex().items_center().gap(px(theme::SPACE_3)).child(amount).child(stock_bar(cx, stock, minimum, status))
}

/// The indigo panel of an item page: the stock number in its status colour, a bar with the minimum in the middle, and figures.
pub fn item_stock_panel(cx: &App, label: &str, stock: i64, unit: &str, minimum: i64, status: ezi_core::models::StockStatus, minimum_label: String, figures: Vec<(&str, i64)>) -> Div {
    use ezi_core::models::StockStatus::*;
    let seg = color(cx, match status {
        Safe => Token::SegSafe,
        Low => Token::SegLow,
        Out => Token::SegOut,
    });
    let (muted, line, ink) = (color(cx, Token::HeroMuted), color(cx, Token::HeroMuted).opacity(theme::HERO_LINE_ALPHA), color(cx, Token::HeroForeground));
    let fill = ezi_core::format::stock_fill(stock, minimum);
    let top = (theme::STOCK_BAR_BOX - theme::STOCK_BAR_TRACK) / 2.0;
    let track = || div().absolute().left_0().top(px(top)).h(px(theme::STOCK_BAR_TRACK)).rounded_full();
    div()
        .flex()
        .flex_col()
        .gap(px(theme::PANEL_GAP))
        .p(px(theme::SPACE_8))
        .rounded(px(theme::RADIUS_CARD))
        .bg(color(cx, Token::Hero))
        .text_color(ink)
        .child(
            div()
                .flex()
                .items_end()
                .gap(px(theme::PANEL_GAP))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .child(div().text_size(px(theme::TEXT_LABEL)).text_color(muted).child(label.to_string()))
                        .child(
                            div()
                                .flex()
                                .items_end()
                                .gap(px(theme::SPACE_2))
                                .child(div().text_size(px(theme::TEXT_HERO)).line_height(relative(1.0)).font_weight(FontWeight::EXTRA_BOLD).text_color(seg).child(ezi_core::format::format_number(stock)))
                                .child(div().pb(px(theme::SPACE_2)).text_size(px(theme::TEXT_BODY)).text_color(muted).child(unit.to_string())),
                        ),
                )
                .child(
                    div()
                        .flex_1()
                        .flex()
                        .flex_col()
                        .gap(px(theme::SPACE_1_5))
                        .child(
                            div()
                                .relative()
                                .w_full()
                                .h(px(theme::STOCK_BAR_BOX))
                                .child(track().w_full().bg(line))
                                .when(fill > 0.0, |d| d.child(track().w(relative(fill)).min_w(px(theme::STOCK_BAR_TRACK)).bg(seg)))
                                .when(minimum > 0, |d| d.child(div().absolute().top_0().left(relative(0.5)).w(px(theme::STOCK_BAR_MARK)).h(px(theme::STOCK_BAR_BOX)).bg(ink))),
                        )
                        .child(div().flex().justify_between().text_size(px(theme::TEXT_META)).text_color(muted).child("0").child(minimum_label)),
                ),
        )
        .child(div().flex().flex_wrap().gap(px(theme::PAGE_X)).pt(px(theme::PANEL_GAP)).border_t_1().border_color(line).children(figures.into_iter().map(|(label, n)| {
            div()
                .flex()
                .flex_col()
                .child(div().text_size(px(theme::TEXT_META)).text_color(muted).child(label.to_string()))
                .child(div().text_size(px(theme::TEXT_KPI)).font_weight(FontWeight::EXTRA_BOLD).child(ezi_core::format::format_number(n)))
        })))
}

// ------------------------------------------------------------------ badge

/// The meaning of a badge. Always shown with a text label too: never colour alone.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Success,
    Warning,
    Danger,
    Info,
    Neutral,
}

/// One badge style everywhere: a soft pill, a coloured icon and the label.
#[derive(IntoElement)]
pub struct Badge {
    tone: Tone,
    icon: Option<IconName>,
    label: SharedString,
}

impl Badge {
    pub fn new(tone: Tone, label: impl Into<SharedString>) -> Self {
        let icon = match tone {
            Tone::Success => Some(IconName::CircleCheck),
            Tone::Warning => Some(IconName::TriangleAlert),
            Tone::Danger => Some(IconName::CircleX),
            Tone::Info => Some(IconName::Clock),
            Tone::Neutral => None,
        };
        Badge { tone, icon, label: label.into() }
    }

    pub fn with_icon(mut self, name: IconName) -> Self {
        self.icon = Some(name);
        self
    }

    /// A stock transaction type with the colour and icon the web app uses (`TxTypeBadge`).
    pub fn tx_type(lang: ezi_core::api::Lang, kind: &str) -> Self {
        let (tone, name) = match kind {
            "IN" => (Tone::Success, IconName::ArrowDownToLine),
            "OUT" => (Tone::Warning, IconName::ArrowUpFromLine),
            "ADJUSTMENT" => (Tone::Info, IconName::SlidersHorizontal),
            "LOAN_ISSUE" => (Tone::Neutral, IconName::ArrowUpFromLine),
            "LOAN_RETURN" => (Tone::Neutral, IconName::ArrowDownToLine),
            _ => (Tone::Danger, IconName::Undo2),
        };
        Badge { tone, icon: Some(name), label: i18n::tx_type_label(lang, kind).into() }
    }

    /// A loan status with the icon the web app uses (`LoanBadge`).
    pub fn loan(lang: ezi_core::api::Lang, status: ezi_core::models::LoanStatus) -> Self {
        use ezi_core::models::LoanStatus::*;
        let name = match status {
            Draft => IconName::FilePen,
            PendingApproval => IconName::Clock,
            Approved => IconName::CircleCheck,
            Rejected => IconName::Ban,
            Borrowed => IconName::PackageOpen,
            Completed => IconName::CheckCheck,
            Cancelled => IconName::X,
            Overdue => IconName::AlarmClock,
        };
        Badge { tone: loan_tone(status), icon: Some(name), label: i18n::loan_status_label(lang, status).into() }
    }
}

impl RenderOnce for Badge {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let (bg, fg) = match self.tone {
            Tone::Success => (Token::SuccessSoft, Token::SuccessIcon),
            Tone::Warning => (Token::WarningSoft, Token::WarningIcon),
            Tone::Danger => (Token::DangerSoft, Token::DangerIcon),
            Tone::Info => (Token::InfoSoft, Token::InfoIcon),
            Tone::Neutral => (Token::Muted, Token::MutedForeground),
        };
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(px(theme::SPACE_1_5))
            .h(px(theme::BADGE_HEIGHT))
            .px(px(theme::SPACE_3))
            .rounded_full()
            .bg(color(cx, bg))
            .text_color(color(cx, Token::Heading))
            .text_size(px(theme::TEXT_META))
            .font_weight(FontWeight::SEMIBOLD)
            .whitespace_nowrap()
            .children(self.icon.map(|name| icon(cx, name, theme::ICON_SMALL, fg)))
            .child(self.label)
    }
}

/// Badge tone of a stock status (Safe green, Low yellow, Out red), as in the web app.
pub fn stock_tone(status: ezi_core::models::StockStatus) -> Tone {
    use ezi_core::models::StockStatus::*;
    match status {
        Safe => Tone::Success,
        Low => Tone::Warning,
        Out => Tone::Danger,
    }
}

/// Badge tone of a loan status, as in the web app (`LoanBadge`).
pub fn loan_tone(status: ezi_core::models::LoanStatus) -> Tone {
    use ezi_core::models::LoanStatus::*;
    match status {
        PendingApproval | Approved => Tone::Info,
        Completed => Tone::Success,
        Overdue => Tone::Danger,
        Draft | Rejected | Borrowed | Cancelled => Tone::Neutral,
    }
}

// ------------------------------------------------------------------ stock bar and stock panel

/// Stock against the minimum, with the minimum marked in the middle. Admin screens only: it reveals amounts.
pub fn stock_bar(cx: &App, stock: i64, minimum: i64, status: ezi_core::models::StockStatus) -> impl IntoElement {
    use ezi_core::models::StockStatus::*;
    let fill = match status {
        Safe => Token::FillSafe,
        Low => Token::FillLow,
        Out => Token::FillOut,
    };
    let width = theme::STOCK_BAR_WIDTH * ezi_core::format::stock_fill(stock, minimum);
    let top = (theme::STOCK_BAR_BOX - theme::STOCK_BAR_TRACK) / 2.0;
    let bar = |w: f32, token: Token| div().absolute().left_0().top(px(top)).w(px(w)).h(px(theme::STOCK_BAR_TRACK)).rounded_full().bg(color(cx, token));
    div()
        .relative()
        .flex_none()
        .w(px(theme::STOCK_BAR_WIDTH))
        .h(px(theme::STOCK_BAR_BOX))
        .child(bar(theme::STOCK_BAR_WIDTH, Token::Muted))
        .when(width > 0.0, |d| d.child(bar(width.max(theme::STOCK_BAR_TRACK), fill)))
        .when(minimum > 0, |d| d.child(div().absolute().top_0().left(px((theme::STOCK_BAR_WIDTH - theme::STOCK_BAR_MARK) / 2.0)).w(px(theme::STOCK_BAR_MARK)).h(px(theme::STOCK_BAR_BOX)).bg(color(cx, Token::Heading))))
}

/// The indigo panel of the dashboard: the total, a ribbon whose segments are as wide as their counts, and the three numbers.
/// `parts` are (segment colour, label, count) in the order Safe, Low, Out. Admin screens only.
pub fn stock_panel(cx: &App, total: String, caption: &str, parts: [(Token, &str, i64); 3]) -> Div {
    let sum = parts.iter().map(|p| p.2).sum::<i64>().max(1) as f32;
    let muted = color(cx, Token::HeroMuted);
    div()
        .flex()
        .flex_col()
        .gap(px(theme::SPACE_6))
        .p(px(theme::SPACE_8))
        .rounded(px(theme::RADIUS_CARD))
        .bg(color(cx, Token::Hero))
        .text_color(color(cx, Token::HeroForeground))
        .child(
            div()
                .flex()
                .items_end()
                .gap(px(theme::SPACE_4))
                .child(div().text_size(px(theme::TEXT_HERO)).line_height(relative(1.0)).font_weight(FontWeight::EXTRA_BOLD).child(total))
                .child(div().pb(px(theme::SPACE_2)).text_size(px(theme::TEXT_BODY)).text_color(muted).child(caption.to_string())),
        )
        // Each segment's share of the ribbon is its count; the numbers below say the same in text.
        .child(div().flex().w_full().h(px(theme::RIBBON_HEIGHT)).gap(px(theme::SPACE_1_5)).children(parts.iter().filter(|p| p.2 > 0).map(|&(token, _, count)| {
            div().h_full().min_w(px(theme::RIBBON_MIN)).flex_basis(relative(0.0)).flex_grow(count as f32 / sum).rounded_full().bg(color(cx, token))
        })))
        .child(div().flex().flex_wrap().gap(px(theme::PAGE_X)).children(parts.iter().map(|&(token, label, count)| {
            div()
                .flex()
                .flex_col()
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(theme::SPACE_2))
                        .text_size(px(theme::TEXT_LABEL))
                        .text_color(muted)
                        .child(div().size(px(theme::DOT)).rounded_full().bg(color(cx, token)))
                        .child(label.to_string()),
                )
                .child(div().text_size(px(theme::TEXT_KPI)).font_weight(FontWeight::EXTRA_BOLD).child(ezi_core::format::format_number(count)))
        })))
}

// ------------------------------------------------------------------ logo

/// The owner's EZI mark on a green square, then the wordmark "EZI Inventory": the web `Logo`. `large` is the size of the sign-in screens.
#[derive(IntoElement)]
pub struct Logo {
    large: bool,
}

impl Logo {
    pub fn new(large: bool) -> Self {
        Logo { large }
    }
}

impl RenderOnce for Logo {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let (square, text) = if self.large { (theme::LOGO_SIZE_LG, theme::TEXT_LOGO_LG) } else { (theme::LOGO_SIZE, theme::TEXT_LOGO) };
        let s = t(cx);
        div()
            .flex()
            .items_center()
            .gap(px(theme::LOGO_GAP))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_center()
                    .size(px(square))
                    .flex_none()
                    .rounded(px(theme::LOGO_RADIUS))
                    .bg(color(cx, Token::SidebarActiveIcon))
                    .child(svg().path(crate::assets::MARK).size(px(square)).text_color(color(cx, Token::Background))),
            )
            .child(
                div()
                    .flex()
                    .gap(px(theme::SPACE_1))
                    .items_baseline()
                    .text_size(px(text))
                    .line_height(relative(1.0))
                    .text_color(color(cx, Token::Heading))
                    .child(div().font_weight(FontWeight::EXTRA_BOLD).child(s.app_name))
                    .child(div().font_weight(FontWeight::MEDIUM).child(s.app_product)),
            )
    }
}

// ------------------------------------------------------------------ QR code and photo

/// A QR code, drawn as filled squares. Always black on white (see `theme::QR_INK`), as wide as the space it is given (square).
/// `text` is printed under the symbol; pass None to show the symbol only (Staff never read the code as text).
#[derive(IntoElement)]
pub struct QrView {
    value: String,
    text: Option<SharedString>,
}

impl QrView {
    pub fn new(value: impl Into<String>, show_text: bool) -> Self {
        let value = value.into();
        let text = show_text.then(|| SharedString::from(value.clone()));
        QrView { value, text }
    }
}

impl RenderOnce for QrView {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let Some(matrix) = ezi_core::qr::matrix(&self.value) else {
            return div().into_any_element();
        };
        let ink = crate::state::hsla(theme::QR_INK);
        let paper = crate::state::hsla(theme::QR_PAPER);
        let total = (matrix.width + 2 * ezi_core::qr::QUIET_MODULES) as f32;
        let side = theme::PHOTO_SIZE - 2.0 * theme::SPACE_2;
        let paint_modules = canvas(
            |_, _, _| (),
            move |bounds, _, window, _| {
                let unit = bounds.size.width / total;
                window.paint_quad(fill(bounds, paper));
                let quiet = ezi_core::qr::QUIET_MODULES;
                for y in 0..matrix.width {
                    for x in 0..matrix.width {
                        if matrix.is_dark(x, y) {
                            let origin = point(bounds.origin.x + unit * (x + quiet) as f32, bounds.origin.y + unit * (y + quiet) as f32);
                            window.paint_quad(fill(Bounds::new(origin, size(unit, unit)), ink));
                        }
                    }
                }
            },
        )
        .size(px(side));
        div()
            .flex()
            .flex_col()
            .items_center()
            .gap(px(theme::SPACE_1))
            .w_full()
            .p(px(theme::SPACE_2))
            .rounded(px(theme::RADIUS))
            .border_1()
            .border_color(color(cx, Token::Border))
            .bg(paper)
            .text_color(ink)
            .text_size(px(theme::TEXT_TABLE))
            .child(paint_modules)
            .children(self.text)
            .into_any_element()
    }
}

/// An item's photo, or an empty state when there is none. `bytes` is the file as the server sent it.
#[derive(IntoElement)]
pub struct PhotoView {
    bytes: Option<Arc<Vec<u8>>>,
    empty_label: SharedString,
}

impl PhotoView {
    pub fn new(bytes: Option<Arc<Vec<u8>>>, empty_label: impl Into<SharedString>) -> Self {
        PhotoView { bytes, empty_label: empty_label.into() }
    }
}

/// The image type from the file's first bytes (the server only stores JPEG, PNG and WebP).
fn image_format(b: &[u8]) -> Option<ImageFormat> {
    if b.starts_with(&[0xff, 0xd8, 0xff]) {
        Some(ImageFormat::Jpeg)
    } else if b.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some(ImageFormat::Png)
    } else if b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some(ImageFormat::Webp)
    } else {
        None
    }
}

impl RenderOnce for PhotoView {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let frame = div()
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .size(px(theme::PHOTO_SIZE))
            .overflow_hidden()
            .rounded(px(theme::RADIUS))
            .border_1()
            .border_color(color(cx, Token::Border))
            .bg(color(cx, Token::Muted));
        match self.bytes.as_ref().and_then(|b| image_format(b).map(|f| (f, b))) {
            Some((format, bytes)) => frame.child(img(Arc::new(Image::from_bytes(format, bytes.as_ref().clone()))).size_full().object_fit(ObjectFit::Cover)),
            None => frame.child(div().px(px(theme::SPACE_2)).text_center().text_size(px(theme::TEXT_TABLE)).text_color(color(cx, Token::MutedForeground)).child(self.empty_label)),
        }
    }
}

// ------------------------------------------------------------------ KPI card

/// One number with a label, a caption and an optional icon tile.
#[derive(IntoElement)]
pub struct KpiCard {
    label: SharedString,
    value: AnyElement,
    caption: Option<SharedString>,
    icon: Option<IconName>,
}

impl KpiCard {
    pub fn new(label: impl Into<SharedString>, value: impl IntoElement) -> Self {
        KpiCard { label: label.into(), value: value.into_any_element(), caption: None, icon: None }
    }
    pub fn caption(mut self, caption: impl Into<SharedString>) -> Self {
        self.caption = Some(caption.into());
        self
    }
    /// An icon tile at the right, and a larger number (for short counts).
    pub fn icon(mut self, icon: IconName) -> Self {
        self.icon = Some(icon);
        self
    }
}

impl RenderOnce for KpiCard {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let muted = color(cx, Token::MutedForeground);
        let size = if self.icon.is_some() { theme::TEXT_BIG } else { theme::TEXT_KPI };
        card(cx)
            .flex_1()
            .gap(px(theme::SPACE_2))
            .p(px(theme::SPACE_6))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(div().text_size(px(theme::TEXT_LABEL)).font_weight(FontWeight::SEMIBOLD).text_color(muted).child(self.label))
                    .children(self.icon.map(|name| tile(cx, name, theme::TILE, Token::Muted, Token::MutedForeground))),
            )
            .child(div().text_size(px(size)).font_weight(FontWeight::EXTRA_BOLD).line_height(relative(1.15)).text_color(color(cx, Token::Heading)).child(self.value))
            .children(self.caption.map(|c| div().text_size(px(theme::TEXT_LABEL)).text_color(muted).child(c)))
    }
}

/// A banner for something that needs action: red for now (overdue), yellow for soon.
#[derive(IntoElement)]
pub struct AlertBanner {
    tone: Tone,
    text: SharedString,
}

impl AlertBanner {
    pub fn danger(text: impl Into<SharedString>) -> Self {
        AlertBanner { tone: Tone::Danger, text: text.into() }
    }
    pub fn warning(text: impl Into<SharedString>) -> Self {
        AlertBanner { tone: Tone::Warning, text: text.into() }
    }
    pub fn info(text: impl Into<SharedString>) -> Self {
        AlertBanner { tone: Tone::Info, text: text.into() }
    }
}

impl RenderOnce for AlertBanner {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let (bg, mark, name) = match self.tone {
            Tone::Warning => (Token::WarningSoft, Token::WarningIcon, IconName::CircleAlert),
            Tone::Info => (Token::InfoSoft, Token::InfoIcon, IconName::Info),
            _ => (Token::DangerSoft, Token::DangerIcon, IconName::TriangleAlert),
        };
        // `flex_1` + `min_w_0` let the text shrink to the banner and wrap instead of running out of it.
        div()
            .flex()
            .w_full()
            .items_start()
            .gap(px(theme::SPACE_3))
            .px(px(theme::PANEL_GAP))
            .py(px(theme::SPACE_4))
            .rounded(px(theme::RADIUS_BLOCK))
            .bg(color(cx, bg))
            .text_size(px(theme::TEXT_BODY))
            .text_color(color(cx, Token::Heading))
            .child(icon(cx, name, theme::NAV_ICON, mark))
            .child(div().flex_1().min_w_0().child(self.text))
    }
}

// ------------------------------------------------------------------ form field

/// Label above, control, then the hint or the error below. A required field gets a `*` next to the label.
#[derive(IntoElement)]
pub struct FormField {
    label: SharedString,
    required: bool,
    hint: Option<SharedString>,
    error: Option<SharedString>,
    control: AnyElement,
}

impl FormField {
    pub fn new(label: impl Into<SharedString>, control: impl IntoElement) -> Self {
        FormField { label: label.into(), required: false, hint: None, error: None, control: control.into_any_element() }
    }
    pub fn required(mut self) -> Self {
        self.required = true;
        self
    }
    pub fn hint(mut self, hint: impl Into<SharedString>) -> Self {
        self.hint = Some(hint.into());
        self
    }
    pub fn error(mut self, error: Option<impl Into<SharedString>>) -> Self {
        self.error = error.map(Into::into);
        self
    }
}

impl RenderOnce for FormField {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let error_id = self.error.as_ref().map(|e| SharedString::from(format!("error-{}-{e}", self.label)));
        let label = div()
            .flex()
            .gap(px(theme::SPACE_HALF))
            .text_size(px(theme::TEXT_LABEL))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(color(cx, Token::Heading))
            .child(self.label)
            .when(self.required, |d| d.child(div().text_color(color(cx, Token::DangerIcon)).child("*")));
        // A field error fades in over 150 ms (no shake, no slide); it plays again when the message changes.
        let m = crate::motion::tokens(cx);
        let note: Option<AnyElement> = match (&self.error, &self.hint) {
            (Some(e), _) => {
                let text = div().text_size(px(theme::TEXT_TABLE)).text_color(color(cx, Token::DangerIcon)).font_weight(FontWeight::SEMIBOLD).child(e.clone());
                Some(crate::motion::enter(error_id.expect("an error has an id"), std::time::Duration::ZERO, m.theme, 0.0, text))
            }
            (None, Some(h)) => Some(div().text_size(px(theme::TEXT_TABLE)).text_color(color(cx, Token::MutedForeground)).child(h.clone()).into_any_element()),
            _ => None,
        };
        div()
            .flex()
            .flex_col()
            .gap(px(theme::SPACE_1_5))
            .child(label)
            .child(self.control)
            .children(note)
    }
}

// ------------------------------------------------------------------ skeleton and chip

/// The grey bars shown while data loads: they pulse in brightness (a full pulse every 1.4 s, no shimmer) and stay still when
/// reduced motion is on.
fn skeleton(cx: &App) -> impl IntoElement {
    let m = crate::motion::tokens(cx);
    let widths = [1.0, 0.8, 0.6];
    div().flex().flex_col().gap(px(theme::SPACE_2)).w_full().max_w(px(theme::TEXT_MAX_WIDTH)).children((0..theme::SKELETON_BARS).map(|i| {
        let bar = div().h(px(theme::SKELETON_BAR_HEIGHT)).w(relative(widths[i % widths.len()])).rounded(px(theme::RADIUS)).bg(color(cx, Token::Muted));
        crate::motion::pulse(("skeleton", i), m.skeleton, theme::SKELETON_LOW, bar)
    }))
}

/// A status filter (loans and purchase requests): a text button that is filled when chosen. The filling fades in and out over 150 ms
/// when the choice changes (`change`: the choice number and whether this chip is the one now chosen), colour only: it does not slide.
#[derive(IntoElement)]
pub struct Chip {
    id: SharedString,
    label: SharedString,
    selected: bool,
    change: Option<(u32, bool)>,
    dot: Option<Token>,
    on_click: Rc<dyn Fn(&mut Window, &mut App)>,
}

impl Chip {
    pub fn new(id: impl Into<SharedString>, label: impl Into<SharedString>, selected: bool, on_click: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        Chip { id: id.into(), label: label.into(), selected, change: None, dot: None, on_click: Rc::new(on_click) }
    }
    /// A small dot before the label (stock status pills).
    pub fn dot(mut self, token: Token) -> Self {
        self.dot = Some(token);
        self
    }
    pub fn change(mut self, change: Option<(u32, bool)>) -> Self {
        self.change = change;
        self
    }
}

fn mix(from: Hsla, to: Hsla, t: f32) -> Hsla {
    hsla(from.h + (to.h - from.h) * t, from.s + (to.s - from.s) * t, from.l + (to.l - from.l) * t, from.a + (to.a - from.a) * t)
}

impl RenderOnce for Chip {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let (on, off) = (color(cx, Token::Card), color(cx, Token::Heading));
        let (fill, edge, hover) = (color(cx, Token::Heading), color(cx, Token::Border), color(cx, Token::Accent));
        let clear = hsla(0.0, 0.0, 0.0, 0.0);
        let m = crate::motion::tokens(cx);
        let (bg, border, fg) = if self.selected { (fill, fill, on) } else { (clear, edge, off) };
        let click = self.on_click.clone();
        let chip = div()
            .id(self.id.clone())
            .flex()
            .items_center()
            .h(px(theme::CONTROL_HEIGHT))
            .px(px(theme::SPACE_4))
            .rounded_full()
            .border_1()
            .border_color(border)
            .bg(bg)
            .text_color(fg)
            .text_size(px(theme::TEXT_LABEL))
            .cursor_pointer()
            .keyboard(cx)
            .when(!self.selected, |d| d.hover(move |s| s.bg(hover)))
            .on_click(move |_, w, cx| click(w, cx))
            .gap(px(theme::SPACE_2))
            .children(self.dot.map(|token| div().size(px(theme::DOT)).rounded_full().bg(color(cx, token))))
            .child(self.label.clone());
        match self.change {
            // Colours move from the old state to the new one over 150 ms; the pill does not slide (see the bug log).
            Some((epoch, entering)) => chip
                .with_animation(SharedString::from(format!("{}-{epoch}", self.id)), crate::motion::animation(m.theme, ezi_core::motion::Curve::EaseOut), move |el, t| {
                    let p = if entering { t } else { 1.0 - t };
                    el.bg(mix(clear, fill, p)).border_color(mix(edge, fill, p)).text_color(mix(off, on, p))
                })
                .into_any_element(),
            None => chip.into_any_element(),
        }
    }
}

// ------------------------------------------------------------------ state panel

/// What a screen shows instead of its content while loading, when empty, on error and when the role has no access.
#[derive(IntoElement)]
pub struct StatePanel {
    title: SharedString,
    body: Option<SharedString>,
    retry: Option<(SharedString, Callback)>,
    busy: bool,
    icon: IconName,
}

impl StatePanel {
    pub fn loading(cx: &App) -> Self {
        StatePanel { title: t(cx).common_loading.into(), body: None, retry: None, busy: true, icon: IconName::PackageSearch }
    }
    pub fn empty(cx: &App) -> Self {
        StatePanel { title: t(cx).states_empty_title.into(), body: None, retry: None, busy: false, icon: IconName::PackageSearch }
    }
    /// `message` is the server's or the network's message; the retry button runs `on_retry`.
    pub fn error(cx: &App, message: impl Into<SharedString>, on_retry: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        StatePanel {
            title: t(cx).states_error_title.into(),
            body: Some(message.into()),
            retry: Some((t(cx).common_retry.into(), Rc::new(on_retry))),
            busy: false,
            icon: IconName::CloudOff,
        }
    }
    /// A message with one button (for example 'Clear filters').
    pub fn action(title: &str, body: &str, label: &str, run: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        StatePanel { title: title.to_string().into(), body: Some(body.to_string().into()), retry: Some((label.to_string().into(), Rc::new(run))), busy: false, icon: IconName::PackageSearch }
    }
    /// A plain message with a title and a line of help (an empty list with an explanation).
    pub fn message(_cx: &App, title: &str, body: &str) -> Self {
        StatePanel { title: title.to_string().into(), body: Some(body.to_string().into()), retry: None, busy: false, icon: IconName::PackageSearch }
    }
    pub fn no_access(cx: &App) -> Self {
        StatePanel { title: t(cx).states_no_access_title.into(), body: Some(t(cx).states_no_access_body.into()), retry: None, busy: false, icon: IconName::Lock }
    }
}

impl RenderOnce for StatePanel {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        card(cx)
            .items_center()
            .justify_center()
            .gap(px(theme::SPACE_3))
            .p(px(theme::PAGE_X))
            .when(!self.busy, |d| {
                d.child(
                    div()
                        .flex()
                        .items_center()
                        .justify_center()
                        .size(px(theme::TILE_LARGE))
                        .rounded(px(theme::RADIUS_BLOCK))
                        .bg(color(cx, Token::Muted))
                        .child(icon(cx, self.icon, theme::ICON_LARGE, Token::MutedForeground)),
                )
            })
            .child(div().text_size(px(theme::TEXT_SECTION)).font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, Token::Heading)).child(self.title))
            .children(self.body.map(|b| {
                div().max_w(px(theme::TEXT_MAX_WIDTH)).text_center().text_size(px(theme::TEXT_LABEL)).text_color(color(cx, Token::MutedForeground)).child(b)
            }))
            .children(self.retry.map(|(label, run)| {
                action_button("state-retry", label, None, false).on_click(move |_, window, cx| run(window, cx))
            }))
            .when(self.busy, |d| d.child(skeleton(cx)))
    }
}

// ------------------------------------------------------------------ data table

#[derive(Clone)]
pub struct Column {
    pub title: SharedString,
    pub right: bool,
    /// Fixed width in pixels; `None` shares the rest equally.
    pub width: Option<f32>,
}

impl Column {
    pub fn new(title: impl Into<SharedString>) -> Self {
        Column { title: title.into(), right: false, width: None }
    }
    /// Numbers are right-aligned (docs/DESIGN.md).
    pub fn right(mut self) -> Self {
        self.right = true;
        self
    }
    pub fn width(mut self, w: f32) -> Self {
        self.width = Some(w);
        self
    }
}

pub enum Cell {
    Text(SharedString),
    Element(AnyElement),
}

impl From<&str> for Cell {
    fn from(s: &str) -> Self {
        Cell::Text(s.to_string().into())
    }
}
impl From<String> for Cell {
    fn from(s: String) -> Self {
        Cell::Text(s.into())
    }
}
impl From<Badge> for Cell {
    fn from(b: Badge) -> Self {
        Cell::Element(b.into_any_element())
    }
}

/// Paging as the server reports it.
#[derive(Clone, Copy)]
pub struct Paging {
    pub page: u32,
    pub page_size: u32,
    pub total: u32,
}

/// A dense table (header 36 px, rows 40 px, text 14 px) with the paging bar of the web app.
#[derive(IntoElement)]
pub struct DataTable {
    id: SharedString,
    columns: Vec<Column>,
    rows: Vec<Vec<Cell>>,
    paging: Option<Paging>,
    on_page: Option<Rc<dyn Fn(u32, &mut Window, &mut App)>>,
    on_row: Option<Rc<dyn Fn(usize, &mut Window, &mut App)>>,
    empty: Option<AnyElement>,
    head: Option<AnyElement>,
    danger: Vec<usize>,
}

impl DataTable {
    pub fn new(id: impl Into<SharedString>, columns: Vec<Column>) -> Self {
        DataTable { id: id.into(), columns, rows: Vec::new(), paging: None, on_page: None, on_row: None, empty: None, head: None, danger: Vec::new() }
    }
    pub fn rows(mut self, rows: Vec<Vec<Cell>>) -> Self {
        self.rows = rows;
        self
    }
    pub fn paging(mut self, paging: Paging, on_page: impl Fn(u32, &mut Window, &mut App) + 'static) -> Self {
        self.paging = Some(paging);
        self.on_page = Some(Rc::new(on_page));
        self
    }
    /// Makes a row clickable; `f` gets the row's position.
    pub fn on_row_click(mut self, f: impl Fn(usize, &mut Window, &mut App) + 'static) -> Self {
        self.on_row = Some(Rc::new(f));
        self
    }
    /// A heading inside the card, above the column names.
    pub fn head(mut self, head: impl IntoElement) -> Self {
        self.head = Some(head.into_any_element());
        self
    }
    /// Rows (by position) tinted red: overdue loans. Their badge or note says so in text too.
    pub fn danger_rows(mut self, rows: Vec<usize>) -> Self {
        self.danger = rows;
        self
    }
    /// Shown instead of the rows when there are none.
    #[allow(dead_code)] // used by the list screens of the next tasks
    pub fn empty(mut self, panel: impl IntoElement) -> Self {
        self.empty = Some(panel.into_any_element());
        self
    }
}

fn cell_box(col: &Column, content: impl IntoElement) -> Div {
    let d = div().flex().items_center().min_w_0().overflow_hidden().px(px(theme::SPACE_3));
    let d = match col.width {
        Some(w) => d.w(px(w)).flex_none(),
        None => d.flex_1(),
    };
    if col.right { d.justify_end() } else { d }.child(content)
}

impl RenderOnce for DataTable {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let lang = state(cx).lang;
        let s = t(cx);
        let line = color(cx, Token::Border);
        let inset = theme::CARD_PADDING - theme::SPACE_3;
        let header = div()
            .flex()
            .h(px(theme::TABLE_HEADER_HEIGHT))
            .px(px(inset))
            .items_center()
            .text_size(px(theme::TEXT_META))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(color(cx, Token::MutedForeground))
            .children(self.columns.iter().map(|c| cell_box(c, c.title.clone())));

        let body: AnyElement = if self.rows.is_empty() {
            match self.empty {
                Some(e) => div().border_t_1().border_color(line).p(px(theme::CARD_PADDING)).child(e).into_any_element(),
                None => div().into_any_element(),
            }
        } else {
            let hover = color(cx, Token::Muted);
            let table_id = self.id.clone();
            let (danger, tint) = (self.danger.clone(), color(cx, Token::DangerSoft));
            let on_row = self.on_row.clone();
            div()
                .flex()
                .flex_col()
                .children(self.rows.into_iter().enumerate().map(|(i, row)| {
                    let on_row = on_row.clone();
                    div()
                        .id(SharedString::from(format!("{table_id}-row-{i}")))
                        .flex()
                        .h(px(theme::TABLE_ROW_HEIGHT))
                        .items_center()
                        .px(px(inset))
                        .border_t_1()
                        .border_color(line)
                        .text_size(px(theme::TEXT_TABLE))
                        .text_color(color(cx, Token::Foreground))
                        // Only a row that opens something lights up under the pointer, at once (PRD_REDESIGN 10.4).
                        .map(|d| if danger.contains(&i) { d.bg(tint) } else { d.when(on_row.is_some(), |d| d.hover(move |s| s.bg(hover))) })
                        .when(on_row.is_some(), |d| d.cursor_pointer().keyboard(cx))
                        .on_click(move |_, window, cx| {
                            if let Some(f) = &on_row {
                                f(i, window, cx);
                            }
                        })
                        .children(row.into_iter().zip(self.columns.iter()).map(|(cell, col)| match cell {
                            Cell::Text(t) => cell_box(col, div().truncate().child(t)),
                            Cell::Element(e) => cell_box(col, e),
                        }))
                }))
                .into_any_element()
        };

        let footer = self.paging.map(|p| {
            let pages = p.total.div_ceil(p.page_size.max(1)).max(1);
            let from = if p.total == 0 { 0 } else { (p.page - 1) * p.page_size + 1 };
            let to = (p.page * p.page_size).min(p.total);
            let go = self.on_page.clone().unwrap_or_else(|| Rc::new(|_, _, _| {}));
            let (go_prev, go_next) = (go.clone(), go);
            let page = p.page;
            div()
                .flex()
                .items_center()
                .justify_between()
                .h(px(theme::TABLE_FOOTER_HEIGHT))
                .px(px(theme::CARD_PADDING))
                .border_t_1()
                .border_color(line)
                .text_size(px(theme::TEXT_TABLE))
                .text_color(color(cx, Token::MutedForeground))
                .child(i18n::showing(lang, from, to, p.total))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(theme::SPACE_2))
                        .child(action_button("page-prev", s.common_previous, None, false).disabled(page <= 1).on_click(move |_, w, cx| go_prev(page - 1, w, cx)))
                        .child(i18n::page(lang, page))
                        .child(action_button("page-next", s.common_next, None, false).disabled(page >= pages).on_click(move |_, w, cx| go_next(page + 1, w, cx))),
                )
        });

        card(cx)
            .py(px(theme::SPACE_2))
            .overflow_hidden()
            .children(self.head)
            .child(header)
            .child(body)
            .children(footer)
    }
}

// ------------------------------------------------------------------ dialog and toast

/// A confirmation: title, text, a primary button and a cancel button. `destructive` makes the main button red.
pub fn confirm(
    window: &mut Window,
    cx: &mut App,
    title: impl Into<SharedString>,
    body: impl Into<SharedString>,
    ok_label: impl Into<SharedString>,
    destructive: bool,
    on_ok: impl Fn(&mut Window, &mut App) + 'static,
) {
    let (title, body, ok_label) = (title.into(), body.into(), ok_label.into());
    let cancel = t(cx).common_cancel;
    let on_ok = Rc::new(on_ok);
    window.open_alert_dialog(cx, move |dialog, _, _| {
        let on_ok = on_ok.clone();
        dialog
            .title(title.clone())
            .description(body.clone())
            .width(px(theme::DIALOG_WIDTH))
            .show_cancel(true)
            .button_props(
                DialogButtonProps::default()
                    .ok_text(ok_label.clone())
                    .cancel_text(cancel)
                    .ok_variant(if destructive { ButtonVariant::Danger } else { ButtonVariant::Primary }),
            )
            .on_ok(move |_, window, cx| {
                on_ok(window, cx);
                true
            })
    });
}

#[derive(Clone, Copy)]
#[allow(dead_code)] // Error and Info are used by the next tasks
pub enum ToastKind {
    Success,
    Error,
    Info,
}

/// A toast that goes away by itself.
pub fn toast(window: &mut Window, cx: &mut App, kind: ToastKind, message: impl Into<SharedString>) {
    let message = message.into();
    let note = match kind {
        ToastKind::Success => Notification::success(message),
        ToastKind::Error => Notification::error(message),
        ToastKind::Info => Notification::info(message),
    };
    window.push_notification(note, cx);
}
