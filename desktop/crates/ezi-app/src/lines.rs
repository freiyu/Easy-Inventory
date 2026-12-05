//! Item lines for incoming and outgoing stock (and, in the next tasks, loan requests): a searchable item choice,
//! a quantity and, for incoming stock, a unit price. Several rows, each removable, and one button to add a row.
//! Same rules and messages as the web `LinesEditor`; the form that owns it reads `lines()` and shows `set_errors`.
//! shortcut: an item already on
//! another row is not hidden from the choice (the server refuses a repeated item with its own message).

use ezi_core::api::Client;
use ezi_core::forms::{FieldErrors, LineFields};
use ezi_core::format::format_number;
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{Item, LookupItem};
use ezi_core::theme::{self, Token};
use gpui_kit::assets::IconName;
use gpui_kit::component::input::{Input, InputEvent, InputState, TextareaState};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::{Disableable, IndexPath, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;
use std::sync::Arc;

use crate::load::Load;
use crate::scan::{ScanEvent, ScanPanel};
use crate::state::{color, state, t};
use crate::units::{serials_box, serials_field, UnitPicker, Wanted};
use crate::widgets::{action_button, toast, FormField, StatePanel, ToastKind};

type Choice = Entity<SelectState<SearchableVec<String>>>;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LineMode {
    /// Quantity and unit price; picking an item fills in its last purchase price.
    In,
    /// Quantity only, with the stock that can still be taken shown under it.
    Out,
}

struct Row {
    key: usize,
    select: Choice,
    pick: Option<usize>,
    quantity: Entity<InputState>,
    price: Entity<InputState>,
    /// Serialized items only: new serial numbers and their warranty (incoming), or the unit picker (outgoing).
    serials: Entity<TextareaState>,
    warranty: Entity<InputState>,
    units: Option<Entity<UnitPicker>>,
    /// Added by the person (not there from the start): it fades and rises in once.
    fresh: bool,
    _subscriptions: Vec<Subscription>,
}

/// What a row holds, as typed: for the form to check with `forms::stock_in` and `stock_out`.
pub struct LineValues {
    pub item_id: Option<i64>,
    pub quantity: String,
    pub unit_price: String,
    pub serials: String,
    pub warranty_end: String,
    pub asset_ids: Vec<i64>,
}

impl LineValues {
    pub fn fields(&self) -> LineFields<'_> {
        LineFields { item_id: self.item_id, quantity: &self.quantity, unit_price: &self.unit_price, serials: &self.serials, warranty_end: &self.warranty_end, asset_ids: &self.asset_ids }
    }
}

pub struct LinesEditor {
    client: Arc<Client>,
    mode: LineMode,
    /// Rows to start with once the items are loaded (an edit form).
    initial: Vec<(i64, i64)>,
    items: Load<Vec<Item>>,
    labels: Vec<String>,
    rows: Vec<Row>,
    next_key: usize,
    errors: FieldErrors,
    /// Outgoing stock names the units that leave; a loan request does not (they are chosen when it is handed over).
    pick_units: bool,
    /// Open while "Scan" is in use (outgoing and loan forms).
    scan: Option<(Entity<ScanPanel>, Subscription)>,
}

impl LinesEditor {
    /// `initial` is (item id, quantity) for an edit form; empty starts with one empty row.
    pub fn new(client: Arc<Client>, mode: LineMode, initial: Vec<(i64, i64)>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut editor = LinesEditor { client, mode, initial, items: Load::Loading, labels: Vec::new(), rows: Vec::new(), next_key: 0, errors: FieldErrors::new(), pick_units: false, scan: None };
        editor.load(window, cx);
        editor
    }

    pub fn picks_units(&mut self) {
        self.pick_units = true;
    }

    /// Starts the form with this item (opened from a scan). Call before the items have loaded.
    pub fn preset(&mut self, item_id: i64) {
        self.initial.push((item_id, 1));
    }

