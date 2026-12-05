//! Units and serial numbers of one item (requirement 6.4), the web `asset-card.tsx`. Admin only: the caller decides who
//! gets it. The four forms open inside the card; after a write the owning page reads the item again.

use std::sync::Arc;

use ezi_core::api::{ApiError, Client};
use ezi_core::forms::{split_serials, FieldErrors};
use ezi_core::format::format_date;
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{Asset, AssetStatus, Item};
use ezi_core::theme::{self, Token};
use gpui_kit::assets::IconName;
use gpui_kit::component::input::{Input, InputState, TextareaState};
use gpui_kit::component::select::{SearchableVec, Select, SelectState};
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::load::Load;
use crate::state::{color, state, t};
use crate::units::{serials_box, serials_field};
use crate::widgets::{action_button, confirm, form_actions, section_card, section_title, toast, AlertBanner, Badge, FormField, StatePanel, ToastKind, Tone};

pub enum AssetEvent {
    /// Something was written: the item (stock, serialized flag) and its units have to be read again.
    Changed,
    ShowLoan(i64),
}

impl EventEmitter<AssetEvent> for AssetCard {}

type Choice = Entity<SelectState<SearchableVec<String>>>;
type Write = Box<dyn FnOnce(&Client) -> Result<(), ApiError> + Send>;

enum Mode {
    List,
    /// The serial box is not shown when there is no stock to name.
    Mark { serials: Entity<TextareaState> },
    Add { serials: Entity<TextareaState>, warranty: Entity<InputState>, reason: Entity<InputState> },
    Edit { id: i64, title: String, serial: Entity<InputState>, purchase: Entity<InputState>, warranty: Entity<InputState>, notes: Entity<InputState> },
    Status { id: i64, title: String, now: AssetStatus, choices: Vec<AssetStatus>, status: Choice, reason: Entity<InputState> },
}

pub struct AssetCard {
    client: Arc<Client>,
    item_id: i64,
    item_name: String,
    stock: i64,
    active: bool,
    serialized: bool,
    units: Load<Vec<Asset>>,
    mode: Mode,
    errors: FieldErrors,
    form_error: Option<SharedString>,
    busy: bool,
    _watch: Option<Subscription>,
}

fn tone(status: AssetStatus) -> Tone {
    match status {
        AssetStatus::Available => Tone::Success,
        AssetStatus::Borrowed | AssetStatus::Retired => Tone::Neutral,
        AssetStatus::Damaged => Tone::Warning,
        AssetStatus::Lost => Tone::Danger,
    }
}

fn badge(lang: ezi_core::api::Lang, status: AssetStatus) -> Badge {
    let badge = Badge::new(tone(status), i18n::asset_status_label(lang, status));
    match status {
        AssetStatus::Borrowed => badge.with_icon(IconName::PackageOpen),
        AssetStatus::Damaged => badge.with_icon(IconName::Wrench),
        AssetStatus::Retired => badge.with_icon(IconName::Ban),
        AssetStatus::Available | AssetStatus::Lost => badge,
    }
}

fn input(value: &str, window: &mut Window, cx: &mut App) -> Entity<InputState> {
    cx.new(|cx| InputState::new(window, cx).default_value(value.to_string()))
}

fn date_input(value: &str, window: &mut Window, cx: &mut App) -> Entity<InputState> {
    let hint = t(cx).ui_date_placeholder;
    cx.new(|cx| InputState::new(window, cx).default_value(value.to_string()).placeholder(hint))
}

