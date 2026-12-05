//! The loan form (new, or edit a draft) and the return form. Same fields, rules and messages as the web: an Admin books for
//! anyone active, a Staff member always borrows for themselves. Whether the stock is enough is the server's rule (BR-08):
//! its message comes back at the quantity of the line. A return counts good, damaged and
//! lost units per line; it may be one of several, and the server decides what is still out.

use std::sync::Arc;

use ezi_core::api::Client;
use ezi_core::forms::{self, FieldErrors, LineFields, ReturnFields};
use ezi_core::format::{days_from_today, today};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{Loan, UserOption};
use ezi_core::theme::{self, Token};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::{Disableable, IndexPath};
use gpui_kit::component::Sizable;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::item_form::Done;
use crate::lines::{LineMode, LinesEditor};
use crate::load::Load;
use crate::state::{color, state, t};
use crate::units::{UnitPicker, Wanted};
use crate::widgets::{toast, FormField, StatePanel, ToastKind, action_button, breadcrumb, form_actions, page_header, pair, section_card, section_title, AlertBanner};

type Choice = Entity<SelectState<SearchableVec<String>>>;

// ------------------------------------------------------------------ new and edit

pub struct LoanForm {
    client: Arc<Client>,
    editing: Option<Loan>,
    admin: bool,
    people: Load<Vec<UserOption>>,
    borrower_select: Option<Choice>,
    borrower_pick: Option<i64>,
    lines: Entity<LinesEditor>,
    loan_date: Entity<InputState>,
    expected: Entity<InputState>,
    purpose: Entity<InputState>,
    notes: Entity<InputState>,
    errors: FieldErrors,
    form_error: Option<SharedString>,
    busy: bool,
    request_id: String,
    on_done: Done,
    _subscriptions: Vec<Subscription>,
}

impl LoanForm {
    /// Starts a new loan with a scanned item.
    pub fn preset(&mut self, item_id: i64, cx: &mut Context<Self>) {
        self.lines.update(cx, |l, _| l.preset(item_id));
    }

