//! Stock transactions (Admin only): the list with search, type and status filters, the detail with its lines, the three
//! forms (incoming, outgoing, adjustment) and the void with a reason. Same data and rules as the web Stock pages.
//! shortcut: a row opens the detail, where Void is (the web also has a row menu); the list has no User column and no
//! sorting by header.

use std::rc::Rc;
use std::sync::Arc;

use ezi_core::api::{Client, ListMeta};
use ezi_core::format::{format_date, format_date_time, format_number};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::StockTx;
use ezi_core::theme::{self, Token};
use gpui_kit::component::button::*;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::IndexPath;
use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::lines::LineMode;
use crate::attachments::AttachmentsCard;
use crate::load::Load;
use crate::reason::ReasonPrompt;
use crate::state::{color, state, t};
use crate::stock_form::{AdjustForm, MoveForm, OpenItem};
use crate::widgets::{toast, Badge, Callback, Cell, Column, DataTable, Paging, StatePanel, ToastKind, Tone, action_button, breadcrumb, detail, detail_header, icon, item_name, page_header, section_card, section_title};

/// Rows per page: the dense layout of the redesign (PRD_REDESIGN.md 10.2).
const PAGE_SIZE: u32 = 8;
const TYPES: [&str; 6] = ["IN", "OUT", "ADJUSTMENT", "LOAN_ISSUE", "LOAN_RETURN", "REVERSAL"];

type Choice = Entity<SelectState<SearchableVec<String>>>;

enum View {
    List,
    Detail(i64),
    Move(Entity<MoveForm>),
    Adjust(Entity<AdjustForm>),
    Void(Entity<ReasonPrompt>),
}

fn status_tone(status: &str) -> Tone {
    if status == "Voided" { Tone::Neutral } else { Tone::Success }
}

impl EventEmitter<OpenItem> for StockPage {}

pub struct StockPage {
    adjust_events: Option<Subscription>,
    client: Arc<Client>,
    view: View,
    search: Entity<InputState>,
    type_select: Choice,
    status_select: Choice,
    kind: Option<&'static str>,
    status: Option<&'static str>,
    page: u32,
    list: Load<(Vec<StockTx>, ListMeta)>,
    list_generation: u32,
    detail: Load<StockTx>,
    detail_generation: u32,
    /// The receipts of the record on screen (Admin); the card keeps its own list.
    attachments: Option<Entity<AttachmentsCard>>,
    route: crate::motion::RouteTracker,
    _subscriptions: Vec<Subscription>,
}

fn choice(labels: Vec<String>, window: &mut Window, cx: &mut Context<StockPage>) -> Choice {
    cx.new(|cx| SelectState::new(SearchableVec::new(labels), Some(IndexPath::default()), window, cx))
}