impl AssetCard {
    pub fn new(client: Arc<Client>, item: &Item, cx: &mut Context<Self>) -> Self {
        let mut card = AssetCard {
            client,
            item_id: item.id,
            item_name: item.name.clone(),
            stock: item.current_stock.unwrap_or(0),
            active: item.status == "Active",
            serialized: item.serialized,
            units: Load::Loading,
            mode: Mode::List,
            errors: FieldErrors::new(),
            form_error: None,
            busy: false,
            _watch: None,
        };
        if card.serialized {
            card.load(cx);
        }
        card
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        self.units = Load::Loading;
        cx.notify();
        let (client, item) = (self.client.clone(), self.item_id);
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.assets(item, false) }).await;
            this.update(cx, |this, cx| {
                this.units = Load::from_result(result);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn open(&mut self, mode: Mode, cx: &mut Context<Self>) {
        self.mode = mode;
        self.errors.clear();
        self.form_error = None;
        cx.notify();
    }

    fn open_mark(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (serials, watch) = serials_box(window, cx);
        self._watch = Some(watch);
        serials.update(cx, |i, cx| i.focus(window, cx));
        self.open(Mode::Mark { serials }, cx);
    }

    fn open_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (serials, watch) = serials_box(window, cx);
        self._watch = Some(watch);
        let (warranty, reason) = (date_input("", window, cx), input("", window, cx));
        serials.update(cx, |i, cx| i.focus(window, cx));
        self.open(Mode::Add { serials, warranty, reason }, cx);
    }

    fn open_edit(&mut self, unit: &Asset, window: &mut Window, cx: &mut Context<Self>) {
        let mode = Mode::Edit {
            id: unit.id,
            title: i18n::assets_unit_title(&unit.serial),
            serial: input(&unit.serial, window, cx),
            purchase: date_input(unit.purchase_date.as_deref().unwrap_or(""), window, cx),
            warranty: date_input(unit.warranty_end.as_deref().unwrap_or(""), window, cx),
            notes: input(&unit.notes, window, cx),
        };
        if let Mode::Edit { serial, .. } = &mode {
            serial.update(cx, |i, cx| i.focus(window, cx));
        }
        self.open(mode, cx);
    }

    fn open_status(&mut self, unit: &Asset, window: &mut Window, cx: &mut Context<Self>) {
        use AssetStatus::{Available, Damaged, Lost, Retired};
        let lang = state(cx).lang;
        let choices: Vec<AssetStatus> = [Available, Damaged, Lost, Retired].into_iter().filter(|c| *c != unit.status).collect();
        let labels: Vec<String> = choices.iter().map(|c| i18n::asset_status_label(lang, *c).to_string()).collect();
        let status = cx.new(|cx| SelectState::new(SearchableVec::new(labels), None, window, cx));
        let reason = input("", window, cx);
        reason.update(cx, |i, cx| i.focus(window, cx));
        let mode = Mode::Status { id: unit.id, title: i18n::assets_status_title(lang, &unit.serial), now: unit.status, choices, status, reason };
        self.open(mode, cx);
    }

    fn save(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        let s = t(cx);
        let item = self.item_id;
        let text = |e: &Entity<InputState>, cx: &App| e.read(cx).value().trim().to_string();
        let date = |value: String| Some(value).filter(|v| !v.is_empty());
        let (done, write): (&'static str, Write) = match &self.mode {
            Mode::List => return,
            Mode::Mark { serials } => {
                let serials = split_serials(&serials.read(cx).value());
                (s.assets_marked, Box::new(move |c| c.serialize_item(item, &serials)))
            }
            Mode::Add { serials, warranty, reason } => {
                let (serials, warranty, reason) = (split_serials(&serials.read(cx).value()), date(text(warranty, cx)), text(reason, cx));
                (s.assets_added, Box::new(move |c| c.add_assets(item, &serials, &reason, warranty.as_deref())))
            }
            Mode::Edit { id, serial, purchase, warranty, notes, .. } => {
                let (id, serial, purchase, warranty, notes) = (*id, text(serial, cx), date(text(purchase, cx)), date(text(warranty, cx)), text(notes, cx));
                (s.assets_saved, Box::new(move |c| c.update_asset(id, &serial, purchase.as_deref(), warranty.as_deref(), &notes)))
            }
            Mode::Status { id, choices, status, reason, .. } => {
                let Some(chosen) = status.read(cx).selected_index(cx).and_then(|i| choices.get(i.row)).copied() else {
                    self.errors = FieldErrors::from([("status".into(), s.assets_pick_status.to_string())]);
                    return cx.notify();
                };
                let (id, reason) = (*id, text(reason, cx));
                (s.assets_saved, Box::new(move |c| c.set_asset_status(id, chosen, &reason)))
            }
        };
        self.send(done, write, window, cx);
    }

    fn send(&mut self, done: &'static str, write: Write, window: &mut Window, cx: &mut Context<Self>) {
        self.busy = true;
        self.errors.clear();
        self.form_error = None;
        cx.notify();
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { write(&client) }).await;
            this.update_in(cx, |this, window, cx| {
                this.busy = false;
                match result {
                    Ok(()) => {
                        toast(window, cx, ToastKind::Success, done);
                        this.mode = Mode::List;
                        cx.emit(AssetEvent::Changed);
                    }
                    Err(e) => {
                        let message = error_message(state(cx).lang, &e);
                        // "Stop tracking" has no form to hold the message.
                        if matches!(this.mode, Mode::List) {
                            toast(window, cx, ToastKind::Error, message);
                        } else {
                            this.errors = e.fields().into_iter().collect();
                            this.form_error = Some(message.into());
                        }
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn confirm_stop(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let (this, item) = (cx.entity(), self.item_id);
        confirm(window, cx, i18n::assets_stop_title(lang, &self.item_name), s.assets_stop_body, s.assets_stop, true, move |window, cx| {
            this.update(cx, |card, cx| card.send(t(cx).assets_stopped, Box::new(move |c| c.unserialize_item(item)), window, cx));
        });
    }

    fn form(&self, cx: &mut Context<Self>) -> Option<Div> {
        let (s, lang) = (t(cx), state(cx).lang);
        let error = |key: &str| self.errors.get(key).cloned();
        let field = |label: &str, input: &Entity<InputState>, key: &str| FormField::new(label.to_string(), Input::new(input).large()).error(error(key));
        let muted = |cx: &App, text: String| div().text_size(px(theme::TEXT_BODY)).text_color(color(cx, Token::MutedForeground)).child(text);
        let (title, body, label, fields): (String, Option<String>, &'static str, Vec<AnyElement>) = match &self.mode {
            Mode::List => return None,
            Mode::Mark { serials } => {
                let fields = if self.stock > 0 { vec![serials_field(serials, Some(self.stock), error("serials"), cx).into_any_element()] } else { Vec::new() };
                (i18n::assets_mark_title(lang, &self.item_name), Some(i18n::assets_mark_body(lang, self.stock)), s.assets_mark, fields)
            }
            Mode::Add { serials, warranty, reason } => (
                s.assets_add.to_string(),
                Some(s.assets_add_body.to_string()),
                s.assets_add,
                vec![
                    serials_field(serials, None, error("serials"), cx).into_any_element(),
                    field(s.fields_warranty_end, warranty, "warrantyEnd").into_any_element(),
                    field(s.fields_reason, reason, "reason").required().into_any_element(),
                ],
            ),
            Mode::Edit { title, serial, purchase, warranty, notes, .. } => (
                title.clone(),
                None,
                s.assets_save,
                vec![
                    field(s.fields_serial, serial, "serial").required().into_any_element(),
                    field(s.assets_purchase_date, purchase, "purchaseDate").into_any_element(),
                    field(s.fields_warranty_end, warranty, "warrantyEnd").into_any_element(),
                    field(s.common_notes, notes, "notes").into_any_element(),
                ],
            ),
            Mode::Status { title, now, status, reason, .. } => (
                title.clone(),
                Some(i18n::assets_status_body(lang, i18n::asset_status_label(lang, *now))),
                s.assets_change_status,
                vec![
                    FormField::new(s.assets_new_status.to_string(), Select::new(status).large().placeholder(s.assets_pick_status)).required().error(error("status")).into_any_element(),
                    field(s.fields_reason, reason, "reason").required().into_any_element(),
                ],
            ),
        };
        Some(
            div()
                .flex()
                .flex_col()
                .gap(px(theme::SPACE_3))
                .p(px(theme::SPACE_4))
                .max_w(px(theme::FORM_MAX_WIDTH))
                .rounded(px(theme::RADIUS_BLOCK))
                .border_1()
                .border_color(color(cx, Token::Border))
                .child(div().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(title))
                .children(body.map(|b| muted(cx, b)))
                .children(fields)
                .children(self.form_error.clone().map(AlertBanner::danger))
                .child(
                    form_actions()
                        .child(action_button("asset-cancel", s.common_cancel, None, false).disabled(self.busy).on_click(cx.listener(|this, _, _, cx| this.open(Mode::List, cx))))
                        .child(action_button("asset-save", if self.busy { s.common_saving } else { label }, None, true).disabled(self.busy).on_click(cx.listener(|this, _, window, cx| this.save(window, cx)))),
                ),
        )
    }

    fn row(&self, unit: &Asset, cx: &mut Context<Self>) -> Div {
        let (s, lang) = (t(cx), state(cx).lang);
        let id = unit.id as u64;
        let meta = [
            unit.warranty_end.as_deref().map(|d| format!("{}: {}", s.fields_warranty_end, format_date(d))),
            unit.purchase_date.as_deref().map(|d| format!("{}: {}", s.assets_purchase_date, format_date(d))),
            Some(unit.notes.clone()).filter(|n| !n.is_empty()),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ");
        let muted = div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground));
        let holder = unit.loan_id.map(|loan| {
            div()
                .flex()
                .items_center()
                .gap(px(theme::SPACE_2))
                .child(div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(format!("{} {}", s.assets_held_by, unit.holder_name)))
                .child(action_button(("asset-loan", id), unit.loan_number.clone(), None, false).on_click(cx.listener(move |_, _, _, cx| cx.emit(AssetEvent::ShowLoan(loan)))))
        });
        let warranty = unit.warranty.as_deref().map(|w| match w {
            "soon" => Badge::new(Tone::Warning, s.assets_warranty_soon),
            _ => Badge::new(Tone::Danger, s.assets_warranty_expired),
        });
        let idle = matches!(self.mode, Mode::List);
        let (edit, change) = (unit.clone(), unit.clone());
        let changeable = self.active && !matches!(unit.status, AssetStatus::Retired | AssetStatus::Borrowed);
        div()
            .flex()
            .items_center()
            .gap(px(theme::SPACE_3))
            .py(px(theme::SPACE_3))
            .border_t_1()
            .border_color(color(cx, Token::Border))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(px(theme::SPACE_HALF))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .flex_wrap()
                            .gap(px(theme::SPACE_2))
                            .child(div().font_family(theme::FONT_MONO).font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(unit.serial.clone()))
                            .child(badge(lang, unit.status))
                            .children(warranty),
                    )
                    .children(holder)
                    .when(!meta.is_empty(), |d| d.child(muted.child(meta))),
            )
            .when(idle, |d| d.child(action_button(("asset-edit", id), s.assets_edit, None, false).disabled(self.busy).on_click(cx.listener(move |this, _, w, cx| this.open_edit(&edit, w, cx)))))
            .when(idle && changeable, |d| d.child(action_button(("asset-status", id), s.assets_change_status, None, false).disabled(self.busy).on_click(cx.listener(move |this, _, w, cx| this.open_status(&change, w, cx)))))
    }
}

impl Render for AssetCard {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let (s, lang) = (t(cx), state(cx).lang);
        let muted = |cx: &App, text: &'static str| div().text_size(px(theme::TEXT_BODY)).text_color(color(cx, Token::MutedForeground)).child(text);
        let unmoved = matches!(&self.units, Load::Ready(units) if !units.iter().any(|u| u.moved));
        let idle = matches!(self.mode, Mode::List);
        // Edit and status open under their own unit; the other two at the top.
        let under = match self.mode {
            Mode::Edit { id, .. } | Mode::Status { id, .. } => Some(id),
            _ => None,
        };
        let actions = div()
            .flex()
            .gap(px(theme::SPACE_2))
            .when(!self.serialized, |d| d.child(action_button("asset-mark", s.assets_mark, None, false).on_click(cx.listener(|this, _, w, cx| this.open_mark(w, cx)))))
            .when(self.serialized && self.active, |d| d.child(action_button("asset-add", s.assets_add, None, false).on_click(cx.listener(|this, _, w, cx| this.open_add(w, cx)))))
            .when(self.serialized && unmoved, |d| d.child(action_button("asset-stop", s.assets_stop, None, false).on_click(cx.listener(|this, _, w, cx| this.confirm_stop(w, cx)))));
        let body: AnyElement = if !self.serialized {
            div().when(idle, |d| d.child(muted(cx, s.assets_intro))).into_any_element()
        } else {
            match &self.units {
                Load::Loading => muted(cx, s.assets_loading).into_any_element(),
                Load::Failed(e) => {
                    let message = error_message(lang, e);
                    let this = cx.entity();
                    StatePanel::error(cx, message, move |_, cx| this.update(cx, |c, cx| c.load(cx))).into_any_element()
                }
                Load::Ready(units) if units.is_empty() => muted(cx, s.assets_empty).into_any_element(),
                Load::Ready(units) => {
                    let rows: Vec<Div> = units
                        .clone()
                        .iter()
                        .map(|u| {
                            let form = under.filter(|id| *id == u.id).and_then(|_| self.form(cx));
                            div().flex().flex_col().child(self.row(u, cx)).children(form.map(|f| f.mb(px(theme::SPACE_3))))
                        })
                        .collect();
                    div().flex().flex_col().children(rows).into_any_element()
                }
            }
        };
        section_card(cx)
            .gap(px(theme::SPACE_3))
            .child(div().flex().items_center().justify_between().flex_wrap().gap(px(theme::SPACE_3)).child(section_title(cx, s.assets_title)).when(idle, |d| d.child(actions)))
            .children(under.is_none().then(|| self.form(cx)).flatten())
            .child(body)
    }
}
