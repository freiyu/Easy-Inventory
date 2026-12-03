//! The dashboard: Admin sees the stock panel, what waits for approval, the loans that are due and the items that need attention;
//! Staff see their reminders and their own loans. The numbers come from `/dashboard/summary`, the same endpoint as the web.

use std::rc::Rc;
use std::sync::Arc;

use ezi_core::api::{ApiError, Client, Role};
use ezi_core::format::{format_date, format_number};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{AdminDashboard, DashboardSummary, LoanBrief, StaffDashboard};
use ezi_core::theme::{self, Token};
use gpui_kit::assets::IconName;
use gpui_kit::component::Disableable;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::state::{color, state, t};
use crate::widgets::{
    action_button, card, icon, page_header, stock_bar, stock_panel, stock_tone, tile, AlertBanner, Badge, Cell, Column, DataTable, KpiCard, StatePanel,
};

/// The needs-attention and loans-due tables show 6 rows.
const ATTENTION_ROWS: usize = 6;

/// Where a button or row of the dashboard leads. The auth gate, which owns the pages, carries it out.
#[derive(Clone, Copy, Debug)]
pub enum Go {
    NewLoan,
    AddItem,
    Incoming,
    Items,
    Item(i64),
    Loans,
    Loan(i64),
    PendingLoans,
    PendingPurchases,
}

pub type GoTo = Rc<dyn Fn(Go, &mut Window, &mut App)>;

enum Load {
    Loading,
    Ready(DashboardSummary),
    Failed(ApiError),
}

pub struct Dashboard {
    client: Arc<Client>,
    load: Load,
    /// Counts requests so an old answer cannot replace a newer one.
    generation: u32,
    /// When the numbers were first drawn: the cards enter one after another only on this first visit, not on every refresh.
    first_shown: Option<std::time::Instant>,
    go: GoTo,
    exporting: bool,
}

impl Dashboard {
    pub fn new(client: Arc<Client>, go: GoTo, cx: &mut Context<Self>) -> Self {
        let mut d = Dashboard { client, load: Load::Loading, generation: 0, first_shown: None, go, exporting: false };
        d.refresh(cx);
        d
    }