    pub fn new(client: Arc<Client>, editing: Option<Loan>, admin: bool, on_done: Done, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let own_id = state(cx).user_id;
        let e = editing.as_ref();
        let text = |window: &mut Window, cx: &mut Context<Self>, value: String| cx.new(|cx| InputState::new(window, cx).default_value(value));
        let loan_date = text(window, cx, e.map_or_else(today, |l| l.loan_date.clone()));
        let expected = text(window, cx, e.map_or_else(|| days_from_today(3), |l| l.expected_return_date.clone()));
        let purpose = text(window, cx, e.map(|l| l.purpose.clone()).unwrap_or_default());
        let notes = text(window, cx, e.map(|l| l.notes.clone()).unwrap_or_default());
        let initial = e.map(|l| l.lines.iter().map(|x| (x.item_id, x.quantity)).collect()).unwrap_or_default();
        let lines = cx.new(|cx| LinesEditor::new(client.clone(), LineMode::Out, initial, window, cx));
        let mut form = LoanForm {
            borrower_pick: Some(e.map_or(own_id, |l| l.borrower_id)),
            client,
            editing,
            admin,
            people: if admin { Load::Loading } else { Load::Ready(Vec::new()) },
            borrower_select: None,
            lines,
            loan_date,
            expected,
            purpose,
            notes,
            errors: FieldErrors::new(),
            form_error: None,
            busy: false,
            request_id: forms::new_request_id(),
            on_done,
            _subscriptions: Vec::new(),
        };
        // Enter in a field sends the form, like the web forms.
        for input in [form.loan_date.clone(), form.expected.clone(), form.purpose.clone(), form.notes.clone()] {
            let sub = cx.subscribe_in(&input, window, |this, _, ev: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { .. } = ev {
                    this.save(true, window, cx);
                }
            });
            form._subscriptions.push(sub);
        }
        if admin {
            form.load_people(window, cx);
        }
        form
    }

    fn load_people(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.people = Load::Loading;
        cx.notify();
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.borrower_options() }).await;
            this.update_in(cx, |this, window, cx| {
                if let Ok(list) = &result {
                    let labels: Vec<String> = list.iter().map(|u| format!("{} ({})", u.name, u.role)).collect();
                    let selected = this.borrower_pick.and_then(|id| list.iter().position(|u| u.id == id));
                    let select = cx.new(|cx| SelectState::new(SearchableVec::new(labels), selected.map(|i| IndexPath::default().row(i)), window, cx));
                    this._subscriptions.push(cx.subscribe_in(&select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
                        let SelectEvent::Confirm(label) = ev;
                        if let Load::Ready(list) = &this.people {
                            this.borrower_pick = label.as_ref().and_then(|l| list.iter().find(|u| format!("{} ({})", u.name, u.role) == *l)).map(|u| u.id);
                        }
                        cx.notify();
                    }));
                    this.borrower_select = Some(select);
                }
                this.people = Load::from_result(result);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn save(&mut self, submit: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy || !matches!(self.people, Load::Ready(_)) {
            return;
        }
        let lang = state(cx).lang;
        let values = self.lines.read(cx).lines(cx);
        let fields: Vec<LineFields> = values.iter().map(|l| l.fields()).collect();
        let text = |input: &Entity<InputState>| input.read(cx).value().to_string();
        let (loan_date, expected, purpose, notes) = (text(&self.loan_date), text(&self.expected), text(&self.purpose), text(&self.notes));
        let creating = self.editing.is_none();
        let body = match forms::loan(lang, self.borrower_pick, &fields, &loan_date, &expected, &purpose, &notes, submit, creating.then_some(self.request_id.as_str())) {
            Ok(b) => b,
            Err(e) => {
                self.errors = e.clone();
                self.form_error = None;
                self.lines.update(cx, |l, cx| l.set_errors(e, cx));
                cx.notify();
                return;
            }
        };
        self.busy = true;
        self.errors.clear();
        self.form_error = None;
        self.lines.update(cx, |l, cx| l.set_errors(FieldErrors::new(), cx));
        cx.notify();
        let (client, id) = (self.client.clone(), self.editing.as_ref().map(|l| l.id));
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.save_loan(id, &body) }).await;
            this.update_in(cx, |this, window, cx| {
                this.busy = false;
                match result {
                    Ok(loan) => {
                        let s = t(cx);
                        toast(window, cx, ToastKind::Success, if submit { s.loans_submitted } else { s.loans_draft_saved });
                        this.request_id = forms::new_request_id();
                        (this.on_done.clone())(Some(loan.id), window, cx);
                    }
                    Err(e) => {
                        let fields: FieldErrors = e.fields().into_iter().collect();
                        this.errors = fields.clone();
                        this.lines.update(cx, |l, cx| l.set_errors(fields, cx));
                        this.form_error = Some(error_message(state(cx).lang, &e).into());
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }
}

impl Render for LoanForm {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let editing = self.editing.is_some();
        let title = if editing { s.loans_edit_title } else if self.admin { s.loans_new_title } else { s.loans_new_request_title };
        let (done, id) = (self.on_done.clone(), self.editing.as_ref().map(|l| l.id));
        let head = div().flex().flex_col().gap(px(theme::SPACE_3)).child(breadcrumb(cx, "loan-form-back", s.loans_title, title, move |w, cx| done(id, w, cx))).child(page_header(cx, title, s.loans_form_desc, Vec::new()));
        let error = |key: &str| self.errors.get(key).cloned();
        let body: AnyElement = match &self.people {
            Load::Loading => StatePanel::loading(cx).into_any_element(),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let this = cx.entity();
                StatePanel::error(cx, message, move |w, cx| this.update(cx, |f, cx| f.load_people(w, cx))).into_any_element()
            }
            Load::Ready(_) => {
                let borrower: Option<AnyElement> = self.borrower_select.as_ref().filter(|_| self.admin).map(|sel| FormField::new(s.fields_borrower.to_string(), Select::new(sel).large()).required().hint(s.loans_borrower_hint).error(error("borrowerId")).into_any_element());
                section_card(cx)
                    .max_w(px(theme::FORM_WIDE_WIDTH))
                    .children(borrower)
                    .child(section_title(cx, s.loans_section_items))
                    .child(self.lines.clone())
                    .child(section_title(cx, s.loans_section_when))
                    .child(pair(
                        FormField::new(s.fields_loan_date.to_string(), Input::new(&self.loan_date).large()).required().error(error("loanDate")),
                        FormField::new(s.fields_expected_return.to_string(), Input::new(&self.expected).large()).required().error(error("expectedReturnDate")),
                    ))
                    .child(section_title(cx, s.loans_section_why))
                    .child(FormField::new(s.fields_purpose.to_string(), Input::new(&self.purpose).large()).required().error(error("purpose")))
                    .child(FormField::new(s.common_notes.to_string(), Input::new(&self.notes).large()))
                    .children(self.form_error.clone().filter(|_| self.errors.is_empty()).map(AlertBanner::danger))
                    .child(
                        form_actions()
                            .child(action_button("loan-cancel", s.common_cancel, None, false).disabled(self.busy).on_click({
                                let done = self.on_done.clone();
                                let id = self.editing.as_ref().map(|l| l.id);
                                move |_, w, cx| done(id, w, cx)
                            }))
                            .child(action_button("loan-draft", s.loans_save_draft, None, false).disabled(self.busy).on_click(cx.listener(|this, _, window, cx| this.save(false, window, cx))))
                            .child(action_button("loan-submit", if self.busy { s.common_saving } else { s.loans_submit }, None, true).disabled(self.busy).on_click(cx.listener(|this, _, window, cx| this.save(true, window, cx)))),
                    )
                    .into_any_element()
            }
        };
        div().flex().flex_col().gap(px(theme::PANEL_GAP)).child(head).child(body)
    }
}

