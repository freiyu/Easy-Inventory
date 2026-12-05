//! Loans: the list with status counts, search and (Admin) borrower filter; the detail with its progress and every action
//! (edit draft, submit, cancel, approve, reject with a reason, issue, record return); the new and edit forms.
//! Same data and rules as the web Loans pages. What may be done now comes from the server (`allowedActions`): this only
//! shows it. Staff see their own loans and no stock numbers, price or supplier, because the server leaves them out.
//! shortcut: the status counts and the borrower choices come from the newest 500 loans (like the web page).

use std::rc::Rc;
use std::sync::Arc;

use ezi_core::api::{ApiError, Client, ListMeta};
use ezi_core::format::{format_date, format_date_time, format_number};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{Loan, LoanStatus};
use ezi_core::theme::{self, Token};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::{Disableable, IndexPath};
use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::item_form::Done;
use crate::load::Load;
use crate::loan_form::{IssueForm, LoanForm, ReturnForm};
use crate::reason::ReasonPrompt;
use crate::state::{color, state, t};
use crate::widgets::{confirm, toast, Badge, Callback, Cell, Chip, Column, DataTable, Paging, StatePanel, ToastKind, action_button, breadcrumb, detail, detail_half, detail_header, icon, item_name, page_header, person, progress_step, record_number, section_card, section_title, AlertBanner};

/// Rows per page: the dense layout of the redesign (PRD_REDESIGN.md 10.2).
const PAGE_SIZE: u32 = 8;
/// The status chips, in the web's order. "" is All; "closed" is rejected or cancelled.
const CHIPS: [&str; 7] = ["", "Pending Approval", "Approved", "Borrowed", "Overdue", "Completed", "closed"];

type Choice = Entity<SelectState<SearchableVec<String>>>;

enum View {
    List,
    Detail(i64),
    Form(Entity<LoanForm>),
    Return(Entity<ReturnForm>),
    Issue(Entity<IssueForm>),
    Reject(Entity<ReasonPrompt>),
}

pub struct LoansPage {
    client: Arc<Client>,
    admin: bool,
    view: View,
    search: Entity<InputState>,
    chip: &'static str,
    /// The chip chosen before this one, and a count of choices: the fade between them plays once per choice.
    prev_chip: &'static str,
    chip_epoch: u32,
    borrower_select: Option<Choice>,
    /// (id, name) pairs behind `borrower_select`, with "all" first.
    borrowers: Vec<(i64, String)>,
    borrower: Option<i64>,
    page: u32,
    list: Load<(Vec<Loan>, ListMeta)>,
    list_generation: u32,
    everything: Load<Vec<Loan>>,
    detail: Load<Loan>,
    detail_generation: u32,
    busy: bool,
    route: crate::motion::RouteTracker,
    _subscriptions: Vec<Subscription>,
}

fn chip_matches(chip: &str, status: LoanStatus) -> bool {
    match chip {
        "" => true,
        "closed" => matches!(status, LoanStatus::Rejected | LoanStatus::Cancelled),
        "Borrowed" => matches!(status, LoanStatus::Borrowed | LoanStatus::Overdue),
        "Pending Approval" => status == LoanStatus::PendingApproval,
        "Approved" => status == LoanStatus::Approved,
        "Overdue" => status == LoanStatus::Overdue,
        "Completed" => status == LoanStatus::Completed,
        _ => false,
    }
}

fn chip_status(chip: &str) -> Option<LoanStatus> {
    match chip {
        "Pending Approval" => Some(LoanStatus::PendingApproval),
        "Approved" => Some(LoanStatus::Approved),
        "Borrowed" => Some(LoanStatus::Borrowed),
        "Overdue" => Some(LoanStatus::Overdue),
        "Completed" => Some(LoanStatus::Completed),
        _ => None,
    }
}

impl LoansPage {
    pub fn new(client: Arc<Client>, admin: bool, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder(t(cx).loans_search_placeholder.to_string()));
        let sub = cx.subscribe_in(&search, window, |this, _, ev: &InputEvent, _, cx| {
            if let InputEvent::Change = ev {
                this.page = 1;
                this.fetch_list(cx);
            }
        });
        let mut page = LoansPage {
            client,
            admin,
            view: View::List,
            search,
            chip: "",
            prev_chip: "",
            chip_epoch: 0,
            borrower_select: None,
            borrowers: Vec::new(),
            borrower: None,
            page: 1,
            list: Load::Loading,
            list_generation: 0,
            everything: Load::Loading,
            detail: Load::Loading,
            detail_generation: 0,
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
        self.fetch_everything(window, cx);
    }