    /// Fetches the numbers again (on open, and for "Try again"). The old numbers stay on screen until the answer arrives.
    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        self.generation += 1;
        let (generation, client) = (self.generation, self.client.clone());
        if !matches!(self.load, Load::Ready(_)) {
            self.load = Load::Loading;
        }
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.dashboard() }).await;
            this.update(cx, |this, cx| {
                if this.generation == generation {
                    this.load = match result {
                        Ok(summary) => Load::Ready(summary),
                        Err(e) => Load::Failed(e),
                    };
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// The Excel export of all items, as the web dashboard's button does.
    fn export(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.exporting {
            return;
        }
        self.exporting = true;
        cx.notify();
        let (client, lang) = (self.client.clone(), state(cx).lang);
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { crate::items::save_items_export(&client, &[], lang) }).await;
            this.update_in(cx, |this, window, cx| {
                this.exporting = false;
                crate::items::export_toast(window, cx, result);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// A button that leads somewhere. The web writes "+ Add item"; here the plus is the icon.
    fn link_button(&self, id: &'static str, label: &'static str, to: Go, primary: bool) -> AnyElement {
        let go = self.go.clone();
        let picture = label.starts_with("+ ").then_some(IconName::Plus);
        action_button(id, label.trim_start_matches("+ "), picture, primary).on_click(move |_, w, cx| go(to, w, cx)).into_any_element()
    }

    fn header(&self, role: Role, description: String, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let actions = if role == Role::Admin {
            let export = action_button("dash-export", if self.exporting { s.common_exporting } else { s.common_export_excel }, Some(IconName::Download), false)
                .disabled(self.exporting)
                .on_click(cx.listener(|this, _, w, cx| this.export(w, cx)));
            vec![
                export.into_any_element(),
                self.link_button("dash-new-loan", s.dashboard_new_loan, Go::NewLoan, false),
                self.link_button("dash-add-item", s.dashboard_add_item, Go::AddItem, false),
                self.link_button("dash-incoming", s.dashboard_incoming, Go::Incoming, true),
            ]
        } else {
            vec![self.link_button("dash-new-request", s.dashboard_new_request, Go::NewLoan, true)]
        };
        page_header(cx, s.dashboard_title, description, actions)
    }

    /// The heading of a card, with a link to the full list.
    fn card_head(&self, cx: &App, title: &'static str, link: &'static str, id: &'static str, to: Go) -> impl IntoElement {
        let go = self.go.clone();
        div()
            .flex()
            .items_center()
            .justify_between()
            .px(px(theme::CARD_PADDING))
            .pt(px(theme::SPACE_2))
            .child(div().text_size(px(theme::TEXT_SECTION)).font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, Token::Heading)).child(title))
            .child(
                div()
                    .id(id)
                    .flex()
                    .items_center()
                    .gap(px(theme::SPACE_1))
                    .h(px(theme::CONTROL_HEIGHT))
                    .cursor_pointer()
                    .text_size(px(theme::TEXT_LABEL))
                    .font_weight(FontWeight::BOLD)
                    .text_color(color(cx, Token::Link))
                    .child(link)
                    .child(icon(cx, IconName::ChevronRight, theme::ICON_SMALL, Token::Link))
                    .on_click(move |_, w, cx| go(to, w, cx)),
            )
    }

    fn admin_view(&self, cx: &App, a: &AdminDashboard, purchases: i64, animate: bool) -> Div {
        let s = t(cx);
        let lang = state(cx).lang;
        let panel = stock_panel(
            cx,
            format_number(a.total_items()),
            s.dashboard_kpi_total_caption,
            [
                (Token::SegSafe, s.status_stock_admin_safe, a.stock.safe),
                (Token::SegLow, s.status_stock_admin_low, a.stock.low),
                (Token::SegOut, s.status_stock_admin_out, a.stock.out),
            ],
        );

        // The server counts both kinds together; the purchases waiting are in the badges, the rest are loans (as on the web).
        let loans = (a.pending_approvals - purchases).max(0);
        let review = |id: &'static str, picture: IconName, bg: Token, fg: Token, text: String, to: Go| {
            let go = self.go.clone();
            div()
                .flex()
                .items_center()
                .gap(px(theme::LOGO_GAP))
                .p(px(theme::LOGO_GAP))
                .rounded(px(theme::RADIUS_BLOCK))
                .bg(color(cx, Token::Muted))
                .child(tile(cx, picture, theme::TILE_SMALL, bg, fg))
                .child(div().flex_1().min_w_0().text_size(px(theme::TEXT_BODY)).font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(text))
                .child(action_button(id, s.dashboard_review, None, false).on_click(move |_, w, cx| go(to, w, cx)))
        };
        let approvals = card(cx)
            .gap(px(theme::SPACE_3))
            .p(px(theme::SPACE_6))
            .child(
                div()
                    .flex()
                    .items_end()
                    .gap(px(theme::RADIUS_INPUT))
                    .child(div().text_size(px(theme::TEXT_BIG)).line_height(relative(1.0)).font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, Token::Heading)).child(format_number(a.pending_approvals)))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .min_w_0()
                            .child(div().text_size(px(theme::TEXT_BODY)).font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(s.dashboard_kpi_approvals))
                            .child(div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(s.dashboard_kpi_approvals_caption)),
                    ),
            )
            .when(a.pending_approvals == 0, |d| d.child(div().text_size(px(theme::TEXT_LABEL)).text_color(color(cx, Token::MutedForeground)).child(s.dashboard_nothing_waiting)))
            .when(loans > 0, |d| d.child(review("review-loans", IconName::HandHelping, Token::InfoSoft, Token::InfoIcon, i18n::loan_requests(lang, loans), Go::PendingLoans)))
            .when(purchases > 0, |d| d.child(review("review-purchases", IconName::ShoppingCart, Token::VioletSoft, Token::Violet, i18n::purchase_requests(lang, purchases), Go::PendingPurchases)));

        let top = div()
            .flex()
            .gap(px(theme::PANEL_GAP))
            // The stock panel takes two thirds of the row.
            .child(panel.flex_basis(relative(0.0)).flex_grow(2.0).min_w_0())
            .child(approvals.flex_basis(relative(0.0)).flex_grow(1.0).min_w_0());

        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(card_in(cx, animate, 0, top))
            .child(card_in(cx, animate, 1, self.loans_due(cx, a)))
            .child(card_in(cx, animate, 2, self.attention(cx, a)))
    }

    /// Overdue first, then due soon.
    fn loans_due(&self, cx: &App, a: &AdminDashboard) -> impl IntoElement {
        let s = t(cx);
        let loans: Vec<&LoanBrief> = a.overdue_loans.iter().chain(&a.due_soon_loans).take(ATTENTION_ROWS).collect();
        let (go, ids) = (self.go.clone(), loans.iter().map(|l| l.id).collect::<Vec<_>>());
        DataTable::new(
            "loans-due",
            vec![
                Column::new(s.dashboard_col_borrower),
                Column::new(s.dashboard_col_loan).width(theme::COL_NUMBER),
                Column::new(s.dashboard_col_due).width(theme::COL_DATE),
                Column::new(s.dashboard_col_due_state).width(theme::COL_PERSON),
            ],
        )
        .head(self.card_head(cx, s.dashboard_loans_due, s.dashboard_view_all_loans, "all-loans", Go::Loans))
        .rows(loans.iter().map(|l| vec![bold(cx, l.borrower_name.clone()), number(cx, &l.number), format_date(&l.expected_return_date).into(), Cell::Element(due_note(cx, l))]).collect())
        .danger_rows(overdue_rows(loans.iter().copied()))
        .on_row_click(move |i, w, cx| go(Go::Loan(ids[i]), w, cx))
        .empty(div().text_size(px(theme::TEXT_BODY)).text_color(color(cx, Token::MutedForeground)).child(s.dashboard_no_loans_due))
    }

    fn attention(&self, cx: &App, a: &AdminDashboard) -> impl IntoElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let items = &a.needs_attention[..a.needs_attention.len().min(ATTENTION_ROWS)];
        let (go, ids) = (self.go.clone(), items.iter().map(|i| i.id).collect::<Vec<_>>());
        let rows = items
            .iter()
            .map(|i| {
                let name = div()
                    .flex()
                    .items_center()
                    .gap(px(theme::RADIUS_INPUT))
                    .min_w_0()
                    .child(tile(cx, IconName::Package, theme::TILE, Token::Muted, Token::MutedForeground))
                    .child(div().min_w_0().truncate().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(i.name.clone()));
                let amount = div()
                    .flex()
                    .items_baseline()
                    .gap(px(theme::SPACE_1))
                    .w(px(theme::AMOUNT_WIDTH))
                    .child(div().text_size(px(theme::TEXT_SECTION)).font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, Token::Heading)).child(format_number(i.current_stock)))
                    .child(div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(i18n::of_minimum(lang, &format_number(i.minimum_stock))));
                let level = div().flex().items_center().gap(px(theme::SPACE_3)).child(amount).child(stock_bar(cx, i.current_stock, i.minimum_stock, i.stock_status));
                vec![
                    Cell::Element(name.into_any_element()),
                    i.category_name.clone().into(),
                    Cell::Element(level.into_any_element()),
                    Badge::new(stock_tone(i.stock_status), i18n::stock_label(lang, true, i.stock_status)).into(),
                ]
            })
            .collect();
        DataTable::new(
            "attention",
            vec![
                Column::new(s.dashboard_col_item),
                Column::new(s.dashboard_col_category).width(theme::COL_CATEGORY),
                Column::new(s.dashboard_col_stock_minimum).width(theme::COL_STOCK_BAR),
                Column::new(s.dashboard_col_status).width(theme::COL_STATUS),
            ],
        )
        .head(self.card_head(cx, s.dashboard_needs_attention, s.dashboard_view_all_items, "all-items", Go::Items))
        .rows(rows)
        .on_row_click(move |i, w, cx| go(Go::Item(ids[i]), w, cx))
        .empty(
            div()
                .flex()
                .items_center()
                .gap(px(theme::SPACE_3))
                .text_size(px(theme::TEXT_BODY))
                .text_color(color(cx, Token::MutedForeground))
                .child(icon(cx, IconName::CircleCheck, theme::NAV_ICON, Token::SuccessIcon))
                .child(s.dashboard_all_good),
        )
    }

    fn staff_view(&self, cx: &App, d: &StaffDashboard, animate: bool) -> Div {
        let s = t(cx);
        let lang = state(cx).lang;
        let overdue = d.overdue_first.as_ref().map(|l| AlertBanner::danger(i18n::overdue_alert(lang, &l.number, &l.summary, &format_date(&l.expected_return_date), l.days_overdue)));
        // The one due soonest.
        let soon: Vec<&LoanBrief> = d.active_loans.iter().filter(|l| l.due_in_days.is_some()).collect();
        let next = soon.iter().min_by_key(|l| l.due_in_days).map(|l| {
            AlertBanner::warning(i18n::due_soon_alert(lang, &l.number, &l.summary, l.due_in_days.unwrap_or(0), &format_date(&l.expected_return_date)))
        });
        let stats = div()
            .flex()
            .gap(px(theme::PANEL_GAP))
            .child(KpiCard::new(s.dashboard_my_loans_kpi, d.active_loans.len().to_string()).caption(i18n::my_loans_caption(lang, d.overdue_count, soon.len() as i64)).icon(IconName::HandHelping))
            .child(KpiCard::new(s.dashboard_available_kpi, format_number(d.requestable)).caption(i18n::available_caption(lang, d.active_items)).icon(IconName::Package));
        let list: AnyElement = if d.active_loans.is_empty() {
            let go = self.go.clone();
            StatePanel::action(s.dashboard_no_active_loans, s.dashboard_no_active_loans_body, s.dashboard_new_request.trim_start_matches("+ "), move |w, cx| go(Go::NewLoan, w, cx)).into_any_element()
        } else {
            let (go, ids) = (self.go.clone(), d.active_loans.iter().map(|l| l.id).collect::<Vec<_>>());
            let rows = d
                .active_loans
                .iter()
                .map(|l| {
                    let due = div().flex().flex_col().child(format_date(&l.expected_return_date)).child(due_note(cx, l));
                    vec![number(cx, &l.number), l.summary.clone().into(), Cell::Element(due.into_any_element()), Badge::loan(lang, l.status).into()]
                })
                .collect();
            DataTable::new(
                "active-loans",
                vec![
                    Column::new(s.dashboard_col_loan).width(theme::COL_NUMBER),
                    Column::new(s.dashboard_col_items),
                    Column::new(s.dashboard_col_due).width(theme::COL_DATE),
                    Column::new(s.dashboard_col_status).width(theme::COL_PERSON),
                ],
            )
            .head(self.card_head(cx, s.dashboard_my_active_loans, s.dashboard_view_my_loans, "my-loans", Go::Loans))
            .rows(rows)
            .danger_rows(overdue_rows(d.active_loans.iter()))
            .on_row_click(move |i, w, cx| go(Go::Loan(ids[i]), w, cx))
            .into_any_element()
        };
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .children(overdue)
            .children(next)
            .child(card_in(cx, animate, 0, stats))
            .child(card_in(cx, animate, 1, list))
    }
}