impl StockPage {
    pub fn new(client: Arc<Client>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let s = t(cx);
        let type_labels = std::iter::once(s.stock_all_types.to_string()).chain(TYPES.iter().map(|k| i18n::tx_type_label(state(cx).lang, k))).collect();
        let status_labels = vec![s.stock_all_statuses.to_string(), s.status_tx_status_posted.to_string(), s.status_tx_status_voided.to_string()];
        let (type_select, status_select) = (choice(type_labels, window, cx), choice(status_labels, window, cx));
        let search = cx.new(|cx| InputState::new(window, cx).placeholder(s.stock_search_placeholder.to_string()));
        let mut subs = Vec::new();
        subs.push(cx.subscribe_in(&search, window, |this, _, ev: &InputEvent, _, cx| {
            if let InputEvent::Change = ev {
                this.page = 1;
                this.fetch_list(cx);
            }
        }));
        subs.push(cx.subscribe_in(&type_select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
            if let SelectEvent::Confirm(Some(label)) = ev {
                let lang = state(cx).lang;
                this.kind = TYPES.into_iter().find(|k| i18n::tx_type_label(lang, k) == *label);
                this.page = 1;
                this.fetch_list(cx);
            }
        }));
        subs.push(cx.subscribe_in(&status_select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
            if let SelectEvent::Confirm(Some(label)) = ev {
                let s = t(cx);
                this.status = if label == s.status_tx_status_posted { Some("Posted") } else if label == s.status_tx_status_voided { Some("Voided") } else { None };
                this.page = 1;
                this.fetch_list(cx);
            }
        }));
        let mut page = StockPage {
            adjust_events: None,
            client,
            view: View::List,
            search,
            type_select,
            status_select,
            kind: None,
            status: None,
            page: 1,
            list: Load::Loading,
            list_generation: 0,
            detail: Load::Loading,
            detail_generation: 0,
            attachments: None,
            route: Default::default(),
            _subscriptions: subs,
        };
        page.fetch_list(cx);
        page
    }

    /// Back to the list, with the rows fetched again (the shell calls this when the page is opened).
    pub fn show_list(&mut self, cx: &mut Context<Self>) {
        self.view = View::List;
        self.fetch_list(cx);
    }

    fn dirty(&self, cx: &App) -> bool {
        !self.search.read(cx).value().trim().is_empty() || self.kind.is_some() || self.status.is_some()
    }

    fn fetch_list(&mut self, cx: &mut Context<Self>) {
        self.list_generation += 1;
        let (generation, client, page) = (self.list_generation, self.client.clone(), self.page);
        let (search, kind, status) = (self.search.read(cx).value().trim().to_string(), self.kind, self.status);
        if !matches!(self.list, Load::Ready(_)) {
            self.list = Load::Loading;
        }
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let (page, size) = (page.to_string(), PAGE_SIZE.to_string());
                    let mut q = vec![("page", page.as_str()), ("pageSize", size.as_str()), ("sort", "date:desc")];
                    if !search.is_empty() {
                        q.push(("search", search.as_str()));
                    }
                    if let Some(k) = kind {
                        q.push(("type", k));
                    }
                    if let Some(s) = status {
                        q.push(("status", s));
                    }
                    client.stock_transactions(&q).map(|s| {
                        let meta = s.meta.unwrap_or(ListMeta { page: 1, page_size: PAGE_SIZE, total: s.data.len() as u32 });
                        (s.data, meta)
                    })
                })
                .await;
            this.update(cx, |this, cx| {
                if this.list_generation == generation {
                    this.list = Load::from_result(result);
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    fn clear_filters(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        (self.kind, self.status, self.page) = (None, None, 1);
        self.search.update(cx, |s, cx| s.set_value("", window, cx));
        for select in [&self.type_select, &self.status_select] {
            select.update(cx, |s, cx| s.set_selected_index(Some(IndexPath::default()), window, cx));
        }
        self.fetch_list(cx);
    }

    /// The empty incoming-stock form (the dashboard's button).
    pub fn incoming(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.open_move(LineMode::In, window, cx);
    }

    pub fn outgoing(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.open_move(LineMode::Out, window, cx);
    }

    /// The outgoing form with this item already on it (from a scan).
    pub fn outgoing_with(&mut self, item_id: i64, window: &mut Window, cx: &mut Context<Self>) {
        self.open_move(LineMode::Out, window, cx);
        if let View::Move(form) = &self.view {
            form.update(cx, |f, cx| f.preset(item_id, cx));
        }
    }

    fn open_detail(&mut self, id: i64, cx: &mut Context<Self>) {
        self.view = View::Detail(id);
        self.detail = Load::Loading;
        self.attachments = None;
        self.detail_generation += 1;
        let (generation, client) = (self.detail_generation, self.client.clone());
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.stock_transaction(id) }).await;
            this.update(cx, |this, cx| {
                if this.detail_generation == generation {
                    this.attachments = result.as_ref().ok().filter(|tx| tx.kind == "IN").map(|tx| cx.new(|_| AttachmentsCard::new(this.client.clone(), format!("/stock/transactions/{id}"), tx.attachments.clone())));
                    this.detail = Load::from_result(result);
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// What a form calls when it finishes or is cancelled: back to the list with fresh rows.
    fn back_to_list(&self, cx: &mut Context<Self>) -> Callback {
        let this = cx.entity().downgrade();
        Rc::new(move |_window, cx| {
            this.update(cx, |page, cx| page.show_list(cx)).ok();
        })
    }

    fn open_move(&mut self, mode: LineMode, window: &mut Window, cx: &mut Context<Self>) {
        let (client, done) = (self.client.clone(), self.back_to_list(cx));
        self.view = View::Move(cx.new(|cx| MoveForm::new(client, mode, done, window, cx)));
        cx.notify();
    }

    fn open_adjust(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (client, done) = (self.client.clone(), self.back_to_list(cx));
        let form = cx.new(|cx| AdjustForm::new(client, done, window, cx));
        self.adjust_events = Some(cx.subscribe(&form, |_, _, ev: &OpenItem, cx| cx.emit(OpenItem(ev.0))));
        self.view = View::Adjust(form);
        cx.notify();
    }

    /// Void asks for a reason first; on success the detail shows the result (the original now voided, with its reversal).
    fn open_void(&mut self, tx: &StockTx, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let (id, client) = (tx.id, self.client.clone());
        let page = cx.entity().downgrade();
        let (done_page, cancel_page) = (page.clone(), page);
        let on_done: Callback = Rc::new(move |window, cx| {
            let text = t(cx).stock_voided;
            toast(window, cx, ToastKind::Success, text);
            done_page.update(cx, |p, cx| p.open_detail(id, cx)).ok();
        });
        let on_cancel: Callback = Rc::new(move |_, cx| {
            cancel_page.update(cx, |p, cx| p.open_detail(id, cx)).ok();
        });
        let run = Arc::new(move |reason: String| client.void_stock(id, &reason).map(|_| ()));
        let title = i18n::void_title(lang, &tx.number);
        self.view = View::Void(cx.new(|cx| ReasonPrompt::new(title, s.stock_void_body, s.stock_void_confirm, true, run, on_done, on_cancel, window, cx)));
        cx.notify();
    }
}

impl StockPage {
    fn render_list(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let this = cx.entity();
        let body: AnyElement = match &self.list {
            Load::Loading => StatePanel::loading(cx).into_any_element(),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let this = this.clone();
                StatePanel::error(cx, message, move |_, cx| this.update(cx, |p, cx| p.fetch_list(cx))).into_any_element()
            }
            Load::Ready((rows, meta)) => {
                let columns = vec![Column::new(s.stock_col_number).width(theme::COL_NUMBER), Column::new(s.stock_col_date).width(theme::COL_DATE_SHORT), Column::new(s.stock_col_type).width(theme::COL_STATUS_WIDE), Column::new(s.stock_col_items), Column::new(s.stock_col_total).right().width(theme::COL_MINIMUM), Column::new(s.stock_col_status).width(theme::COL_NUMBER)];
                let cells: Vec<Vec<Cell>> = rows
                    .iter()
                    .map(|x| {
                        let first = x.lines.first().map_or(String::new(), |l| l.item_name.clone());
                        let items = if x.lines.len() > 1 { format!("{first} {}", i18n::stock_more_items(lang, x.lines.len() - 1)) } else { first };
                        vec![
                            Cell::Element(div().font_family(theme::FONT_MONO).text_size(px(theme::TEXT_META)).text_color(color(cx, Token::Link)).child(x.number.clone()).into_any_element()),
                            format_date(&x.date).into(),
                            Badge::tx_type(lang, &x.kind).into(),
                            // The supplier or destination sits under the item names: one more column would not fit the window.
                            Cell::Element(
                                div()
                                    .min_w_0()
                                    .child(div().truncate().child(items))
                                    .when(!x.party.is_empty(), |d| d.child(div().truncate().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(x.party.clone())))
                                    .into_any_element(),
                            ),
                            if x.kind == "IN" { format!("Rp {}", format_number(x.total)) } else { "-".to_string() }.into(),
                            Badge::new(status_tone(&x.status), i18n::tx_status_label(lang, &x.status)).into(),
                        ]
                    })
                    .collect();
                let ids: Vec<i64> = rows.iter().map(|x| x.id).collect();
                let empty: AnyElement = if self.dirty(cx) {
                    let this = this.clone();
                    StatePanel::action(s.stock_empty_filtered, "", s.common_clear, move |w, cx| this.update(cx, |p, cx| p.clear_filters(w, cx))).into_any_element()
                } else {
                    let this = this.clone();
                    StatePanel::action(s.stock_empty_title, s.stock_empty_body, s.stock_incoming, move |w, cx| this.update(cx, |p, cx| p.open_move(LineMode::In, w, cx))).into_any_element()
                };
                let (this_page, this_row) = (this.clone(), this.clone());
                DataTable::new("stock", columns)
                    .rows(cells)
                    .empty(empty)
                    .paging(Paging { page: meta.page, page_size: meta.page_size, total: meta.total }, move |p, _, cx| {
                        this_page.update(cx, |page, cx| {
                            page.page = p;
                            page.fetch_list(cx);
                        })
                    })
                    .on_row_click(move |i, _, cx| {
                        if let Some(id) = ids.get(i).copied() {
                            this_row.update(cx, |page, cx| page.open_detail(id, cx));
                        }
                    })
                    .into_any_element()
            }
        };
        let actions = vec![
            action_button("stock-adjust", s.stock_adjustment, Some(IconName::SlidersHorizontal), false).on_click(cx.listener(|this, _, w, cx| this.open_adjust(w, cx))).into_any_element(),
            action_button("stock-out", s.stock_outgoing, Some(IconName::ArrowUpFromLine), false).on_click(cx.listener(|this, _, w, cx| this.open_move(LineMode::Out, w, cx))).into_any_element(),
            action_button("stock-in", s.stock_incoming.trim_start_matches("+ "), Some(IconName::Plus), true).on_click(cx.listener(|this, _, w, cx| this.open_move(LineMode::In, w, cx))).into_any_element(),
        ];
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(page_header(cx, s.stock_title, s.stock_description, actions))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(theme::SPACE_3))
                    .child(div().flex_1().min_w(px(theme::FILTER_SEARCH_WIDTH)).child(Input::new(&self.search).large().prefix(icon(cx, IconName::Search, theme::ICON, Token::MutedForeground))))
                    .child(div().w(px(theme::FILTER_STOCK_WIDTH)).child(Select::new(&self.type_select).large()))
                    .child(div().w(px(theme::FILTER_STATUS_WIDTH)).child(Select::new(&self.status_select).large())),
            )
            .child(body)
            .into_any_element()
    }

    fn render_detail(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let this = cx.entity();
        let content: AnyElement = match &self.detail {
            Load::Loading => StatePanel::loading(cx).into_any_element(),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let id = if let View::Detail(id) = self.view { id } else { 0 };
                let this = this.clone();
                StatePanel::error(cx, message, move |_, cx| this.update(cx, |p, cx| p.open_detail(id, cx))).into_any_element()
            }
            Load::Ready(tx) => {
                let incoming = tx.kind == "IN";
                let link = |id: i64, number: String, key: &'static str| {
                    let this = this.clone();
                    Button::new(key).outline().label(number).on_click(move |_, _, cx| this.update(cx, |p, cx| p.open_detail(id, cx)))
                };
                let details = section_card(cx)
                    .child(section_title(cx, s.stock_details_card))
                    .child(
                        div()
                            .flex()
                            .flex_wrap()
                            .gap_x(px(theme::SPACE_6))
                            .gap_y(px(theme::SPACE_3))
                            .child(detail(cx, s.fields_date, format_date(&tx.date)))
                            .child(detail(cx, s.stock_col_user, tx.user_name.clone()))
                            .child(detail(cx, s.stock_col_party, if tx.party.is_empty() { "-".to_string() } else { tx.party.clone() }))
                            .child(detail(cx, s.stock_note_field, if tx.notes.is_empty() { "-".to_string() } else { tx.notes.clone() }))
                            .child(detail(cx, s.stock_recorded_at, format_date_time(&tx.created_at)))
                            .when(!tx.reason.is_empty(), |d| d.child(detail(cx, s.stock_reason_label, tx.reason.clone())))
                            .children(tx.voided_by_id.zip(tx.voided_by_number.clone()).map(|(id, n)| detail(cx, s.stock_voided_by, link(id, n, "stock-voided-by"))))
                            .children(tx.reversal_of_id.zip(tx.reversal_of_number.clone()).map(|(id, n)| detail(cx, s.stock_reversal_of, link(id, n, "stock-reversal-of"))))
                            .children(tx.loan_number.clone().map(|n| detail(cx, s.stock_linked_loan, n))),
                    );
                let mut columns = vec![Column::new(s.stock_col_item), Column::new(s.stock_col_change).right().width(110.), Column::new(s.stock_col_balance).right().width(130.)];
                if incoming {
                    columns.extend([Column::new(s.stock_col_unit_price).right().width(140.), Column::new(s.stock_col_line_total).right().width(150.)]);
                }
                let rows: Vec<Vec<Cell>> = tx
                    .lines
                    .iter()
                    .map(|l| {
                        let tone = if l.quantity_change < 0 { Token::DangerIcon } else { Token::SuccessIcon };
                        let sign = if l.quantity_change > 0 { "+" } else { "" };
                        let mut row = vec![
                            Cell::Element(item_name(cx, l.item_name.clone(), (!l.serials.is_empty()).then(|| l.serials.join(", "))).into_any_element()),
                            Cell::Element(div().text_color(color(cx, tone)).font_weight(FontWeight::SEMIBOLD).child(format!("{sign}{}", format_number(l.quantity_change))).into_any_element()),
                            format_number(l.balance_after).into(),
                        ];
                        if incoming {
                            row.push(format!("Rp {}", format_number(l.unit_price.unwrap_or(0))).into());
                            row.push(format!("Rp {}", format_number(l.total.unwrap_or(0))).into());
                        }
                        row
                    })
                    .collect();
                let badges = vec![
                    Badge::tx_type(lang, &tx.kind).into_any_element(),
                    Badge::new(status_tone(&tx.status), i18n::tx_status_label(lang, &tx.status)).into_any_element(),
                ];
                let void = tx.can_void().then(|| {
                    let tx = tx.clone();
                    action_button("stock-void", s.stock_void, Some(IconName::Ban), false).danger().on_click(cx.listener(move |this, _, window, cx| this.open_void(&tx, window, cx))).into_any_element()
                });
                let back = this.clone();
                let head = div().px(px(theme::CARD_PADDING)).py(px(theme::SPACE_3)).child(section_title(cx, s.stock_lines_card));
                div()
                    .flex()
                    .flex_col()
                    .gap(px(theme::PANEL_GAP))
                    .child(breadcrumb(cx, "stock-back", s.stock_title, tx.number.clone(), move |_, cx| back.update(cx, |p, cx| p.show_list(cx))))
                    .child(detail_header(cx, i18n::stock_detail_title(lang, &tx.number), badges, "", void.into_iter().collect()))
                    .child(details)
                    .child(DataTable::new("stock-lines", columns).head(head).rows(rows))
                    .children(self.attachments.clone())
                    .into_any_element()
            }
        };
        if matches!(self.detail, Load::Ready(_)) {
            return content;
        }
        let back = this.clone();
        div().flex().flex_col().gap(px(theme::PANEL_GAP)).child(breadcrumb(cx, "stock-back", s.stock_title, "", move |_, cx| back.update(cx, |p, cx| p.show_list(cx)))).child(content).into_any_element()
    }
}

impl Render for StockPage {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let tag = match &self.view {
            View::List => 0,
            View::Detail(id) => (1 << 32) | *id as u64,
            View::Move(_) => 2,
            View::Adjust(_) => 3,
            View::Void(_) => 4,
        };
        let element = match &self.view {
            View::List => self.render_list(cx),
            View::Detail(_) => self.render_detail(cx),
            View::Move(form) => form.clone().into_any_element(),
            View::Adjust(form) => form.clone().into_any_element(),
            View::Void(prompt) => prompt.clone().into_any_element(),
        };
        crate::motion::routed(cx, "stock", self.route.epoch(tag), element)
    }
}
