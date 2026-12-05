//! Purchase requests: the list with status counts, search and (Admin) requester filter; the detail with its progress and
//! every action (edit draft, submit, cancel, approve, reject with a reason, receive); the new and edit forms.
//! Same data and rules as the web Purchase pages. What may be done now comes from the server (`allowedActions`): this only
//! shows it. A request is received once and in full. Staff see their own requests and no price, supplier, code or stock
//! numbers, because the server leaves them out.
//! shortcut: the help card of the web form ("how it works") is not repeated here.

use std::rc::Rc;
use std::sync::Arc;

use ezi_core::api::{ApiError, Client, ListMeta};
use ezi_core::format::{format_date, format_date_time, format_number};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{Purchase, PurchaseStatus};
use ezi_core::theme::{self, Token};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::{Disableable, IndexPath};
use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::item_form::Done;
use crate::attachments::AttachmentsCard;
use crate::load::Load;
use crate::purchase_form::{PurchaseForm, ReceiveForm};
use crate::reorder::ReorderForm;
use crate::reason::ReasonPrompt;
use crate::state::{color, state, t};
use crate::widgets::{confirm, toast, Badge, Callback, Cell, Chip, Column, DataTable, Paging, StatePanel, ToastKind, Tone, action_button, breadcrumb, detail, detail_half, detail_header, icon, page_header, person, progress_step, record_number, section_card, section_title, AlertBanner};

/// Rows per page: the dense layout of the redesign (PRD_REDESIGN.md 10.2).
const PAGE_SIZE: u32 = 8;
/// The status chips, in the web's order. "" is All; "Rejected,Cancelled" is the closed tab (the filter takes a comma list).
const CHIPS: [&str; 5] = ["", "Pending Approval", "Approved", "Received", "Rejected,Cancelled"];
/// Drafts have no chip of their own; one shows while the list is filtered to them (after reorder drafts).
const DRAFT: &str = "Draft";

type Choice = Entity<SelectState<SearchableVec<String>>>;

enum View {
    List,
    Detail(i64),
    Form(Entity<PurchaseForm>),
    Receive(Entity<ReceiveForm>),
    Reject(Entity<ReasonPrompt>),
    Reorder(Entity<ReorderForm>),
}

pub fn status_tone(status: PurchaseStatus) -> Tone {
    match status {
        PurchaseStatus::PendingApproval | PurchaseStatus::Approved => Tone::Info,
        PurchaseStatus::Received => Tone::Success,
        PurchaseStatus::Draft | PurchaseStatus::Rejected | PurchaseStatus::Cancelled => Tone::Neutral,
    }
}

fn chip_status(chip: &str) -> Option<PurchaseStatus> {
    match chip {
        "Pending Approval" => Some(PurchaseStatus::PendingApproval),
        "Approved" => Some(PurchaseStatus::Approved),
        "Received" => Some(PurchaseStatus::Received),
        _ => None,
    }
}

pub struct PurchasesPage {
    client: Arc<Client>,
    admin: bool,
    view: View,
    search: Entity<InputState>,
    chip: &'static str,
    /// The chip chosen before this one, and a count of choices: the fade between them plays once per choice.
    prev_chip: &'static str,
    chip_epoch: u32,
    requester_select: Option<Choice>,
    /// (id, name) pairs behind `requester_select`.
    requesters: Vec<(i64, String)>,
    requester: Option<i64>,
    page: u32,
    list: Load<(Vec<Purchase>, ListMeta)>,
    list_generation: u32,
    /// The count on each chip, in `CHIPS` order, from the list's own meta (one row per request is enough).
    counts: Vec<Option<u32>>,
    detail: Load<Purchase>,
    detail_generation: u32,
    /// The receipts of the record on screen (Admin); the card keeps its own list.
    attachments: Option<Entity<AttachmentsCard>>,
    busy: bool,
    route: crate::motion::RouteTracker,
    _subscriptions: Vec<Subscription>,
}