fn overdue_rows<'a>(loans: impl Iterator<Item = &'a LoanBrief>) -> Vec<usize> {
    loans.enumerate().filter(|(_, l)| l.days_overdue > 0).map(|(i, _)| i).collect()
}

fn bold(cx: &App, text: String) -> Cell {
    Cell::Element(div().min_w_0().truncate().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(text).into_any_element())
}

/// A reference number: mono, in the link colour.
fn number(cx: &App, text: &str) -> Cell {
    Cell::Element(div().font_family(theme::FONT_MONO).text_size(px(theme::TEXT_META)).text_color(color(cx, Token::Link)).child(text.to_string()).into_any_element())
}

/// How late a loan is, or how soon it is due. Nothing for any other loan.
fn due_note(cx: &App, loan: &LoanBrief) -> AnyElement {
    let lang = state(cx).lang;
    let note = match (loan.days_overdue, loan.due_in_days) {
        (late, _) if late > 0 => Some((i18n::days_late(lang, late), Token::DangerIcon)),
        (_, Some(days)) => Some((i18n::due_in(lang, days), Token::WarningIcon)),
        _ => None,
    };
    div().children(note.map(|(text, token)| div().text_size(px(theme::TEXT_META)).font_weight(FontWeight::BOLD).text_color(color(cx, token)).child(text))).into_any_element()
}