    fn open_scan(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        let panel = cx.new(|cx| ScanPanel::new(client, true, window, cx));
        let sub = cx.subscribe_in(&panel, window, |this, _, ev: &ScanEvent, window, cx| {
            if let ScanEvent::Found(item) = ev {
                this.add_scanned(item, window, cx);
            }
            this.scan = None;
            cx.notify();
        });
        self.scan = Some((panel, sub));
        cx.notify();
    }

    /// The scanned item goes on the first empty row, or on a new one, with quantity 1 (the web's `addScanned`).
    fn add_scanned(&mut self, found: &LookupItem, window: &mut Window, cx: &mut Context<Self>) {
        let lang = state(cx).lang;
        let index = self.items_ready().iter().position(|i| i.id == found.id).filter(|_| found.status == "Active");
        let Some(index) = index else {
            return toast(window, cx, ToastKind::Error, i18n::item_unavailable(lang, &found.name));
        };
        if self.rows.iter().any(|r| r.pick == Some(index)) {
            return toast(window, cx, ToastKind::Info, i18n::scan_already(lang, &found.name));
        }
        if !self.rows.iter().any(|r| r.pick.is_none()) {
            self.add_row(window, cx);
        }
        if let Some(row) = self.rows.iter_mut().find(|r| r.pick.is_none()) {
            row.pick = Some(index);
            row.select.update(cx, |sel, cx| sel.set_selected_index(Some(IndexPath::default().row(index)), window, cx));
            if row.quantity.read(cx).value().trim().is_empty() {
                row.quantity.update(cx, |q, cx| q.set_value("1", window, cx));
            }
        }
        toast(window, cx, ToastKind::Success, i18n::scan_added(lang, &found.name));
        self.reset_units(cx);
        cx.notify();
    }