// ------------------------------------------------------------------ return

/// The conditions a returned unit can have, in the order of the choices (`returnSchema`).
const CONDITIONS: [&str; 3] = ["good", "damaged", "lost"];

pub struct ReturnForm {
    client: Arc<Client>,
    loan: Loan,
    /// The lines with something still out, in the order they are sent (`lines.N.good` in the server's errors).
    lines: Vec<ReturnRow>,
    /// One id for this form, so a repeated Save is recorded once (BR-19).
    request_id: String,
    date: Entity<InputState>,
    notes: Entity<InputState>,
    errors: FieldErrors,
    form_error: Option<SharedString>,
    busy: bool,
    on_done: Done,
    _subscriptions: Vec<Subscription>,
}

struct ReturnRow {
    line_id: i64,
    name: SharedString,
    outstanding: i64,
    good: Entity<InputState>,
    damaged: Entity<InputState>,
    lost: Entity<InputState>,
    /// Serialized lines: each unit still out and the choice of what happens to it.
    units: Option<Vec<(i64, SharedString, Choice)>>,
}

impl ReturnForm {
    pub fn new(client: Arc<Client>, loan: Loan, on_done: Done, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let date = cx.new(|cx| InputState::new(window, cx).default_value(today()));
        let notes = cx.new(|cx| InputState::new(window, cx));
        // Everything still out comes back good unless the Admin says otherwise.
        let lines: Vec<ReturnRow> = loan
            .lines
            .iter()
            .filter(|l| l.outstanding > 0)
            .map(|l| {
                let mut input = |value: String| cx.new(|cx| InputState::new(window, cx).default_value(value));
                let (good, damaged, lost) = (input(l.outstanding.to_string()), input("0".into()), input("0".into()));
                // A unit comes back good unless the Admin says otherwise, like the counts.
                let units = l.serialized.then(|| {
                    let s = t(cx);
                    let options = [s.fields_good, s.fields_damaged, s.fields_lost, s.assets_still_out];
                    l.units
                        .iter()
                        .map(|u| {
                            let list = SearchableVec::new(options.map(String::from).to_vec());
                            (u.id, u.serial.clone().into(), cx.new(|cx| SelectState::new(list, Some(IndexPath::default().row(0)), window, cx)))
                        })
                        .collect()
                });
                ReturnRow { line_id: l.id, name: l.item_name.clone().into(), outstanding: l.outstanding, good, damaged, lost, units }
            })
            .collect();
        let mut form = ReturnForm { client, loan, lines, request_id: forms::new_request_id(), date, notes, errors: FieldErrors::new(), form_error: None, busy: false, on_done, _subscriptions: Vec::new() };
        // The whole figure is selected when a count field is entered, so typing replaces it (as on the web).
        for input in form.lines.iter().flat_map(|r| [r.good.clone(), r.damaged.clone(), r.lost.clone()]) {
            form._subscriptions.push(cx.subscribe_in(&input, window, |_, input, ev: &InputEvent, window, cx| {
                if let InputEvent::Focus = ev {
                    input.update(cx, |i, cx| i.select_all(window, cx));
                }
            }));
        }
        // A unit counted as damaged or lost comes off Good.
        for (i, row) in form.lines.iter().enumerate() {
            for input in [row.damaged.clone(), row.lost.clone()] {
                form._subscriptions.push(cx.subscribe_in(&input, window, move |this, _, ev: &InputEvent, window, cx| {
                    if let InputEvent::Change = ev {
                        let row = &this.lines[i];
                        let value = |e: &Entity<InputState>| e.read(cx).value();
                        if let Some(good) = forms::good_after(row.outstanding, &value(&row.good), &value(&row.damaged), &value(&row.lost)) {
                            row.good.clone().update(cx, |input, cx| input.set_value(good.to_string(), window, cx));
                        }
                    }
                }));
            }
        }
        // Enter in a field sends the form, like the web forms.
        let counts: Vec<_> = form.lines.iter().flat_map(|r| [r.good.clone(), r.damaged.clone(), r.lost.clone()]).collect();
        for input in [form.date.clone(), form.notes.clone()].into_iter().chain(counts) {
            let sub = cx.subscribe_in(&input, window, |this, _, ev: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { .. } = ev {
                    this.save(window, cx);
                }
            });
            form._subscriptions.push(sub);
        }
        form
    }

    fn save(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        let lang = state(cx).lang;
        let typed: Vec<_> = self.lines.iter().map(|r| (r.line_id, r.good.read(cx).value(), r.damaged.read(cx).value(), r.lost.read(cx).value())).collect();
        let counts: Vec<ReturnFields> = typed
            .iter()
            .zip(&self.lines)
            .map(|((id, good, damaged, lost), row)| {
                // The fourth choice (still out) is left out of what is sent.
                let units = row.units.as_ref().map(|units| units.iter().filter_map(|(unit, _, choice)| CONDITIONS.get(choice.read(cx).selected_index(cx).map_or(0, |i| i.row)).map(|c| (*unit, *c))).collect());
                ReturnFields { line_id: *id, good, damaged, lost, units }
            })
            .collect();
        let body = match forms::loan_return(lang, &self.date.read(cx).value(), &self.notes.read(cx).value(), &counts, &self.request_id) {
            Ok(b) => b,
            Err(e) => {
                self.errors = e;
                self.form_error = None;
                cx.notify();
                return;
            }
        };
        self.busy = true;
        self.errors.clear();
        self.form_error = None;
        cx.notify();
        let (client, id) = (self.client.clone(), self.loan.id);
        // Held until the answer: leaving the page must not lose it, or the same units get recorded twice.
        let held = cx.entity();
        cx.spawn_in(window, async move |this, cx| {
            let _held = held;
            let result = cx.background_executor().spawn(async move { client.return_loan(id, &body) }).await;
            this.update_in(cx, |this, window, cx| {
                this.busy = false;
                match result {
                    Ok(_) => {
                        let text = t(cx).loans_returned;
                        toast(window, cx, ToastKind::Success, text);
                        (this.on_done.clone())(Some(id), window, cx);
                    }
                    Err(e) => {
                        this.errors = e.fields().into_iter().collect();
                        this.form_error = Some(error_message(state(cx).lang, &e).into());
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }
}

impl Render for ReturnForm {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let error = |key: &str| self.errors.get(key).cloned();
        let receiver = state(cx).user_name.clone();
        let id = self.loan.id;
        let title = i18n::loan_return_title(lang, &self.loan.number);
        let (back, cancel, busy) = (self.on_done.clone(), self.on_done.clone(), self.busy);
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(breadcrumb(cx, "return-back", s.loans_title, self.loan.number.clone(), move |w, cx| {
                if !busy {
                    back(Some(id), w, cx)
                }
            }))
            .child(page_header(cx, title, s.loans_return_body, Vec::new()))
            .child(
                section_card(cx)
                    .max_w(px(theme::FORM_WIDE_WIDTH))
                    .children(self.lines.iter().enumerate().map(|(i, row)| {
                        let count = |key: &str, label: &str, input: &Entity<InputState>| {
                            div().flex_1().min_w_0().child(FormField::new(label.to_string(), Input::new(input).large()).error(error(&format!("lines.{i}.{key}"))))
                        };
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(theme::SPACE_3))
                            .p(px(theme::SPACE_3))
                            .rounded(px(theme::RADIUS_BLOCK))
                            .border_1()
                            .border_color(color(cx, Token::Border))
                            .child(
                                div()
                                    .flex()
                                    .justify_between()
                                    .gap(px(theme::SPACE_3))
                                    .child(div().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(row.name.clone()))
                                    .child(div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(i18n::still_out_line(lang, row.outstanding))),
                            )
                            .map(|d| match &row.units {
                                Some(units) => d
                                    .child(div().flex().flex_wrap().gap(px(theme::SPACE_3)).children(units.iter().map(|(_, serial, choice)| div().w(px(theme::RETURN_CHOICE_WIDTH)).child(FormField::new(serial.to_string(), Select::new(choice).large())))))
                                    .children(error(&format!("lines.{i}.assets")).map(AlertBanner::danger)),
                                None => d.child(div().flex().items_start().gap(px(theme::SPACE_3)).child(count("good", s.fields_good, &row.good)).child(count("damaged", s.fields_damaged, &row.damaged)).child(count("lost", s.fields_lost, &row.lost))),
                            })
                    }))
                    .child(pair(
                        FormField::new(s.fields_return_date.to_string(), Input::new(&self.date).large()).required().error(error("returnDate")),
                        FormField::new(
                            s.loans_received_by.to_string(),
                            div().h(px(theme::CONTROL_HEIGHT)).flex().items_center().px(px(theme::SPACE_3)).rounded(px(theme::RADIUS_INPUT)).bg(color(cx, Token::Muted)).text_size(px(theme::TEXT_BODY)).child(receiver),
                        ),
                    ))
                    .child(FormField::new(s.fields_return_note.to_string(), Input::new(&self.notes).large()))
                    .children(self.form_error.clone().map(AlertBanner::danger))
                    .child(
                        form_actions()
                            .child(action_button("return-cancel", s.common_cancel, None, false).disabled(self.busy).on_click(move |_, w, cx| cancel(Some(id), w, cx)))
                            .child(action_button("return-save", if self.busy { s.common_saving } else { s.loans_return_confirm }, None, true).disabled(self.busy).on_click(cx.listener(|this, _, window, cx| this.save(window, cx)))),
                    ),
            )
    }
}

// ------------------------------------------------------------------ hand over serialized units

/// Handing over a loan with serialized lines (requirement 6.4): the Admin picks which units leave.
pub struct IssueForm {
    client: Arc<Client>,
    loan: Loan,
    /// (line id, item name, quantity, picker) of the serialized lines.
    picks: Vec<(i64, SharedString, i64, Entity<UnitPicker>)>,
    error: Option<SharedString>,
    busy: bool,
    on_done: Done,
    _watches: Vec<Subscription>,
}

impl IssueForm {
    pub fn new(client: Arc<Client>, loan: Loan, on_done: Done, cx: &mut Context<Self>) -> Self {
        let picks: Vec<(i64, SharedString, i64, Entity<UnitPicker>)> = loan
            .lines
            .iter()
            .filter(|l| l.serialized)
            .map(|l| {
                let client = client.clone();
                (l.id, l.item_name.clone().into(), l.quantity, cx.new(|cx| UnitPicker::new(client, l.item_id, &l.item_name, Wanted::Fixed(l.quantity), cx)))
            })
            .collect();
        // A new choice clears what was said about the old one.
        let watches = picks
            .iter()
            .map(|(_, _, _, picker)| {
                cx.observe(picker, |this: &mut IssueForm, _, cx| {
                    this.error = None;
                    cx.notify();
                })
            })
            .collect();
        IssueForm { client, loan, picks, error: None, busy: false, on_done, _watches: watches }
    }

    fn save(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        let lang = state(cx).lang;
        let picks: Vec<(i64, Vec<i64>)> = self.picks.iter().map(|(line, _, _, picker)| (*line, picker.read(cx).chosen())).collect();
        // Say which item is short before asking the server.
        if let Some((_, name, quantity, _)) = self.picks.iter().zip(&picks).find(|(p, sent)| sent.1.len() as i64 != p.2).map(|(p, _)| p) {
            self.error = Some(format!("{name}: {}", i18n::unit_count(lang, *quantity)).into());
            cx.notify();
            return;
        }
        (self.busy, self.error) = (true, None);
        cx.notify();
        let (client, id) = (self.client.clone(), self.loan.id);
        // Held until the answer: leaving the page must not lose a refusal.
        let held = cx.entity();
        cx.spawn_in(window, async move |this, cx| {
            let _held = held;
            let result = cx.background_executor().spawn(async move { client.issue_loan_units(id, &picks) }).await;
            this.update_in(cx, |this, window, cx| {
                this.busy = false;
                match result {
                    Ok(()) => {
                        let text = t(cx).loans_issued;
                        toast(window, cx, ToastKind::Success, text);
                        (this.on_done.clone())(Some(id), window, cx);
                    }
                    // Only a unit problem is worded in its field; elsewhere the field holds just the item's name.
                    Err(e) => this.error = Some(e.fields().into_iter().find(|(k, _)| k.starts_with("assets.")).map_or_else(|| error_message(state(cx).lang, &e), |(_, v)| v).into()),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }
}

impl Render for IssueForm {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let id = self.loan.id;
        let title = format!("{} {}", s.loans_issue, self.loan.number);
        let (back, cancel, busy) = (self.on_done.clone(), self.on_done.clone(), self.busy);
        let items = self.loan.lines.iter().map(|l| div().text_size(px(theme::TEXT_BODY)).child(format!("{} x {}", l.item_name, l.quantity)));
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(breadcrumb(cx, "issue-back", s.loans_title, self.loan.number.clone(), move |w, cx| {
                if !busy {
                    back(Some(id), w, cx)
                }
            }))
            .child(page_header(cx, title, s.loans_issue_body, Vec::new()))
            .child(
                section_card(cx)
                    .max_w(px(theme::FORM_WIDE_WIDTH))
                    .child(div().flex().flex_col().p(px(theme::SPACE_3)).rounded(px(theme::RADIUS_BLOCK)).bg(color(cx, Token::Muted)).children(items))
                    .children(self.picks.iter().map(|(_, _, _, picker)| picker.clone()))
                    .children(self.error.clone().map(AlertBanner::danger))
                    .child(
                        form_actions()
                            .child(action_button("issue-cancel", s.common_cancel, None, false).disabled(self.busy).on_click(move |_, w, cx| cancel(Some(id), w, cx)))
                            .child(action_button("issue-save", if self.busy { s.common_saving } else { s.loans_issue_confirm }, None, true).disabled(self.busy).on_click(cx.listener(|this, _, window, cx| this.save(window, cx)))),
                    ),
            )
    }
}