/// One card or table of the dashboard, entering after its turn (fade and rise, 40 ms apart).
fn card_in(cx: &App, animate: bool, index: usize, element: impl IntoElement) -> AnyElement {
    let wrapper = div().child(element);
    if !animate {
        return wrapper.into_any_element();
    }
    let m = crate::motion::tokens(cx);
    crate::motion::enter(("dashboard-card", index), m.stagger * index as u32, m.card, m.rise_card, wrapper)
}

impl Render for Dashboard {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let (role, name) = (state(cx).role, state(cx).user_name.clone());
        // The cards enter one after another the first time the numbers are drawn, and for as long as that takes; never again.
        let animate = if matches!(self.load, Load::Ready(_)) {
            let window = crate::motion::entrance_window(cx);
            self.first_shown.get_or_insert_with(std::time::Instant::now).elapsed() < window
        } else {
            false
        };
        let description = if role == Role::Admin {
            t(cx).dashboard_admin_desc.to_string()
        } else {
            i18n::staff_desc(state(cx).lang, name.split(' ').next().unwrap_or(""))
        };
        let header = self.header(role, description, cx).into_any_element();
        let body: AnyElement = match &self.load {
            Load::Loading => StatePanel::loading(cx).into_any_element(),
            Load::Failed(e) => {
                let this = cx.entity();
                let message = error_message(state(cx).lang, e);
                StatePanel::error(cx, message, move |_, cx| this.update(cx, |d, cx| d.refresh(cx))).into_any_element()
            }
            Load::Ready(summary) => match (role, &summary.admin, &summary.staff) {
                (Role::Admin, Some(a), _) => self.admin_view(cx, a, summary.badges.map_or(0, |b| b.purchases), animate).into_any_element(),
                (Role::Staff, _, Some(st)) => self.staff_view(cx, st, animate).into_any_element(),
                // The server's answer does not fit the role we think we have: say so instead of showing nothing.
                _ => StatePanel::no_access(cx).into_any_element(),
            },
        };
        div().flex().flex_col().gap(px(theme::PANEL_GAP)).child(header).child(body)
    }
}