    fn load(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.items = Load::Loading;
        cx.notify();
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.pickable_items() }).await;
            this.update_in(cx, |this, window, cx| {
                if let Ok(items) = &result {
                    // The name and, for Admin, the code: two items with one name stay told apart.
                    this.labels = items.iter().map(|i| i.code.as_ref().map_or_else(|| i.name.clone(), |c| format!("{} ({c})", i.name))).collect();
                    if this.rows.is_empty() {
                        let initial = std::mem::take(&mut this.initial);
                        this.items = Load::Ready(result.as_ref().map_or_else(|_| Vec::new(), |i| i.clone()));
                        if initial.is_empty() {
                            this.add_row(window, cx);
                        }
                        for (item_id, quantity) in initial {
                            let index = result.as_ref().ok().and_then(|items| items.iter().position(|i| i.id == item_id));
                            this.add_row(window, cx);
                            if let (Some(index), Some(row)) = (index, this.rows.last_mut()) {
                                row.pick = Some(index);
                                row.select.update(cx, |sel, cx| sel.set_selected_index(Some(IndexPath::default().row(index)), window, cx));
                                row.quantity.update(cx, |q, cx| q.set_value(quantity.to_string(), window, cx));
                            }
                        }
                    }
                }
                this.items = Load::from_result(result);
                this.reset_units(cx);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn add_row(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let key = self.next_key;
        self.next_key += 1;
        let select = cx.new(|cx| SelectState::new(SearchableVec::new(self.labels.clone()), None, window, cx));
        let quantity = cx.new(|cx| InputState::new(window, cx));
        let price = cx.new(|cx| InputState::new(window, cx));
        let (serials, watch) = serials_box(window, cx);
        let date_hint = t(cx).ui_date_placeholder;
        let warranty = cx.new(|cx| InputState::new(window, cx).placeholder(date_hint));
        let mut subs = vec![watch];
        subs.push(cx.subscribe_in(&select, window, move |this, _, ev: &SelectEvent<SearchableVec<String>>, window, cx| {
            let SelectEvent::Confirm(label) = ev;
            this.picked(key, label.clone(), window, cx);
        }));
        for input in [&quantity, &price] {
            subs.push(cx.subscribe_in(input, window, |_, _, ev: &InputEvent, _, cx| {
                if let InputEvent::Change = ev {
                    cx.notify();
                }
            }));
        }
        self.rows.push(Row { key, select, pick: None, quantity, price, serials, warranty, units: None, fresh: false, _subscriptions: subs });
        cx.notify();
    }

    fn picked(&mut self, key: usize, label: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        let index = label.and_then(|l| self.labels.iter().position(|x| *x == l));
        let (mode, last_price) = (self.mode, index.and_then(|i| self.items_ready().get(i)).and_then(|i| i.last_purchase_price));
        if let Some(row) = self.rows.iter_mut().find(|r| r.key == key) {
            // Another item: what was typed or picked for the old one does not apply.
            if row.pick != index {
                row.units = None;
                row.serials.update(cx, |i, cx| i.set_value("", window, cx));
                row.warranty.update(cx, |i, cx| i.set_value("", window, cx));
            }
            row.pick = index;
            // Incoming stock starts from the price last paid, as the web form does; a price already typed is kept.
            if mode == LineMode::In && row.price.read(cx).value().trim().is_empty() {
                let price = last_price.unwrap_or(0).to_string();
                row.price.update(cx, |p, cx| p.set_value(price, window, cx));
            }
        }
        self.reset_units(cx);
        cx.notify();
    }

    /// Gives each outgoing row of a serialized item its unit picker, once.
    fn reset_units(&mut self, cx: &mut Context<Self>) {
        if !self.pick_units {
            return;
        }
        let Load::Ready(items) = &self.items else { return };
        for row in self.rows.iter_mut().filter(|r| r.units.is_none()) {
            if let Some(item) = row.pick.and_then(|p| items.get(p)).filter(|i| i.serialized) {
                let (client, quantity) = (self.client.clone(), row.quantity.clone());
                row.units = Some(cx.new(|cx| UnitPicker::new(client, item.id, &item.name, Wanted::Typed(quantity), cx)));
            }
        }
    }

    fn items_ready(&self) -> &[Item] {
        match &self.items {
            Load::Ready(items) => items,
            _ => &[],
        }
    }

    /// The rows as typed, in order.
    pub fn lines(&self, cx: &App) -> Vec<LineValues> {
        self.rows
            .iter()
            .map(|r| LineValues {
                item_id: r.pick.and_then(|i| self.items_ready().get(i)).map(|i| i.id),
                quantity: r.quantity.read(cx).value().to_string(),
                unit_price: r.price.read(cx).value().to_string(),
                serials: r.serials.read(cx).value().to_string(),
                warranty_end: r.warranty.read(cx).value().to_string(),
                asset_ids: r.units.as_ref().map_or_else(Vec::new, |u| u.read(cx).chosen()),
            })
            .collect()
    }

    /// Value of incoming stock so far: the sum of quantity times unit price over the rows that have both.
    pub fn total(&self, cx: &App) -> i64 {
        let number = |s: String| s.trim().parse::<i64>().unwrap_or(0).max(0);
        self.lines(cx).into_iter().map(|l| number(l.quantity) * number(l.unit_price)).sum()
    }

    pub fn set_errors(&mut self, errors: FieldErrors, cx: &mut Context<Self>) {
        for (i, row) in self.rows.iter().enumerate() {
            if let Some(units) = &row.units {
                let error = errors.get(&format!("lines.{i}.assetIds")).cloned();
                units.update(cx, |u, cx| u.set_error(error, cx));
            }
        }
        self.errors = errors;
        cx.notify();
    }
}

impl Render for LinesEditor {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let lang = state(cx).lang;
        match &self.items {
            Load::Loading => return StatePanel::loading(cx).into_any_element(),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let this = cx.entity();
                return StatePanel::error(cx, message, move |w, cx| this.update(cx, |p, cx| p.load(w, cx))).into_any_element();
            }
            Load::Ready(_) => {}
        }
        let (many, mode) = (self.rows.len() > 1, self.mode);
        let m = crate::motion::tokens(cx);
        let rows = self.rows.iter().enumerate().map(|(i, row)| {
            let key = row.key;
            let error = |field: &str| self.errors.get(&format!("lines.{i}.{field}")).cloned();
            let item = row.pick.and_then(|p| self.items_ready().get(p));
            let hint = item.filter(|_| mode == LineMode::Out).map(|it| i18n::available_hint(lang, it.available_for_loan, &it.unit));
            let mut quantity = FormField::new(s.fields_quantity.to_string(), Input::new(&row.quantity).large()).required().error(error("quantity"));
            if let Some(h) = hint {
                quantity = quantity.hint(h);
            }
            let line = div()
                .flex()
                .items_start()
                .gap(px(theme::SPACE_3))
                .child(div().flex_1().min_w_0().child(FormField::new(s.fields_item.to_string(), Select::new(&row.select).large().placeholder(s.ui_pick_item)).required().error(error("itemId"))))
                .child(div().w(px(theme::LINE_QUANTITY_WIDTH)).child(quantity))
                .when(mode == LineMode::In, |d| d.child(div().w(px(theme::LINE_PRICE_WIDTH)).child(FormField::new(s.fields_unit_price.to_string(), Input::new(&row.price).large()).required().error(error("unitPrice")))))
                .child(
                    div().pt(px(theme::LINE_REMOVE_OFFSET)).child(
                        action_button(SharedString::from(format!("line-remove-{key}")), s.stock_remove_line, Some(IconName::Trash), false)
                            .disabled(!many)
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.rows.retain(|r| r.key != key);
                                cx.notify();
                            })),
                    ),
                );
            let serialized = item.is_some_and(|it| it.serialized);
            let extra: Option<AnyElement> = match mode {
                LineMode::In if serialized => Some(
                    div()
                        .flex()
                        .gap(px(theme::SPACE_3))
                        .child(div().flex_1().min_w_0().child(serials_field(&row.serials, row.quantity.read(cx).value().trim().parse().ok(), error("serials"), cx)))
                        .child(div().w(px(theme::LINE_PRICE_WIDTH)).child(FormField::new(s.fields_warranty_end.to_string(), Input::new(&row.warranty).large()).error(error("warrantyEnd"))))
                        .into_any_element(),
                ),
                LineMode::Out if serialized => row.units.as_ref().map(|u| u.clone().into_any_element()),
                _ => None,
            };
            let line = div()
                .flex()
                .flex_col()
                .gap(px(theme::SPACE_3))
                .p(px(theme::SPACE_3))
                .rounded(px(theme::RADIUS_INPUT))
                .border_1()
                .border_color(color(cx, Token::Border))
                .bg(color(cx, Token::Muted))
                .child(line)
                .children(extra);
            // A row the person added fades and rises in (4 px, once); deleting a row is instant.
            if row.fresh { crate::motion::enter(("line-row", key), std::time::Duration::ZERO, m.route, m.rise_row, line) } else { line.into_any_element() }
        });
        div()
            .flex()
            .flex_col()
            .gap(px(theme::SPACE_3))
            .children(self.errors.get("lines").cloned().map(|e| div().text_size(px(theme::TEXT_TABLE)).font_weight(FontWeight::SEMIBOLD).text_color(color(cx, Token::DangerIcon)).child(e)))
            .children(rows)
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(px(theme::SPACE_3))
                    .when(mode == LineMode::Out && self.scan.is_none(), |d| {
                        d.child(action_button("line-scan", s.scan_button, Some(IconName::ScanLine), false).on_click(cx.listener(|this, _, window, cx| this.open_scan(window, cx))))
                    })
                    .child(action_button("line-add", s.stock_add_line, Some(IconName::Plus), false).on_click(cx.listener(|this, _, window, cx| {
                        this.add_row(window, cx);
                        if let Some(row) = this.rows.last_mut() {
                            row.fresh = true;
                        }
                    }))),
            )
            .children(self.scan.as_ref().map(|(panel, _)| panel.clone()))
            .when(mode == LineMode::In, |d| {
                d.child(
                    div()
                        .flex()
                        .justify_end()
                        .gap(px(theme::SPACE_3))
                        .text_size(px(theme::TEXT_BODY))
                        .child(div().text_color(color(cx, Token::MutedForeground)).child(s.stock_total_purchase))
                        .child(div().font_weight(FontWeight::SEMIBOLD).child(format!("Rp {}", format_number(self.total(cx))))),
                )
            })
            .into_any_element()
    }
}
