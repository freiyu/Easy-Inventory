//! Serial numbers on stock and loan screens (requirement 6.4): the box for typing new ones and the picker for choosing
//! which units leave. Same labels and hints as the web `unit-fields.tsx`. Counts and duplicates are the server's rules.

use std::sync::Arc;

use ezi_core::api::Client;
use ezi_core::forms::split_serials;
use ezi_core::i18n::{self, error_message};
use ezi_core::models::Asset;
use ezi_core::theme::{self, Token};
use gpui_kit::component::checkbox::Checkbox;
use gpui_kit::component::input::{InputState, Textarea, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::load::Load;
use crate::state::{color, state, t};
use crate::widgets::{FormField, StatePanel};

/// A multi-line box for serial numbers. The owning view observes it so the "n of m typed" line follows the typing.
pub fn serials_box<T: 'static>(window: &mut Window, cx: &mut Context<T>) -> (Entity<TextareaState>, Subscription) {
    let input = cx.new(|cx| TextareaState::new(window, cx).auto_grow(3, 8));
    let watch = cx.observe(&input, |_, _, cx| cx.notify());
    (input, watch)
}

pub fn serials_field(input: &Entity<TextareaState>, quantity: Option<i64>, error: Option<String>, cx: &App) -> FormField {
    let (s, lang) = (t(cx), state(cx).lang);
    let typed = split_serials(&input.read(cx).value()).len();
    let counted = quantity.filter(|q| *q > 0).map(|q| i18n::assets_typed(lang, typed, q));
    let error = error.map(|e| counted.as_ref().map_or_else(|| e.clone(), |c| format!("{e} {c}")));
    FormField::new(s.assets_serials.to_string(), div().font_family(theme::FONT_MONO).child(Textarea::new(input))).required().hint(counted.unwrap_or_else(|| s.assets_one_per_line.to_string())).error(error)
}

/// How many units have to be chosen.
pub enum Wanted {
    Fixed(i64),
    /// As typed in the line's quantity box.
    Typed(Entity<InputState>),
}

/// Checkboxes of the item's Available units.
pub struct UnitPicker {
    client: Arc<Client>,
    item_id: i64,
    label: SharedString,
    wanted: Wanted,
    units: Load<Vec<Asset>>,
    chosen: Vec<i64>,
    error: Option<String>,
    _watch: Option<Subscription>,
}

impl UnitPicker {
    pub fn new(client: Arc<Client>, item_id: i64, item_name: &str, wanted: Wanted, cx: &mut Context<Self>) -> Self {
        let watch = match &wanted {
            Wanted::Typed(input) => Some(cx.observe(input, |_, _, cx| cx.notify())),
            Wanted::Fixed(_) => None,
        };
        let label = i18n::assets_pick_for(state(cx).lang, item_name).into();
        let mut picker = UnitPicker { client, item_id, label, wanted, units: Load::Loading, chosen: Vec::new(), error: None, _watch: watch };
        picker.load(cx);
        picker
    }

    pub fn chosen(&self) -> Vec<i64> {
        self.chosen.clone()
    }

    pub fn set_error(&mut self, error: Option<String>, cx: &mut Context<Self>) {
        self.error = error;
        cx.notify();
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        self.units = Load::Loading;
        cx.notify();
        let (client, item) = (self.client.clone(), self.item_id);
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.assets(item, true) }).await;
            this.update(cx, |this, cx| {
                this.units = Load::from_result(result);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn toggle(&mut self, id: i64, on: bool, cx: &mut Context<Self>) {
        self.chosen.retain(|c| *c != id);
        if on {
            self.chosen.push(id);
        }
        cx.notify();
    }
}

impl Render for UnitPicker {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let (s, lang) = (t(cx), state(cx).lang);
        let muted = |cx: &App, text: SharedString| div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(text);
        let body: AnyElement = match &self.units {
            Load::Loading => muted(cx, s.assets_loading.into()).into_any_element(),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let this = cx.entity();
                StatePanel::error(cx, message, move |_, cx| this.update(cx, |p, cx| p.load(cx))).into_any_element()
            }
            Load::Ready(units) if units.is_empty() => muted(cx, s.assets_none_available.into()).into_any_element(),
            Load::Ready(units) => {
                let line = color(cx, Token::Border);
                let boxes: Vec<Div> = units
                    .iter()
                    .enumerate()
                    .map(|(i, u)| {
                        let id = u.id;
                        let checkbox = Checkbox::new(("unit", id as u64)).w_full().label(u.serial.clone()).checked(self.chosen.contains(&id)).on_click(cx.listener(move |this, on: &bool, _, cx| this.toggle(id, *on, cx)));
                        div().flex().flex_none().items_center().h(px(theme::CONTROL_HEIGHT)).px(px(theme::SPACE_3)).font_family(theme::FONT_MONO).when(i > 0, |d| d.border_t_1().border_color(line)).child(checkbox)
                    })
                    .collect();
                div()
                    .id(("unit-list", self.item_id as u64))
                    .flex()
                    .flex_col()
                    .max_h(px(theme::UNIT_LIST_HEIGHT))
                    .overflow_y_scroll()
                    .rounded(px(theme::RADIUS_INPUT))
                    .border_1()
                    .border_color(line)
                    .bg(color(cx, Token::Card))
                    .children(boxes)
                    .into_any_element()
            }
        };
        let wanted = match &self.wanted {
            Wanted::Fixed(n) => Some(*n),
            Wanted::Typed(input) => input.read(cx).value().trim().parse().ok(),
        };
        let hint = wanted.filter(|q| *q > 0).map_or_else(|| s.assets_quantity_first.to_string(), |q| i18n::assets_chosen(lang, self.chosen.len(), q));
        FormField::new(self.label.to_string(), body).required().hint(hint).error(self.error.clone())
    }
}
