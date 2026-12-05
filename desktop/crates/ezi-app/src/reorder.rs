//! Drafts from low stock (Admin): the suggestion grouped by preferred supplier, with a quantity to adjust per item, then one
//! draft per supplier. Same rules as the web page; the server decides what is Low and who supplies it.

use std::sync::Arc;

use ezi_core::api::{ApiError, Client};
use ezi_core::format::{days_from_today, format_number};
use ezi_core::forms::{self, FieldErrors};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{ReorderGroup, UserOption};
use ezi_core::theme::{self, Token};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::{Disableable, IndexPath, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::load::Load;
use crate::state::{color, state, t};
use crate::widgets::{action_button, breadcrumb, form_actions, page_header, section_card, section_title, toast, AlertBanner, Callback, FormField, StatePanel, ToastKind};

type Choice = Entity<SelectState<SearchableVec<String>>>;

/// One draft holds at most 200 lines; the rest show up again after these drafts exist (as on the web).
const MAX_LINES: usize = 200;

pub struct ReorderForm {
    client: Arc<Client>,
    data: Load<(Vec<ReorderGroup>, Vec<UserOption>)>,
    capped: bool,
    /// One input per line, in group order: the order sent to the server.
    quantities: Vec<Entity<InputState>>,
    requester_select: Option<Choice>,
    requester: Option<i64>,
    needed_by: Entity<InputState>,
    reason: Entity<InputState>,
    errors: FieldErrors,
    form_error: Option<SharedString>,
    busy: bool,
    request_id: String,
    on_created: Callback,
    on_cancel: Callback,
    _subscriptions: Vec<Subscription>,
}

impl ReorderForm {
    pub fn new(client: Arc<Client>, on_created: Callback, on_cancel: Callback, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let needed_by = cx.new(|cx| InputState::new(window, cx).default_value(days_from_today(7)));
        let reason = cx.new(|cx| InputState::new(window, cx));
        let subs = [&needed_by, &reason]
            .map(|input| {
                cx.subscribe_in(input, window, |this, _, ev: &InputEvent, window, cx| {
                    if let InputEvent::PressEnter { .. } = ev {
                        this.save(window, cx);
                    }
                })
            })
            .into();
        let requester = Some(state(cx).user_id);
        let mut form = ReorderForm { client, data: Load::Loading, capped: false, quantities: Vec::new(), requester_select: None, requester, needed_by, reason, errors: FieldErrors::new(), form_error: None, busy: false, request_id: forms::new_request_id(), on_created, on_cancel, _subscriptions: subs };
        form.load(window, cx);
        form
    }

    fn load(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.data = Load::Loading;
        cx.notify();
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { Ok::<_, ApiError>((client.reorder_preview()?, client.borrower_options()?)) }).await;
            this.update_in(cx, |this, window, cx| {
                let result = result.map(|(mut groups, people)| {
                    let mut room = MAX_LINES;
                    this.capped = groups.iter().map(|g| g.lines.len()).sum::<usize>() > MAX_LINES;
                    for g in &mut groups {
                        g.lines.truncate(room);
                        room -= g.lines.len();
                    }
                    groups.retain(|g| !g.lines.is_empty());
                    this.quantities = groups.iter().flat_map(|g| &g.lines).map(|l| cx.new(|cx| InputState::new(window, cx).default_value(l.quantity.to_string()))).collect();
                    for input in this.quantities.clone() {
                        this._subscriptions.push(cx.subscribe_in(&input, window, |this, _, ev: &InputEvent, window, cx| {
                            if let InputEvent::PressEnter { .. } = ev {
                                this.save(window, cx);
                            }
                        }));
                    }
                    let labels: Vec<String> = people.iter().map(|u| format!("{} ({})", u.name, u.role)).collect();
                    let selected = this.requester.and_then(|id| people.iter().position(|u| u.id == id));
                    let select = cx.new(|cx| SelectState::new(SearchableVec::new(labels), selected.map(|i| IndexPath::default().row(i)), window, cx));
                    this._subscriptions.push(cx.subscribe_in(&select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
                        let SelectEvent::Confirm(label) = ev;
                        if let Load::Ready((_, people)) = &this.data {
                            this.requester = label.as_ref().and_then(|l| people.iter().find(|u| format!("{} ({})", u.name, u.role) == *l)).map(|u| u.id);
                        }
                        cx.notify();
                    }));
                    this.requester_select = Some(select);
                    (groups, people)
                });
                this.data = Load::from_result(result);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn save(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Load::Ready((groups, _)) = &self.data else { return };
        if self.busy || groups.is_empty() {
            return;
        }
        let lines: Vec<(i64, String)> = groups.iter().flat_map(|g| &g.lines).zip(&self.quantities).map(|(l, q)| (l.item_id, q.read(cx).value().to_string())).collect();
        let body = match forms::reorder(state(cx).lang, self.requester, &self.needed_by.read(cx).value(), &self.reason.read(cx).value(), &lines, &self.request_id) {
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
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.create_reorder(&body) }).await;
            this.update_in(cx, |this, window, cx| {
                this.busy = false;
                match result {
                    Ok(made) => {
                        let text = i18n::reorder_created(state(cx).lang, made);
                        toast(window, cx, ToastKind::Success, text);
                        (this.on_created.clone())(window, cx);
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

impl Render for ReorderForm {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let (back, cancel, busy) = (self.on_cancel.clone(), self.on_cancel.clone(), self.busy);
        let head = div()
            .flex()
            .flex_col()
            .gap(px(theme::SPACE_3))
            .child(breadcrumb(cx, "reorder-back", s.purchases_title, s.purchases_reorder_title.to_string(), move |w, cx| {
                if !busy {
                    back(w, cx)
                }
            }))
            .child(page_header(cx, s.purchases_reorder_title, s.purchases_reorder_desc, Vec::new()));
        let page = div().flex().flex_col().gap(px(theme::PANEL_GAP)).child(head);
        let error = |key: &str| self.errors.get(key).cloned();
        let muted = color(cx, Token::MutedForeground);
        match &self.data {
            Load::Loading => page.child(StatePanel::loading(cx)),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let this = cx.entity();
                page.child(StatePanel::error(cx, message, move |w, cx| this.update(cx, |f, cx| f.load(w, cx))))
            }
            Load::Ready((groups, _)) if groups.is_empty() => page.child(StatePanel::action(s.purchases_reorder_empty_title, s.purchases_reorder_empty_body, s.purchases_not_found_back, move |w, cx| cancel(w, cx))),
            Load::Ready((groups, _)) => {
                let mut index = 0;
                // A wrong quantity can be far above the button: name it there too.
                let wrong = groups.iter().flat_map(|g| &g.lines).enumerate().find_map(|(i, l)| error(&format!("lines.{i}.quantity")).map(|m| format!("{}: {m}", l.item_name)));
                let cards: Vec<AnyElement> = groups
                    .iter()
                    .map(|g| {
                        let name = if g.supplier_id.is_none() { s.purchases_reorder_none.to_string() } else { g.supplier_name.clone() };
                        let rows: Vec<AnyElement> = g
                            .lines
                            .iter()
                            .map(|l| {
                                let i = index;
                                index += 1;
                                let note = format!("{}: {} {} · {}: {}", s.purchases_col_stock_now, format_number(l.current_stock), l.unit, s.purchases_col_minimum, format_number(l.minimum_stock));
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(theme::SPACE_4))
                                    .child(div().flex_1().min_w_0().child(div().font_weight(FontWeight::SEMIBOLD).child(l.item_name.clone())).child(div().text_size(px(theme::TEXT_META)).text_color(muted).child(note)))
                                    .child(div().w(px(theme::LINE_QUANTITY_WIDTH * 2.0)).child(FormField::new(s.fields_quantity, Input::new(&self.quantities[i]).large().suffix(div().text_color(muted).child(l.unit.clone()))).error(error(&format!("lines.{i}.quantity")))))
                                    .into_any_element()
                            })
                            .collect();
                        section_card(cx).max_w(px(theme::FORM_WIDE_WIDTH)).child(section_title(cx, name)).children(rows).into_any_element()
                    })
                    .collect();
                let details = section_card(cx)
                    .max_w(px(theme::FORM_WIDE_WIDTH))
                    .child(
                        div()
                            .flex()
                            .gap(px(theme::SPACE_4))
                            .children(self.requester_select.as_ref().map(|sel| div().flex_1().child(FormField::new(s.fields_requester.to_string(), Select::new(sel).large()).required().error(error("requesterId")))))
                            .child(div().flex_1().child(FormField::new(s.fields_needed_by.to_string(), Input::new(&self.needed_by).large()).required().error(error("neededBy")))),
                    )
                    .child(FormField::new(s.fields_reason.to_string(), Input::new(&self.reason).large()).required().error(error("reason")))
                    .children(wrong.map(SharedString::from).or_else(|| self.form_error.clone()).map(AlertBanner::danger))
                    .child(
                        form_actions()
                            .child(action_button("reorder-cancel", s.common_cancel, None, false).disabled(self.busy).on_click(move |_, w, cx| cancel(w, cx)))
                            .child(action_button("reorder-save", if self.busy { s.common_saving } else { s.purchases_reorder_create }, None, true).disabled(self.busy).on_click(cx.listener(|this, _, w, cx| this.save(w, cx)))),
                    );
                page.when(self.capped, |d| d.child(AlertBanner::warning(s.purchases_reorder_capped))).children(cards).child(details)
            }
        }
    }
}