    fn dirty(&self, cx: &App) -> bool {
        !self.search.read(cx).value().trim().is_empty() || !self.chip.is_empty() || self.borrower.is_some()
    }

    fn fetch_list(&mut self, cx: &mut Context<Self>) {
        self.list_generation += 1;
        let (generation, client, page, chip, borrower) = (self.list_generation, self.client.clone(), self.page, self.chip, self.borrower);
        let search = self.search.read(cx).value().trim().to_string();
        if !matches!(self.list, Load::Ready(_)) {
            self.list = Load::Loading;
        }
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let (page, size, borrower) = (page.to_string(), PAGE_SIZE.to_string(), borrower.map(|b| b.to_string()));
                    let mut q = vec![("page", page.as_str()), ("pageSize", size.as_str()), ("sort", "number:desc")];
                    if !search.is_empty() {
                        q.push(("search", search.as_str()));
                    }
                    if !chip.is_empty() {
                        q.push(("status", chip));
                    }
                    if let Some(b) = &borrower {
                        q.push(("borrowerId", b.as_str()));
                    }
                    client.loans(&q).map(|s| {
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

    /// The counts on the chips and the borrower choices come from one unfiltered read.
    fn fetch_everything(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.loans(&[("pageSize", "500")]).map(|s| s.data) }).await;
            this.update_in(cx, |this, window, cx| {
                if let (Ok(loans), true, None) = (&result, this.admin, &this.borrower_select) {
                    let mut people: Vec<(i64, String)> = Vec::new();
                    for l in loans {
                        if !people.iter().any(|(id, _)| *id == l.borrower_id) {
                            people.push((l.borrower_id, l.borrower_name.clone()));
                        }
                    }
                    let labels: Vec<String> = std::iter::once(t(cx).loans_all_borrowers.to_string()).chain(people.iter().map(|(_, n)| n.clone())).collect();
                    let select = cx.new(|cx| SelectState::new(SearchableVec::new(labels), Some(IndexPath::default()), window, cx));
                    this._subscriptions.push(cx.subscribe_in(&select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
                        let SelectEvent::Confirm(label) = ev;
                        this.borrower = label.as_ref().and_then(|l| this.borrowers.iter().find(|(_, n)| n == l)).map(|(id, _)| *id);
                        this.page = 1;
                        this.fetch_list(cx);
                    }));
                    this.borrowers = people;
                    this.borrower_select = Some(select);
                }
                this.everything = Load::from_result(result);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn clear_filters(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        (self.chip, self.borrower, self.page) = ("", None, 1);
        self.search.update(cx, |s, cx| s.set_value("", window, cx));
        if let Some(select) = &self.borrower_select {
            select.update(cx, |s, cx| s.set_selected_index(Some(IndexPath::default()), window, cx));
        }
        self.fetch_list(cx);
    }

    /// A new loan that already has this item (from a scan).
    pub fn new_loan_with(&mut self, item_id: i64, window: &mut Window, cx: &mut Context<Self>) {
        self.new_loan(window, cx);
        if let View::Form(form) = &self.view {
            form.update(cx, |f, cx| f.preset(item_id, cx));
        }
    }

    /// The empty loan form, and the list narrowed to what waits for approval (the dashboard's buttons).
    pub fn new_loan(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.open_form(None, window, cx);
    }

    /// The unfiltered list ("View all loans").
    pub fn show_all(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.clear_filters(window, cx);
        (self.prev_chip, self.chip) = (self.chip, CHIPS[0]);
        self.fetch_list(cx);
    }

    pub fn show_pending(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.clear_filters(window, cx);
        (self.prev_chip, self.chip) = (self.chip, CHIPS[1]);
        self.fetch_list(cx);
    }

    pub fn open_detail(&mut self, id: i64, cx: &mut Context<Self>) {
        self.view = View::Detail(id);
        self.detail = Load::Loading;
        self.detail_generation += 1;
        let (generation, client) = (self.detail_generation, self.client.clone());
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.loan(id) }).await;
            this.update(cx, |this, cx| {
                if this.detail_generation == generation {
                    this.detail = Load::from_result(result);
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// What a form calls when it ends: `Some(id)` shows that loan, `None` goes back to the list.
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

    fn open_form(&mut self, loan: Option<Loan>, window: &mut Window, cx: &mut Context<Self>) {
        let (client, admin, done) = (self.client.clone(), self.admin, self.finished(cx));
        self.view = View::Form(cx.new(|cx| LoanForm::new(client, loan, admin, done, window, cx)));
        cx.notify();
    }

    fn open_return(&mut self, loan: Loan, window: &mut Window, cx: &mut Context<Self>) {
        let (client, done) = (self.client.clone(), self.finished(cx));
        self.view = View::Return(cx.new(|cx| ReturnForm::new(client, loan, done, window, cx)));
        cx.notify();
    }

    fn open_reject(&mut self, loan: &Loan, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let (id, client) = (loan.id, self.client.clone());
        let page = cx.entity().downgrade();
        let (done_page, cancel_page) = (page.clone(), page);
        let on_done: Callback = Rc::new(move |window, cx| {
            let text = t(cx).loans_rejected;
            toast(window, cx, ToastKind::Success, text);
            done_page.update(cx, |p, cx| p.open_detail(id, cx)).ok();
        });
        let on_cancel: Callback = Rc::new(move |_, cx| {
            cancel_page.update(cx, |p, cx| p.open_detail(id, cx)).ok();
        });
        let run = Arc::new(move |reason: String| client.reject_loan(id, &reason).map(|_| ()));
        let title = i18n::loan_reject_title(lang, &loan.number);
        self.view = View::Reject(cx.new(|cx| ReasonPrompt::new(title, s.loans_reject_body, s.loans_reject_confirm, true, run, on_done, on_cancel, window, cx)));
        cx.notify();
    }

    /// `submit`, `approve`, `issue` or `cancel`: one call, then the detail shows the loan as the server now has it.
    fn act(&mut self, id: i64, action: &'static str, message: &'static str, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        cx.notify();
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result: Result<_, ApiError> = cx.background_executor().spawn(async move { client.loan_action(id, action) }).await;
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

    fn confirm_issue(&mut self, loan: &Loan, window: &mut Window, cx: &mut Context<Self>) {
        // Serialized lines need the units picked first, which does not fit a yes/no dialog.
        if loan.lines.iter().any(|l| l.serialized) {
            let (client, loan, done) = (self.client.clone(), loan.clone(), self.finished(cx));
            self.view = View::Issue(cx.new(|cx| IssueForm::new(client, loan, done, cx)));
            return cx.notify();
        }
        let (s, lang) = (t(cx), state(cx).lang);
        let this = cx.entity();
        let id = loan.id;
        // The dialog lists what is being handed over, so it can be checked before confirming.
        let items = loan.lines.iter().map(|l| format!("{} x {}", l.item_name, l.quantity)).collect::<Vec<_>>().join(", ");
        let body = format!("{} {}", s.loans_issue_body, items);
        confirm(window, cx, i18n::loan_issue_title(lang, &loan.number), body, s.loans_issue_confirm, false, move |window, cx| {
            this.update(cx, |page, cx| page.act(id, "issue", t(cx).loans_issued, window, cx));
        });
    }

    fn confirm_cancel(&mut self, loan: &Loan, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let this = cx.entity();
        let id = loan.id;
        confirm(window, cx, i18n::loan_cancel_title(lang, &loan.number), s.loans_cancel_body, s.loans_cancel, true, move |window, cx| {
            this.update(cx, |page, cx| page.act(id, "cancel", t(cx).loans_cancelled, window, cx));
        });
    }
}

/// Step shown on the progress card (0-based), or None once the loan is rejected or cancelled (`loanStep` in the web app).
fn loan_step(status: LoanStatus) -> Option<usize> {
    match status {
        LoanStatus::Draft | LoanStatus::PendingApproval => Some(0),
        LoanStatus::Approved => Some(1),
        LoanStatus::Borrowed | LoanStatus::Overdue => Some(2),
        LoanStatus::Completed => Some(3),
        LoanStatus::Rejected | LoanStatus::Cancelled => None,
    }
}

impl LoansPage {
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
                let first = if admin { Column::new(s.loans_col_borrower).width(theme::COL_STATUS_WIDE) } else { Column::new(s.loans_col_number).width(theme::COL_NUMBER) };
                let columns = vec![first, Column::new(s.loans_col_items), Column::new(s.loans_col_loan_date).width(theme::COL_DATE_SHORT), Column::new(s.loans_col_expected).width(theme::COL_PERSON), Column::new(s.loans_col_status).width(theme::COL_STATUS_WIDE)];
                let cells: Vec<Vec<Cell>> = rows
                    .iter()
                    .map(|l| {
                        let who: Cell = if admin { Cell::Element(person(cx, &l.borrower_name, &l.number).into_any_element()) } else { Cell::Element(record_number(cx, &l.number).into_any_element()) };
                        // Under the expected date: how late or how soon it is due, or when it came back (as the web `Due`).
                        let late = (l.days_overdue > 0).then(|| (i18n::days_late(lang, l.days_overdue), Token::DangerIcon));
                        let late = late.or_else(|| l.due_in_days.map(|d| (i18n::due_in(lang, d), Token::WarningIcon)));
                        let back = l.returned_at.as_deref().map(|d| (format!("{} {}", s.loans_returned_on, format_date(d)), Token::MutedForeground));
                        let due = div()
                            .child(format_date(&l.expected_return_date))
                            .children(late.or(back).map(|(text, tone)| div().truncate().text_size(px(theme::TEXT_META)).text_color(color(cx, tone)).child(text)));
                        vec![who, l.items_summary.clone().into(), format_date(&l.loan_date).into(), Cell::Element(due.into_any_element()), Badge::loan(lang, l.display_status).into()]
                    })
                    .collect();
                let overdue: Vec<usize> = rows.iter().enumerate().filter(|(_, l)| l.display_status == LoanStatus::Overdue).map(|(i, _)| i).collect();
                let ids: Vec<i64> = rows.iter().map(|l| l.id).collect();
                let empty: AnyElement = if self.dirty(cx) {
                    let this = this.clone();
                    StatePanel::action(s.loans_empty_filtered, "", s.common_clear, move |w, cx| this.update(cx, |p, cx| p.clear_filters(w, cx))).into_any_element()
                } else {
                    let this = this.clone();
                    StatePanel::action(s.loans_empty_title, if admin { s.loans_empty_admin_body } else { s.loans_empty_staff_body }, (if admin { s.loans_new_admin } else { s.loans_new_staff }).trim_start_matches("+ "), move |w, cx| this.update(cx, |p, cx| p.open_form(None, w, cx))).into_any_element()
                };
                let (this_page, this_row) = (this.clone(), this.clone());
                DataTable::new("loans", columns)
                    .rows(cells)
                    .danger_rows(overdue)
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

        let all: &[Loan] = match &self.everything {
            Load::Ready(v) => v,
            _ => &[],
        };
        let chips = CHIPS.iter().take(CHIPS.len() - 1).map(|&value| {
            let label = match (value, chip_status(value)) {
                ("", _) => s.loans_tab_all.to_string(),
                ("closed", _) => s.loans_tab_closed.to_string(),
                (_, Some(status)) => i18n::loan_status_label(lang, status).to_string(),
                _ => value.to_string(),
            };
            let count = all.iter().filter(|l| chip_matches(value, l.display_status)).count();
            let page = this.clone();
            let change = match (self.chip_epoch, value == self.chip, value == self.prev_chip) {
                (0, _, _) => None,
                (e, true, false) => Some((e, true)),
                (e, false, true) => Some((e, false)),
                _ => None,
            };
            Chip::new(SharedString::from(format!("loan-chip-{value}")), format!("{label} {count}"), self.chip == value, move |_, cx| {
                page.update(cx, |this, cx| {
                    (this.prev_chip, this.chip, this.chip_epoch, this.page) = (this.chip, value, this.chip_epoch + 1, 1);
                    this.fetch_list(cx);
                })
            })
            .change(change)
        });

        let tab = |id: &'static str, label: &'static str, closed: bool| {
            let page = this.clone();
            Chip::new(id, label, (self.chip == "closed") == closed, move |_, cx| {
                page.update(cx, |this, cx| {
                    (this.prev_chip, this.chip, this.page) = (this.chip, if closed { "closed" } else { "" }, 1);
                    this.fetch_list(cx);
                })
            })
        };
        let add = action_button("loan-new", (if admin { s.loans_new_admin } else { s.loans_new_staff }).trim_start_matches("+ "), Some(IconName::Plus), true).on_click(cx.listener(|this, _, w, cx| this.open_form(None, w, cx)));
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(page_header(cx, s.loans_title, if admin { s.loans_desc_admin } else { s.loans_desc_staff }, vec![add.into_any_element()]))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(theme::SPACE_3))
                    .child(div().flex().gap(px(theme::LOGO_GAP)).child(tab("loan-tab-all", s.loans_tab_all, false)).child(tab("loan-tab-closed", s.loans_tab_closed, true)))
                    .child(div().flex_1().min_w(px(theme::FILTER_SEARCH_WIDTH)).child(Input::new(&self.search).large().prefix(icon(cx, IconName::Search, theme::ICON, Token::MutedForeground))))
                    .children(self.borrower_select.as_ref().map(|sel| div().w(px(theme::FILTER_SELECT_WIDTH)).child(Select::new(sel).large()))),
            )
            .when(!(self.chip == "closed"), |d| d.child(div().flex().flex_wrap().gap(px(theme::LOGO_GAP)).children(chips)))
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
            Load::Ready(loan) => {
                let status = loan.display_status;
                let total_units: i64 = loan.lines.iter().map(|l| l.quantity).sum();
                let dash = |v: &str| if v.is_empty() { "-".to_string() } else { v.to_string() };
                let date = |d: &Option<String>| d.as_deref().map(format_date).unwrap_or_else(|| "-".into());
                let details = section_card(cx).child(section_title(cx, s.loans_detail_title)).child(
                    div()
                        .flex()
                        .flex_wrap()
                        .gap_y(px(theme::SPACE_4))
                        .child(detail_half(cx, s.loans_borrower, loan.borrower_name.clone()))
                        .child(detail_half(cx, s.loans_requested_on, format_date_time(&loan.created_at)))
                        .child(detail_half(cx, s.loans_loan_date, format_date(&loan.loan_date)))
                        .child(detail_half(cx, s.loans_expected_return, format_date(&loan.expected_return_date)))
                        .child(detail(cx, s.loans_purpose, dash(&loan.purpose)).w_full())
                        .when(!loan.notes.is_empty(), |d| d.child(detail(cx, s.loans_note, loan.notes.clone()).w_full()))
                        .when(loan.approved_by.is_some(), |d| d.child(detail_half(cx, if loan.status == LoanStatus::Rejected { s.loans_rejected_by } else { s.loans_approved_by }, format!("{} · {}", loan.approved_by_name, date(&loan.approved_at)))))
                        .when(!loan.reject_reason.is_empty(), |d| d.child(detail(cx, s.loans_reject_reason, loan.reject_reason.clone()).w_full()))
                        .when(loan.issued_by.is_some(), |d| d.child(detail_half(cx, s.loans_issued_by, format!("{} · {}", loan.issued_by_name, date(&loan.issued_at)))))
                        .when(loan.returned_at.is_some(), |d| d.child(detail_half(cx, s.loans_returned_on, date(&loan.returned_at))))
                        .when(loan.received_by.is_some(), |d| d.child(detail_half(cx, s.loans_received_by, loan.received_by_name.clone())))
                        .when(!loan.return_notes.is_empty(), |d| d.child(detail(cx, s.loans_return_note, loan.return_notes.clone()).w_full())),
                );
                // Once handed over the table shows what came back instead of the stock numbers.
                let issued = loan.issued_at.is_some();
                let mut columns = vec![Column::new(s.loans_col_item), Column::new(s.loans_col_qty).right().width(120.)];
                if issued {
                    columns.extend([Column::new(s.loans_col_returned).right().width(theme::COL_PERSON), Column::new(s.loans_col_still_out).right().width(120.)]);
                } else if admin {
                    columns.extend([Column::new(s.loans_col_stock_now).right().width(120.), Column::new(s.loans_col_available).right().width(170.)]);
                }
                let rows: Vec<Vec<Cell>> = loan
                    .lines
                    .iter()
                    .map(|l| {
                        let still_out = (!l.units.is_empty()).then(|| format!("{}: {}", s.assets_still_out, l.units.iter().map(|u| u.serial.as_str()).collect::<Vec<_>>().join(", ")));
                        let mut row: Vec<Cell> = vec![Cell::Element(item_name(cx, l.item_name.clone(), still_out).into_any_element()), format!("{} {}", format_number(l.quantity), l.unit).into()];
                        if issued {
                            row.push(i18n::returned_counts(lang, l.good, l.damaged, l.lost).into());
                            row.push(format_number(l.outstanding).into());
                        } else if admin {
                            row.push(l.current_stock.map_or("-".to_string(), format_number).into());
                            row.push(l.available_for_loan.map_or("-".to_string(), format_number).into());
                        }
                        row
                    })
                    .collect();

                // The progress card: four steps, the finished ones ticked, the current one marked.
                let step = loan_step(status);
                let steps = [
                    (s.loans_step_submitted, i18n::loan_step_submitted_body(lang, &loan.borrower_name, &format_date(&loan.created_at))),
                    (s.loans_step_approved, s.loans_step_approved_body.to_string()),
                    (s.loans_step_borrowed, s.loans_step_borrowed_body.to_string()),
                    (s.loans_step_completed, s.loans_step_completed_body.to_string()),
                ];
                let progress_note = match loan.status {
                    LoanStatus::Rejected => Some(s.loans_rejected_note),
                    LoanStatus::Cancelled => Some(s.loans_cancelled_note),
                    LoanStatus::Draft => Some(s.loans_draft_note),
                    _ => None,
                };
                let step_rows = steps.into_iter().enumerate().map(|(i, (title, body))| {
                    let done = if i == 0 { loan.status != LoanStatus::Draft && step.is_some() } else { step.is_some_and(|c| c > i) } || (loan.status == LoanStatus::Completed && i == 3);
                    let current = step == Some(i) && !done;
                    let mark = if done { s.loans_step_done } else if current { s.loans_step_current } else { s.loans_step_upcoming };
                    progress_step(cx, done, current, format!("{title}{mark}"), body)
                });
                let progress = section_card(cx)
                    .child(section_title(cx, s.loans_progress))
                    .children(step_rows)
                    .children(progress_note.map(|n| div().text_size(px(theme::TEXT_LABEL)).text_color(color(cx, Token::MutedForeground)).child(n)));
                let head = div().px(px(theme::CARD_PADDING)).py(px(theme::SPACE_3)).child(section_title(cx, s.loans_items_card));

                // Newest return first.
                let history = (!loan.returns.is_empty()).then(|| {
                    section_card(cx).child(section_title(cx, s.loans_history)).children(loan.returns.iter().rev().map(|r| {
                        let muted = || div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground));
                        div()
                            .flex()
                            .flex_col()
                            .child(div().flex().justify_between().gap(px(theme::SPACE_3)).child(div().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(format_date(&r.return_date))).child(muted().child(i18n::history_received(lang, &r.received_by_name))))
                            .children(r.lines.iter().map(|l| div().text_size(px(theme::TEXT_LABEL)).child(format!("{}: {}", l.item_name, i18n::returned_counts(lang, l.good, l.damaged, l.lost)))))
                            .when(!r.notes.is_empty(), |d| d.child(muted().child(r.notes.clone())))
                    }))
                });
                let out: i64 = loan.lines.iter().map(|l| l.outstanding).sum();
                let partly = (loan.status == LoanStatus::Borrowed && out < total_units).then(|| i18n::still_out(lang, out, total_units));
                let with_out = |text: String| match &partly {
                    Some(p) => format!("{text} {p}"),
                    None => text,
                };
                let due_alert = if status == LoanStatus::Overdue {
                    Some(AlertBanner::danger(with_out(i18n::loan_overdue_note(lang, loan.days_overdue))))
                } else if let Some(days) = loan.due_in_days {
                    Some(AlertBanner::warning(with_out(i18n::due_note(lang, days, &format_date(&loan.expected_return_date)))))
                } else {
                    partly.as_ref().map(|p| AlertBanner::info(format!("{} {p}", s.loans_partly)))
                };

                div()
                    .flex()
                    .flex_col()
                    .gap(px(theme::PANEL_GAP))
                    .children(due_alert)
                    .child(
                        div()
                            .flex()
                            .items_start()
                            .gap(px(theme::PANEL_GAP))
                            .child(div().flex().flex_col().flex_1().min_w_0().gap(px(theme::PANEL_GAP)).child(details).child(DataTable::new("loan-lines", columns).head(head).rows(rows)).children(history))
                            .child(div().flex().flex_col().flex_none().w(px(theme::SIDE_CARD_WIDTH)).gap(px(theme::PANEL_GAP)).child(progress).when(loan.can("approve"), |d| d.child(AlertBanner::info(i18n::loan_approve_info(lang, total_units))))),
                    )
                    .into_any_element()
            }
        };

        // The buttons are what the server allows for this loan and this user right now.
        let mut actions: Vec<AnyElement> = Vec::new();
        let (number, badges) = match &self.detail {
            Load::Ready(loan) => {
                let (busy, id) = (self.busy, loan.id);
                let button = |id: &'static str, label: &'static str, primary: bool| action_button(id, label, None, primary).disabled(busy);
                if loan.can("edit") {
                    let l = loan.clone();
                    actions.push(button("loan-edit", s.loans_edit_draft, false).on_click(cx.listener(move |this, _, w, cx| this.open_form(Some(l.clone()), w, cx))).into_any_element());
                }
                if loan.can("submit") || loan.can("edit") {
                    actions.push(button("loan-do-submit", s.loans_submit, true).on_click(cx.listener(move |this, _, w, cx| this.act(id, "submit", t(cx).loans_submitted, w, cx))).into_any_element());
                }
                if loan.can("cancel") {
                    let l = loan.clone();
                    let label = if loan.status == LoanStatus::PendingApproval && !admin { s.loans_cancel_request } else { s.loans_cancel };
                    actions.push(button("loan-cancel-loan", label, false).on_click(cx.listener(move |this, _, w, cx| this.confirm_cancel(&l, w, cx))).into_any_element());
                }
                if loan.can("reject") {
                    let l = loan.clone();
                    actions.push(button("loan-reject", s.loans_reject, false).on_click(cx.listener(move |this, _, w, cx| this.open_reject(&l, w, cx))).into_any_element());
                }
                if loan.can("approve") {
                    actions.push(button("loan-approve", s.loans_approve, true).on_click(cx.listener(move |this, _, w, cx| this.act(id, "approve", t(cx).loans_approved, w, cx))).into_any_element());
                }
                if loan.can("issue") {
                    let l = loan.clone();
                    actions.push(button("loan-issue", s.loans_issue, true).on_click(cx.listener(move |this, _, w, cx| this.confirm_issue(&l, w, cx))).into_any_element());
                }
                if loan.can("return") {
                    let l = loan.clone();
                    actions.push(button("loan-return", s.loans_record_return, true).on_click(cx.listener(move |this, _, w, cx| this.open_return(l.clone(), w, cx))).into_any_element());
                }
                (loan.number.clone(), vec![Badge::loan(lang, loan.display_status).into_any_element()])
            }
            _ => (String::new(), Vec::new()),
        };
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(breadcrumb(cx, "loan-back", s.loans_title, number.clone(), move |w, cx| this.update(cx, |p, cx| p.show_list(w, cx))))
            .when(!number.is_empty(), |d| d.child(detail_header(cx, number, badges, "", actions)))
            .child(content)
            .into_any_element()
    }
}

impl Render for LoansPage {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let tag = match &self.view {
            View::List => 0,
            View::Detail(id) => (1 << 32) | *id as u64,
            View::Form(_) => 2,
            View::Return(_) => 3,
            View::Issue(_) => 5,
            View::Reject(_) => 4,
        };
        let element = match &self.view {
            View::List => self.render_list(cx),
            View::Detail(_) => self.render_detail(cx),
            View::Form(form) => form.clone().into_any_element(),
            View::Return(form) => form.clone().into_any_element(),
            View::Issue(form) => form.clone().into_any_element(),
            View::Reject(prompt) => prompt.clone().into_any_element(),
        };
        crate::motion::routed(cx, "loans", self.route.epoch(tag), element)
    }
}
