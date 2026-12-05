//! Trends (Admin): one item month by month with its run-out estimate, and the ten items that go out most often. The bars
//! are drawn here (no chart library) and every bar has its figure next to it. Same numbers as the web page.

use std::sync::Arc;

use ezi_core::api::ErrorCode;
use ezi_core::api::{Client, Lang};
use ezi_core::format::{format_number, month_short};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{Item, StockStatus, TrendItem, TrendTop, Trends};
use ezi_core::theme::{self, Token};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::{IndexPath, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::load::Load;
use crate::state::{color, state, t};
use crate::widgets::{detail, page_header, section_card, section_title, FormField, Keyboard, StatePanel};

type Choice = Entity<SelectState<SearchableVec<String>>>;

pub struct TrendsPage {
    /// The item list could not be read: the choice is missing, so say why.
    items_error: Option<SharedString>,
    client: Arc<Client>,
    items: Vec<Item>,
    select: Option<Choice>,
    picked: Option<i64>,
    data: Load<Trends>,
    generation: u32,
    _subscriptions: Vec<Subscription>,
}

/// The empty page's button: open an outgoing stock form.
pub struct RecordOutgoing;
impl EventEmitter<RecordOutgoing> for TrendsPage {}

fn label(item: &Item) -> String {
    item.code.as_ref().map_or_else(|| item.name.clone(), |c| format!("{} ({c})", item.name))
}

impl TrendsPage {
    pub fn new(client: Arc<Client>) -> Self {
        TrendsPage { client, items_error: None, items: Vec::new(), select: None, picked: None, data: Load::Loading, generation: 0, _subscriptions: Vec::new() }
    }

    /// Reads the figures and the item list again (the shell calls this when the page is opened).
    pub fn reload(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.fetch(cx);
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.pickable_items() }).await;
            this.update_in(cx, |this, window, cx| {
                // Without the list only the item choice is missing; the top ten still works.
                let items = match result {
                    Ok(items) => items,
                    Err(e) => {
                        this.items_error = Some(error_message(state(cx).lang, &e).into());
                        return cx.notify();
                    }
                };
                this.items_error = None;
                let selected = this.picked.and_then(|id| items.iter().position(|i| i.id == id));
                let select = cx.new(|cx| SelectState::new(SearchableVec::new(items.iter().map(label).collect::<Vec<_>>()), selected.map(|i| IndexPath::default().row(i)), window, cx).searchable(true));
                this._subscriptions = vec![cx.subscribe_in(&select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
                    let SelectEvent::Confirm(chosen) = ev;
                    this.picked = chosen.as_ref().and_then(|l| this.items.iter().find(|i| label(i) == *l)).map(|i| i.id);
                    this.fetch(cx);
                })];
                (this.items, this.select) = (items, Some(select));
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// A click on a row of the top list: that item, month by month.
    fn pick(&mut self, id: i64, window: &mut Window, cx: &mut Context<Self>) {
        self.picked = Some(id);
        // The figures are above the list: without this a click seems to do nothing.
        state(cx).content_scroll.set_offset(Point::default());
        if let Some(select) = &self.select {
            let index = self.items.iter().position(|i| i.id == id).map(|i| IndexPath::default().row(i));
            select.update(cx, |s, cx| s.set_selected_index(index, window, cx));
        }
        self.fetch(cx);
    }

    fn fetch(&mut self, cx: &mut Context<Self>) {
        self.generation += 1;
        let (generation, client, picked) = (self.generation, self.client.clone(), self.picked);
        if !matches!(self.data, Load::Ready(_)) {
            self.data = Load::Loading;
        }
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.trends(picked) }).await;
            this.update(cx, |this, cx| {
                if this.generation == generation {
                    // The picked item was deleted since: show the page without it instead of failing for good.
                    if picked.is_some() && result.as_ref().err().is_some_and(|e| e.code() == Some(&ErrorCode::NotFound)) {
                        this.picked = None;
                        return this.fetch(cx);
                    }
                    this.data = Load::from_result(result);
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// One bar per month on a common baseline, the figure above and the month below; one series, so no legend.
    fn item_figures(&self, item: &TrendItem, lang: Lang, cx: &App) -> Div {
        let s = t(cx);
        let max = item.monthly.iter().map(|m| m.quantity).max().unwrap_or(0).max(1) as f32;
        let muted = color(cx, Token::MutedForeground);
        let run_out = match (item.current_stock, item.days_left) {
            (0, _) => i18n::stock_label(lang, true, StockStatus::Out).to_string(),
            (_, Some(days)) => i18n::trends_days(lang, days),
            (_, None) => s.trends_no_forecast.to_string(),
        };
        let figures = div()
            .flex()
            .gap(px(theme::SPACE_8))
            .child(detail(cx, s.trends_current_stock, format!("{} {}", format_number(item.current_stock), item.unit)))
            .child(detail(cx, s.trends_out_last90, format!("{} {}", format_number(item.out_last_90), item.unit)))
            .child(detail(cx, s.trends_run_out, run_out));
        let bars = item.monthly.iter().enumerate().map(|(i, m)| {
            let height = (m.quantity as f32 / max * theme::CHART_PLOT_HEIGHT).round();
            // The year under the first month and under every January.
            let year = if i == 0 || m.month.ends_with("-01") { m.month.get(..4).unwrap_or("") } else { " " };
            div()
                .flex_1()
                .min_w_0()
                .flex()
                .flex_col()
                .items_center()
                .gap(px(theme::SPACE_1))
                .text_size(px(theme::TEXT_META))
                .child(div().h(px(theme::CHART_PLOT_HEIGHT + theme::SPACE_6)).w_full().flex().flex_col().justify_end().items_center().gap(px(theme::SPACE_1)).border_b_1().border_color(color(cx, Token::Border)).child(format_number(m.quantity)).child(div().w(relative(0.5)).h(px(height)).rounded_t(px(theme::SPACE_1)).bg(color(cx, Token::Heading))))
                .child(div().text_color(muted).child(month_short(lang == Lang::En, &m.month).to_string()))
                .child(div().text_color(muted).child(year.to_string()))
        });
        div()
            .flex()
            .flex_col()
            .gap(px(theme::SPACE_4))
            .child(figures)
            .child(div().font_weight(FontWeight::BOLD).child(format!("{} · {}", item.item_name, i18n::trends_monthly_title(lang, &item.unit))))
            // No gap between the months, so their bottom borders read as one baseline.
            .child(div().flex().children(bars))
    }

    fn top_list(&self, rows: &[TrendTop], cx: &mut Context<Self>) -> AnyElement {
        let s = t(cx);
        if rows.is_empty() {
            let this = cx.entity();
            return StatePanel::action(s.trends_empty_title, s.trends_empty_body, s.stock_out_title, move |_, cx| this.update(cx, |_, cx| cx.emit(RecordOutgoing))).into_any_element();
        }
        let max = rows.iter().map(|r| r.transactions).max().unwrap_or(1).max(1) as f32;
        let muted = color(cx, Token::MutedForeground);
        let head = div().flex().justify_between().text_size(px(theme::TEXT_META)).text_color(muted).child(s.fields_item).child(s.trends_col_transactions);
        let list: Vec<AnyElement> = rows
            .iter()
            .map(|r| {
                let id = r.item_id;
                div()
                    .flex()
                    .items_center()
                    .gap(px(theme::SPACE_4))
                    .child(
                        div()
                            .id(("trend-top", id as usize))
                            .w(relative(0.35))
                            .min_h(px(theme::CONTROL_HEIGHT))
                            .flex()
                            .items_center()
                            .cursor_pointer()
                            .font_weight(FontWeight::BOLD)
                            .text_color(color(cx, Token::Link))
                            .child(r.item_name.clone())
                            .on_click(cx.listener(move |this, _, w, cx| this.pick(id, w, cx)))
                            .keyboard(cx),
                    )
                    .child(div().flex_1().child(div().w(relative(r.transactions as f32 / max)).h(px(theme::CHART_BAR_HEIGHT)).rounded(px(theme::SPACE_1)).bg(color(cx, Token::Heading))))
                    .child(div().w(px(theme::LINE_QUANTITY_WIDTH)).flex().justify_end().child(format_number(r.transactions)))
                    .into_any_element()
            })
            .collect();
        section_card(cx)
            .child(section_title(cx, s.trends_top_title))
            .child(div().text_size(px(theme::TEXT_META)).text_color(muted).child(s.trends_top_caption))
            .child(head)
            .children(list)
            .into_any_element()
    }
}

impl Render for TrendsPage {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let page = div().flex().flex_col().gap(px(theme::PANEL_GAP)).child(page_header(cx, s.trends_title, s.trends_description, Vec::new()));
        match &self.data {
            Load::Loading => page.child(StatePanel::loading(cx)),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let this = cx.entity();
                page.child(StatePanel::error(cx, message, move |w, cx| this.update(cx, |p, cx| p.reload(w, cx))))
            }
            Load::Ready(data) => {
                let one = section_card(cx)
                    .child(section_title(cx, s.trends_item_title))
                    .children(self.select.as_ref().map(|sel| {
                        let field = FormField::new(s.fields_item.to_string(), Select::new(sel).large().placeholder(s.ui_pick_item).search_placeholder(s.items_search_placeholder));
                        div().max_w(px(theme::FILTER_SEARCH_WIDTH * 2.0)).child(if self.picked.is_none() { field.hint(s.trends_pick_hint) } else { field })
                    }))
                    .children(self.items_error.clone().map(|message| {
                        let this = cx.entity();
                        StatePanel::error(cx, message, move |w, cx| this.update(cx, |p, cx| p.reload(w, cx)))
                    }))
                    .children(data.item.as_ref().map(|item| self.item_figures(item, lang, cx)));
                let top = data.top.clone();
                page.child(one).child(self.top_list(&top, cx))
            }
        }
    }
}