impl PurchasesPage {
    pub fn new(client: Arc<Client>, admin: bool, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder(t(cx).purchases_search_placeholder.to_string()));
        let sub = cx.subscribe_in(&search, window, |this, _, ev: &InputEvent, _, cx| {
            if let InputEvent::Change = ev {
                this.page = 1;
                this.fetch_list(cx);
            }
        });
        let mut page = PurchasesPage {
            client,
            admin,
            view: View::List,
            search,
            chip: "",
            prev_chip: "",
            chip_epoch: 0,
            requester_select: None,
            requesters: Vec::new(),
            requester: None,
            page: 1,
            list: Load::Loading,
            list_generation: 0,
            counts: vec![None; CHIPS.len()],
            detail: Load::Loading,
            detail_generation: 0,
            attachments: None,
            busy: false,
            route: Default::default(),
            _subscriptions: vec![sub],
        };
        page.show_list(window, cx);
        page
    }

    /// Back to the list, with the rows and the counts fetched again (the shell calls this when the page is opened).
    pub fn show_list(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.view = View::List;
        self.prev_chip = self.chip;
        self.fetch_list(cx);
        self.fetch_counts(window, cx);
    }

    fn dirty(&self, cx: &App) -> bool {
        !self.search.read(cx).value().trim().is_empty() || !self.chip.is_empty() || self.requester.is_some()
    }

    fn fetch_list(&mut self, cx: &mut Context<Self>) {
        self.list_generation += 1;
        let (generation, client, page, chip, requester) = (self.list_generation, self.client.clone(), self.page, self.chip, self.requester);
        let search = self.search.read(cx).value().trim().to_string();
        if !matches!(self.list, Load::Ready(_)) {
            self.list = Load::Loading;
        }
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let (page, size, requester) = (page.to_string(), PAGE_SIZE.to_string(), requester.map(|r| r.to_string()));
                    let mut q = vec![("page", page.as_str()), ("pageSize", size.as_str()), ("sort", "number:desc")];
                    if !search.is_empty() {
                        q.push(("search", search.as_str()));
                    }
                    if !chip.is_empty() {
                        q.push(("status", chip));
                    }
                    if let Some(r) = &requester {
                        q.push(("requesterId", r.as_str()));
                    }
                    client.purchases(&q).map(|s| {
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

    /// One tiny read per chip for its count, and (Admin, once) the people for the requester filter.
    fn fetch_counts(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (client, admin, need_people) = (self.client.clone(), self.admin, self.requester_select.is_none());
        cx.spawn_in(window, async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let counts: Vec<Option<u32>> = CHIPS
                        .iter()
                        .map(|chip| {
                            let mut q = vec![("pageSize", "1")];
                            if !chip.is_empty() {
                                q.push(("status", chip));
                            }
                            client.purchases(&q).ok().and_then(|s| s.meta.map(|m| m.total))
                        })
                        .collect();
                    let people = if admin && need_people { client.all_people().ok() } else { None };
                    (counts, people)
                })
                .await;
            this.update_in(cx, |this, window, cx| {
                let (counts, people) = result;
                this.counts = counts;
                if let (Some(people), None) = (people, &this.requester_select) {
                    let people: Vec<(i64, String)> = people.into_iter().map(|u| (u.id, u.name)).collect();
                    let labels: Vec<String> = std::iter::once(t(cx).purchases_all_requesters.to_string()).chain(people.iter().map(|(_, n)| n.clone())).collect();
                    let select = cx.new(|cx| SelectState::new(SearchableVec::new(labels), Some(IndexPath::default()), window, cx));
                    this._subscriptions.push(cx.subscribe_in(&select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
                        let SelectEvent::Confirm(label) = ev;
                        this.requester = label.as_ref().and_then(|l| this.requesters.iter().find(|(_, n)| n == l)).map(|(id, _)| *id);
                        this.page = 1;
                        this.fetch_list(cx);
                    }));
                    this.requesters = people;
                    this.requester_select = Some(select);
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn clear_filters(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        (self.chip, self.requester, self.page) = ("", None, 1);
        self.search.update(cx, |s, cx| s.set_value("", window, cx));
        if let Some(select) = &self.requester_select {
            select.update(cx, |s, cx| s.set_selected_index(Some(IndexPath::default()), window, cx));
        }
        self.fetch_list(cx);
    }

    /// The list narrowed to what waits for approval (the dashboard's "Review").
    pub fn show_pending(&mut self, cx: &mut Context<Self>) {
        (self.prev_chip, self.chip, self.page) = (self.chip, CHIPS[1], 1);
        self.view = View::List;
        self.fetch_list(cx);
    }

    fn open_detail(&mut self, id: i64, cx: &mut Context<Self>) {
        self.view = View::Detail(id);
        self.detail = Load::Loading;
        self.attachments = None;
        self.detail_generation += 1;
        let (generation, client) = (self.detail_generation, self.client.clone());
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.purchase(id) }).await;
            this.update(cx, |this, cx| {
                if this.detail_generation == generation {
                    this.attachments = result.as_ref().ok().filter(|_| this.admin).map(|p| cx.new(|_| AttachmentsCard::new(this.client.clone(), format!("/purchase-requests/{id}"), p.attachments.clone())));
                    this.detail = Load::from_result(result);
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// What a form calls when it ends: `Some(id)` shows that request, `None` goes back to the list.
    fn finished(&self, cx: &mut Context<Self>) -> Done {
        let this = cx.entity().downgrade();
        Rc::new(move |id, window, cx| {
            this.update(cx, |page, cx| match id {
                Some(id) => page.open_detail(id, cx),
                None => page.show_list(window, cx),
            })
            .ok();
        })
    }

    fn open_form(&mut self, request: Option<Purchase>, window: &mut Window, cx: &mut Context<Self>) {
        let (client, admin, done) = (self.client.clone(), self.admin, self.finished(cx));
        self.view = View::Form(cx.new(|cx| PurchaseForm::new(client, request, admin, done, window, cx)));
        cx.notify();
    }

    fn open_receive(&mut self, request: Purchase, window: &mut Window, cx: &mut Context<Self>) {
        let (client, done) = (self.client.clone(), self.finished(cx));
        self.view = View::Receive(cx.new(|cx| ReceiveForm::new(client, request, done, window, cx)));
        cx.notify();
    }

    fn open_reorder(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let page = cx.entity().downgrade();
        let (created, cancelled) = (page.clone(), page);
        // The new drafts: the list filtered to Draft, as the web does.
        let on_created: Callback = Rc::new(move |window, cx| {
            created.update(cx, |p, cx| {
                (p.prev_chip, p.chip, p.page) = (p.chip, DRAFT, 1);
                // The new drafts must not be hidden by an older search or requester filter.
                p.search.update(cx, |s, cx| s.set_value("", window, cx));
                p.requester = None;
                if let Some(select) = &p.requester_select {
                    select.update(cx, |s, cx| s.set_selected_index(Some(IndexPath::default().row(0)), window, cx));
                }
                p.show_list(window, cx);
            })
            .ok();
        });
        let on_cancel: Callback = Rc::new(move |window, cx| {
            cancelled.update(cx, |p, cx| p.show_list(window, cx)).ok();
        });
        let client = self.client.clone();
        self.view = View::Reorder(cx.new(|cx| ReorderForm::new(client, on_created, on_cancel, window, cx)));
        cx.notify();
    }

    fn open_reject(&mut self, request: &Purchase, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let (id, client) = (request.id, self.client.clone());
        let page = cx.entity().downgrade();
        let (done_page, cancel_page) = (page.clone(), page);
        let on_done: Callback = Rc::new(move |window, cx| {
            let text = t(cx).purchases_rejected;
            toast(window, cx, ToastKind::Success, text);
            done_page.update(cx, |p, cx| p.open_detail(id, cx)).ok();
        });
        let on_cancel: Callback = Rc::new(move |_, cx| {
            cancel_page.update(cx, |p, cx| p.open_detail(id, cx)).ok();
        });
        let run = Arc::new(move |reason: String| client.reject_purchase(id, &reason).map(|_| ()));
        let title = i18n::purchase_reject_title(lang, &request.number);
        self.view = View::Reject(cx.new(|cx| ReasonPrompt::new(title, s.purchases_reject_body, s.purchases_reject_confirm, true, run, on_done, on_cancel, window, cx)));
        cx.notify();
    }

    /// `submit`, `approve` or `cancel`: one call, then the detail shows the request as the server now has it.
    fn act(&mut self, id: i64, action: &'static str, message: &'static str, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        cx.notify();
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result: Result<_, ApiError> = cx.background_executor().spawn(async move { client.purchase_action(id, action) }).await;
            this.update_in(cx, |this, window, cx| {
                this.busy = false;
                match result {
                    Ok(_) => {
                        toast(window, cx, ToastKind::Success, message);
                        this.open_detail(id, cx);
                    }
                    Err(e) => {
                        let text = error_message(state(cx).lang, &e);
                        toast(window, cx, ToastKind::Error, text);
                        cx.notify();
                    }
                }
            })
            .ok();
        })
        .detach();
    }

    fn confirm_cancel(&mut self, request: &Purchase, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let this = cx.entity();
        let id = request.id;
        confirm(window, cx, i18n::purchase_cancel_title(lang, &request.number), s.purchases_cancel_body, s.purchases_cancel, true, move |window, cx| {
            this.update(cx, |page, cx| page.act(id, "cancel", t(cx).purchases_cancelled, window, cx));
        });
    }
}

/// Step shown on the progress card (0-based), or None once the request is rejected or cancelled (`purchaseStep` in the web app).
fn purchase_step(status: PurchaseStatus) -> Option<usize> {
    match status {
        PurchaseStatus::Draft | PurchaseStatus::PendingApproval => Some(0),
        PurchaseStatus::Approved => Some(1),
        PurchaseStatus::Received => Some(2),
        PurchaseStatus::Rejected | PurchaseStatus::Cancelled => None,
    }
}

impl PurchasesPage {
    fn render_list(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let admin = self.admin;
        let this = cx.entity();

        let body: AnyElement = match &self.list {
            Load::Loading => StatePanel::loading(cx).into_any_element(),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let this = this.clone();
                StatePanel::error(cx, message, move |_, cx| this.update(cx, |p, cx| p.fetch_list(cx))).into_any_element()
            }
            Load::Ready((rows, meta)) => {
                let first = if admin { Column::new(s.purchases_col_requester).width(theme::COL_STATUS_WIDE) } else { Column::new(s.purchases_col_number).width(theme::COL_NUMBER) };
                let columns = vec![first, Column::new(s.purchases_col_items), Column::new(s.purchases_col_needed_by).width(theme::COL_CATEGORY), Column::new(s.purchases_col_status).width(theme::COL_STATUS_WIDE)];
                let cells: Vec<Vec<Cell>> = rows
                    .iter()
                    .map(|p| {
                        let who: Cell = if admin { Cell::Element(person(cx, &p.requester_name, &p.number).into_any_element()) } else { Cell::Element(record_number(cx, &p.number).into_any_element()) };
                        vec![who, p.line_summary.clone().into(), format_date(&p.needed_by).into(), Badge::new(status_tone(p.status), i18n::purchase_status_label(lang, p.status)).into()]
                    })
                    .collect();
                let ids: Vec<i64> = rows.iter().map(|p| p.id).collect();
                let empty: AnyElement = if self.dirty(cx) {
                    let this = this.clone();
                    StatePanel::action(s.purchases_empty_filtered, "", s.common_clear, move |w, cx| this.update(cx, |p, cx| p.clear_filters(w, cx))).into_any_element()
                } else {
                    let this = this.clone();
                    StatePanel::action(s.purchases_empty_title, if admin { s.purchases_empty_admin_body } else { s.purchases_empty_staff_body }, s.purchases_new.trim_start_matches("+ "), move |w, cx| this.update(cx, |p, cx| p.open_form(None, w, cx))).into_any_element()
                };
                let (this_page, this_row) = (this.clone(), this.clone());
                DataTable::new("purchases", columns)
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

        let chips = CHIPS.iter().take(CHIPS.len() - 1).enumerate().map(|(i, &value)| {
            let label = match (value, chip_status(value)) {
                ("", _) => s.purchases_tab_all.to_string(),
                (_, Some(status)) => i18n::purchase_status_label(lang, status).to_string(),
                _ => s.purchases_tab_closed.to_string(),
            };
            let text = match self.counts.get(i).copied().flatten() {
                Some(n) => format!("{label} {n}"),
                None => label,
            };
            let page = this.clone();
            let change = match (self.chip_epoch, value == self.chip, value == self.prev_chip) {
                (0, _, _) => None,
                (e, true, false) => Some((e, true)),
                (e, false, true) => Some((e, false)),
                _ => None,
            };
            Chip::new(SharedString::from(format!("purchase-chip-{i}")), text, self.chip == value, move |_, cx| {
                page.update(cx, |this, cx| {
                    (this.prev_chip, this.chip, this.chip_epoch, this.page) = (this.chip, value, this.chip_epoch + 1, 1);
                    this.fetch_list(cx);
                })
            })
            .change(change)
        });

        let draft = (self.chip == DRAFT).then(|| Chip::new("purchase-chip-draft", i18n::purchase_status_label(lang, PurchaseStatus::Draft), true, |_, _| {}));

        let tab = |id: &'static str, label: &'static str, closed: bool| {
            let page = this.clone();
            Chip::new(id, label, (self.chip == CHIPS[4]) == closed, move |_, cx| {
                page.update(cx, |this, cx| {
                    (this.prev_chip, this.chip, this.page) = (this.chip, if closed { CHIPS[4] } else { CHIPS[0] }, 1);
                    this.fetch_list(cx);
                })
            })
        };
        let add = action_button("purchase-new", s.purchases_new.trim_start_matches("+ "), Some(IconName::Plus), true).on_click(cx.listener(|this, _, w, cx| this.open_form(None, w, cx)));
        let mut header_actions = vec![add.into_any_element()];
        if admin {
            let reorder = action_button("purchase-reorder", s.purchases_reorder_action, None, false).on_click(cx.listener(|this, _, w, cx| this.open_reorder(w, cx)));
            header_actions.insert(0, reorder.into_any_element());
        }
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(page_header(cx, s.purchases_title, if admin { s.purchases_desc_admin } else { s.purchases_desc_staff }, header_actions))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(theme::SPACE_3))
                    .child(div().flex().gap(px(theme::LOGO_GAP)).child(tab("purchase-tab-all", s.purchases_tab_all, false)).child(tab("purchase-tab-closed", s.purchases_tab_closed, true)))
                    .child(div().flex_1().min_w(px(theme::FILTER_SEARCH_WIDTH)).child(Input::new(&self.search).large().prefix(icon(cx, IconName::Search, theme::ICON, Token::MutedForeground))))
                    .children(self.requester_select.as_ref().map(|sel| div().w(px(theme::FILTER_SELECT_WIDTH)).child(Select::new(sel).large()))),
            )
            .when(!(self.chip == CHIPS[4]), |d| d.child(div().flex().flex_wrap().gap(px(theme::LOGO_GAP)).children(chips).children(draft)))
            .child(body)
            .into_any_element()
    }

    fn render_detail(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let admin = self.admin;
        let this = cx.entity();
        let content: AnyElement = match &self.detail {
            Load::Loading => StatePanel::loading(cx).into_any_element(),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let id = if let View::Detail(id) = self.view { id } else { 0 };
                let this = this.clone();
                StatePanel::error(cx, message, move |_, cx| this.update(cx, |p, cx| p.open_detail(id, cx))).into_any_element()
            }
            Load::Ready(p) => {
                let dash = |v: &str| if v.is_empty() { "-".to_string() } else { v.to_string() };
                let date = |d: &Option<String>| d.as_deref().map(format_date).unwrap_or_else(|| "-".into());
                let details = section_card(cx).child(section_title(cx, s.purchases_detail_title)).child(
                    div()
                        .flex()
                        .flex_wrap()
                        .gap_y(px(theme::SPACE_4))
                        .child(detail_half(cx, s.fields_requester, p.requester_name.clone()))
                        .child(detail_half(cx, s.purchases_created_on, format_date_time(&p.created_at)))
                        .child(detail_half(cx, s.purchases_needed_by, format_date(&p.needed_by)))
                        .when(admin && p.supplier_id.is_some(), |d| d.child(detail_half(cx, s.purchases_suggested_supplier, p.supplier_name.clone())))
                        .child(detail(cx, s.purchases_reason, dash(&p.reason)).w_full())
                        .when(!p.notes.is_empty(), |d| d.child(detail(cx, s.purchases_note, p.notes.clone()).w_full()))
                        .when(p.approved_by.is_some(), |d| d.child(detail_half(cx, if p.status == PurchaseStatus::Rejected { s.purchases_rejected_by } else { s.purchases_approved_by }, format!("{} · {}", p.approved_by_name, date(&p.approved_at)))))
                        .when(!p.reject_reason.is_empty(), |d| d.child(detail(cx, s.purchases_reject_reason, p.reject_reason.clone()).w_full()))
                        .when(p.received_at.is_some(), |d| d.child(detail_half(cx, s.purchases_received_on, date(&p.received_at))))
                        .when(p.received_by.is_some(), |d| d.child(detail_half(cx, s.purchases_received_by, p.received_by_name.clone())))
                        .children(p.transaction_number.clone().filter(|n| admin && !n.is_empty()).map(|n| detail_half(cx, s.purchases_transaction, n))),
                );
                let mut columns = vec![Column::new(s.purchases_col_item), Column::new(s.purchases_col_qty).right().width(theme::COL_MINIMUM)];
                if admin {
                    columns.extend([Column::new(s.purchases_col_stock_now).right().width(theme::COL_MINIMUM), Column::new(s.purchases_col_minimum).right().width(theme::COL_MINIMUM), Column::new(s.purchases_col_last_price).right().width(theme::COL_DATE_SHORT)]);
                }
                let rows: Vec<Vec<Cell>> = p
                    .lines
                    .iter()
                    .map(|l| {
                        // A new item is tagged, with its area and kind after the name (rows are one line high).
                        let name: Cell = match &l.new_item {
                            Some(n) => format!("{}  ·  {}  ·  {}", l.item_name, s.purchases_new_item_tag, if n.subcategory_name.is_empty() { n.category_name.clone() } else { format!("{} / {}", n.category_name, n.subcategory_name) }).into(),
                            None => l.item_name.clone().into(),
                        };
                        let mut row: Vec<Cell> = vec![name, format!("{} {}", format_number(l.quantity), l.unit).into()];
                        if admin {
                            row.push(l.current_stock.map_or("-".to_string(), format_number).into());
                            row.push(l.minimum_stock.map_or("-".to_string(), format_number).into());
                            row.push(l.last_purchase_price.map_or("-".to_string(), |v| format!("Rp {}", format_number(v))).into());
                        }
                        row
                    })
                    .collect();

                let step = purchase_step(p.status);
                let steps = [
                    (s.purchases_step_submitted, i18n::loan_step_submitted_body(lang, &p.requester_name, &format_date(&p.created_at))),
                    (s.purchases_step_approved, s.purchases_step_approved_body.to_string()),
                    (s.purchases_step_received, s.purchases_step_received_body.to_string()),
                ];
                let progress_note = match p.status {
                    PurchaseStatus::Rejected => Some(s.purchases_rejected_note),
                    PurchaseStatus::Cancelled => Some(s.purchases_cancelled_note),
                    PurchaseStatus::Draft => Some(s.purchases_draft_note),
                    _ => None,
                };
                let step_rows = steps.into_iter().enumerate().map(|(i, (title, body))| {
                    let done = if i == 0 { p.status != PurchaseStatus::Draft } else { step.is_some_and(|c| c > i) || (p.status == PurchaseStatus::Received && i == 2) };
                    let current = step == Some(i) && !done;
                    let mark = if done { s.purchases_step_done } else if current { s.purchases_step_current } else { s.purchases_step_upcoming };
                    progress_step(cx, done, current, format!("{title}{mark}"), body)
                });
                let progress = section_card(cx)
                    .child(section_title(cx, s.purchases_progress))
                    .children(step_rows)
                    .children(progress_note.map(|n| div().text_size(px(theme::TEXT_LABEL)).text_color(color(cx, Token::MutedForeground)).child(n)));
                let head = div().px(px(theme::CARD_PADDING)).py(px(theme::SPACE_3)).child(section_title(cx, s.purchases_items_card));

                // The lines table has up to five columns, so it runs the full width under the details and progress cards.
                div()
                    .flex()
                    .flex_col()
                    .gap(px(theme::PANEL_GAP))
                    .when(admin && p.receipt_voided, |d| d.child(AlertBanner::warning(s.purchases_receipt_voided)))
                    .child(
                        div()
                            .flex()
                            .items_start()
                            .gap(px(theme::PANEL_GAP))
                            .child(div().flex_1().min_w_0().child(details))
                            .child(div().flex().flex_col().flex_none().w(px(theme::SIDE_CARD_WIDTH)).gap(px(theme::PANEL_GAP)).child(progress).when(p.can("approve"), |d| d.child(AlertBanner::info(s.purchases_approve_info)))),
                    )
                    .child(DataTable::new("purchase-lines", columns).head(head).rows(rows))
                    .children(self.attachments.clone())
                    .into_any_element()
            }
        };

        // The buttons are what the server allows for this request and this user right now.
        let mut actions: Vec<AnyElement> = Vec::new();
        let (number, badges) = match &self.detail {
            Load::Ready(p) => {
                let (busy, id) = (self.busy, p.id);
                let button = |id: &'static str, label: &'static str, primary: bool| action_button(id, label, None, primary).disabled(busy);
                if p.can("edit") {
                    let r = p.clone();
                    actions.push(button("purchase-edit", s.purchases_edit_draft, false).on_click(cx.listener(move |this, _, w, cx| this.open_form(Some(r.clone()), w, cx))).into_any_element());
                }
                if p.can("submit") {
                    actions.push(button("purchase-do-submit", s.purchases_submit, true).on_click(cx.listener(move |this, _, w, cx| this.act(id, "submit", t(cx).purchases_submitted, w, cx))).into_any_element());
                }
                if p.can("cancel") {
                    let r = p.clone();
                    actions.push(button("purchase-cancel-request", s.purchases_cancel, false).on_click(cx.listener(move |this, _, w, cx| this.confirm_cancel(&r, w, cx))).into_any_element());
                }
                if p.can("reject") {
                    let r = p.clone();
                    actions.push(button("purchase-reject", s.purchases_reject, false).on_click(cx.listener(move |this, _, w, cx| this.open_reject(&r, w, cx))).into_any_element());
                }
                if p.can("approve") {
                    actions.push(button("purchase-approve", s.purchases_approve, true).on_click(cx.listener(move |this, _, w, cx| this.act(id, "approve", t(cx).purchases_approved, w, cx))).into_any_element());
                }
                if p.can("receive") {
                    let r = p.clone();
                    actions.push(button("purchase-receive", s.purchases_receive, true).on_click(cx.listener(move |this, _, w, cx| this.open_receive(r.clone(), w, cx))).into_any_element());
                }
                (p.number.clone(), vec![Badge::new(status_tone(p.status), i18n::purchase_status_label(lang, p.status)).into_any_element()])
            }
            _ => (String::new(), Vec::new()),
        };
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(breadcrumb(cx, "purchase-back", s.purchases_title, number.clone(), move |w, cx| this.update(cx, |p, cx| p.show_list(w, cx))))
            .when(!number.is_empty(), |d| d.child(detail_header(cx, number, badges, "", actions)))
            .child(content)
            .into_any_element()
    }
}

impl Render for PurchasesPage {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let tag = match &self.view {
            View::List => 0,
            View::Detail(id) => (1 << 32) | *id as u64,
            View::Form(_) => 2,
            View::Receive(_) => 3,
            View::Reject(_) => 4,
            View::Reorder(_) => 5,
        };
        let element = match &self.view {
            View::List => self.render_list(cx),
            View::Detail(_) => self.render_detail(cx),
            View::Form(form) => form.clone().into_any_element(),
            View::Receive(form) => form.clone().into_any_element(),
            View::Reject(prompt) => prompt.clone().into_any_element(),
            View::Reorder(form) => form.clone().into_any_element(),
        };
        crate::motion::routed(cx, "purchases", self.route.epoch(tag), element)
    }
}
