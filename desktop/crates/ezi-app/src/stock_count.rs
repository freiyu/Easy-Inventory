//! Stock counts (Admin): named lists of items that are counted and saved again and again (the web "Stock count" pages).
//! A typed number is sent when its field is left and kept by the server; stock changes only on Save, and whether a save
//! is allowed (negative stock, inactive item, recount) is the server's rule: its message is shown.
//! shortcut: the list has no column sorting (like the other desktop lists), history entries are not linked to the
//! stock transaction, and a number still in its field when the window is closed is lost.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;

use ezi_core::api::{Client, ErrorCode, ListMeta};
use ezi_core::files;
use ezi_core::format::{format_date, format_date_time, format_number};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{CountHead, CountInput, CountLine, CountSave, Item, LookupItem, NameOption, StockCount};
use ezi_core::theme::{self, Token};
use gpui_kit::assets::IconName;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::{Disableable, Icon, IndexPath, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::load::Load;
use crate::scan::{ScanEvent, ScanPanel};
use crate::state::{color, state, t};
use crate::widgets::{action_button, breadcrumb, confirm, detail_header, form_actions, icon, page_header, section_card, section_title, toast, AlertBanner, Cell, Chip, Column, DataTable, FormField, Keyboard, Paging, StatePanel, ToastKind};

const PAGE_SIZE: u32 = 8;
/// What a new count can start with, in the web's order.
const SCOPES: [&str; 5] = ["all", "category", "subcategory", "location", "items"];

type Choice = Entity<SelectState<SearchableVec<String>>>;

fn muted(cx: &App) -> Div {
    div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground))
}

fn strong(cx: &App, text: impl Into<SharedString>) -> Div {
    div().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(text.into())
}

/// A red toast whose text depends on the language.
fn complain(window: &mut Window, cx: &mut App, text: impl FnOnce(ezi_core::api::Lang) -> String) {
    let text = text(state(cx).lang);
    toast(window, cx, ToastKind::Error, text);
}

/// The small "take this one out" button of a row; its meaning is in the tooltip.
fn remove_button(id: impl Into<ElementId>, label: String) -> Button {
    Button::new(id).ghost().h(px(theme::CONTROL_HEIGHT)).w(px(theme::CONTROL_HEIGHT)).icon(Icon::default().path(IconName::X.path())).tooltip(label)
}

/// "+2", "-1", "0", or "Not counted".
fn difference(cx: &App, value: Option<i64>) -> Div {
    let Some(d) = value else { return div().text_color(color(cx, Token::MutedForeground)).child(t(cx).stock_count_not_counted) };
    let tone = match d.signum() {
        -1 => Token::DangerIcon,
        1 => Token::SuccessIcon,
        _ => Token::MutedForeground,
    };
    let text = if d > 0 { format!("+{}", format_number(d)) } else { format_number(d) };
    div().font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, tone)).child(text)
}

// ------------------------------------------------------------------ choosing items

/// Pick items one at a time by name or code (new count, add items).
struct ItemChooser {
    client: Arc<Client>,
    /// Ids already in the count: not offered again.
    taken: HashSet<i64>,
    items: Vec<Item>,
    select: Option<Choice>,
    chosen: Vec<Item>,
    error: Option<SharedString>,
    /// The last pick was a serialized item.
    refused: bool,
    _subscription: Option<Subscription>,
}

fn label_of(item: &Item) -> String {
    item.code.as_ref().map_or_else(|| item.name.clone(), |c| format!("{} ({c})", item.name))
}

impl ItemChooser {
    fn new(client: Arc<Client>, taken: HashSet<i64>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut chooser = ItemChooser { client, taken, items: Vec::new(), select: None, chosen: Vec::new(), error: None, refused: false, _subscription: None };
        chooser.load(window, cx);
        chooser
    }

    fn load(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        self.error = None;
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.pickable_items() }).await;
            this.update_in(cx, |this, window, cx| {
                match result {
                    Ok(items) => {
                        let select = cx.new(|cx| SelectState::new(SearchableVec::new(Vec::<String>::new()), None, window, cx).searchable(true));
                        this._subscription = Some(cx.subscribe_in(&select, window, |this, select, ev: &SelectEvent<SearchableVec<String>>, window, cx| {
                            let SelectEvent::Confirm(label) = ev;
                            let picked = label.as_ref().and_then(|l| this.items.iter().find(|i| &label_of(i) == l)).cloned();
                            // Counted by unit instead (6.4).
                            this.refused = picked.as_ref().is_some_and(|i| i.serialized);
                            this.chosen.extend(picked.filter(|i| !i.serialized));
                            select.update(cx, |s, cx| s.set_selected_index(None, window, cx));
                            this.offer(window, cx);
                        }));
                        this.items = items;
                        this.select = Some(select);
                        this.offer(window, cx);
                    }
                    Err(e) => this.error = Some(error_message(state(cx).lang, &e).into()),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// Lists only what can still be added.
    fn offer(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let labels: Vec<String> = self.items.iter().filter(|i| !self.taken.contains(&i.id) && !self.chosen.iter().any(|c| c.id == i.id)).map(label_of).collect();
        if let Some(select) = &self.select {
            select.update(cx, |s, cx| s.set_items(SearchableVec::new(labels), window, cx));
        }
        cx.notify();
    }

    fn ids(&self) -> Vec<i64> {
        self.chosen.iter().map(|i| i.id).collect()
    }
}

impl Render for ItemChooser {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let (s, lang) = (t(cx), state(cx).lang);
        let field = self.select.as_ref().map(|select| {
            let mut field = FormField::new(s.stock_count_add_item.to_string(), Select::new(select).large().placeholder(s.ui_pick_item)).required();
            if !self.chosen.is_empty() {
                field = field.hint(i18n::count_chosen(lang, self.chosen.len()));
            }
            field
        });
        let rows = self.chosen.iter().map(|item| {
            let id = item.id;
            div()
                .flex()
                .items_center()
                .gap(px(theme::SPACE_3))
                .child(div().flex_1().min_w_0().child(item.name.clone()).child(muted(cx).font_family(theme::FONT_MONO).child(item.code.clone().unwrap_or_default())))
                .child(remove_button(SharedString::from(format!("chosen-{id}")), i18n::count_remove_item(lang, &item.name)).on_click(cx.listener(move |this, _, w, cx| {
                    this.chosen.retain(|c| c.id != id);
                    this.offer(w, cx);
                })))
        });
        div()
            .flex()
            .flex_col()
            .gap(px(theme::SPACE_3))
            .children(self.error.clone().map(|message| {
                let this = cx.entity();
                StatePanel::error(cx, message, move |w, cx| this.update(cx, |c, cx| c.load(w, cx)))
            }))
            .when(self.select.is_none() && self.error.is_none(), |d| d.child(muted(cx).child(s.common_loading)))
            .children(field.map(|f| f.error(self.refused.then(|| s.errors_count_serialized.to_string()))))
            .children(rows)
    }
}

// ------------------------------------------------------------------ new count

enum NewEvent {
    Created(i64),
    Cancel,
}

struct NewCount {
    client: Arc<Client>,
    name: Entity<InputState>,
    scope: usize,
    scope_select: Choice,
    /// Category, subcategory or location choice for the scopes that need one.
    target: Option<Choice>,
    options: Vec<NameOption>,
    places: Vec<String>,
    value: Option<usize>,
    chooser: Entity<ItemChooser>,
    errors: HashMap<String, String>,
    form_error: Option<SharedString>,
    /// The choices of the chosen scope could not be loaded.
    target_error: Option<SharedString>,
    busy: bool,
    _subscriptions: Vec<Subscription>,
    target_subscription: Option<Subscription>,
}

impl EventEmitter<NewEvent> for NewCount {}

impl NewCount {
    fn new(client: Arc<Client>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let lang = state(cx).lang;
        let name = cx.new(|cx| InputState::new(window, cx).placeholder(t(cx).stock_count_name_hint));
        let labels: Vec<String> = SCOPES.iter().map(|k| i18n::count_scope_choice(lang, k).to_string()).collect();
        let scope_select = cx.new(|cx| SelectState::new(SearchableVec::new(labels), Some(IndexPath::default()), window, cx));
        let chooser = cx.new(|cx| ItemChooser::new(client.clone(), HashSet::new(), window, cx));
        let subs = vec![
            cx.subscribe_in(&scope_select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, window, cx| {
                let SelectEvent::Confirm(label) = ev;
                let lang = state(cx).lang;
                this.scope = label.as_ref().and_then(|l| SCOPES.iter().position(|k| i18n::count_scope_choice(lang, k) == l)).unwrap_or(0);
                this.errors.clear();
                this.load_target(window, cx);
            }),
            cx.subscribe_in(&name, window, |this, _, ev: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { .. } = ev {
                    this.save(window, cx);
                }
            }),
        ];
        name.update(cx, |input, cx| input.focus(window, cx));
        NewCount { client, name, scope: 0, scope_select, target: None, options: Vec::new(), places: Vec::new(), value: None, chooser, errors: HashMap::new(), form_error: None, target_error: None, busy: false, _subscriptions: subs, target_subscription: None }
    }

    fn load_target(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        (self.target, self.value, self.target_error) = (None, None, None);
        cx.notify();
        let (client, scope) = (self.client.clone(), self.scope);
        if !matches!(SCOPES[scope], "category" | "subcategory" | "location") {
            return;
        }
        cx.spawn_in(window, async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    match SCOPES[scope] {
                        "category" => client.name_options("/categories").map(|o| (o, Vec::new())),
                        "subcategory" => client.name_options("/subcategories").map(|o| (o, Vec::new())),
                        _ => client.item_locations().map(|p| (Vec::new(), p)),
                    }
                })
                .await;
            this.update_in(cx, |this, window, cx| {
                if this.scope != scope {
                    return;
                }
                match result {
                    Ok((options, places)) => {
                        let labels: Vec<String> = if places.is_empty() { options.iter().map(|o| o.name.clone()).collect() } else { places.clone() };
                        let select = cx.new(|cx| SelectState::new(SearchableVec::new(labels), None, window, cx));
                        this.target_subscription = Some(cx.subscribe_in(&select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
                            let SelectEvent::Confirm(label) = ev;
                            this.value = label.as_ref().and_then(|l| this.options.iter().position(|o| &o.name == l).or_else(|| this.places.iter().position(|p| p == l)));
                            cx.notify();
                        }));
                        (this.options, this.places, this.target) = (options, places, Some(select));
                    }
                    Err(e) => this.target_error = Some(error_message(state(cx).lang, &e).into()),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn save(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        let scope = SCOPES[self.scope];
        let option = |wanted: &str| self.value.filter(|_| scope == wanted).and_then(|i| self.options.get(i)).map(|o| o.id);
        // The server checks the name and the choice, and says which field is wrong.
        let input = CountInput {
            name: self.name.read(cx).value().trim().to_string(),
            scope: scope.to_string(),
            category_id: option("category"),
            subcategory_id: option("subcategory"),
            location: self.value.filter(|_| scope == "location").and_then(|i| self.places.get(i)).cloned(),
            item_ids: (scope == "items").then(|| self.chooser.read(cx).ids()),
        };
        self.busy = true;
        self.errors.clear();
        self.form_error = None;
        cx.notify();
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.create_stock_count(&input) }).await;
            this.update_in(cx, |this, window, cx| {
                this.busy = false;
                match result {
                    Ok(count) => {
                        let text = t(cx).stock_count_created;
                        toast(window, cx, ToastKind::Success, text);
                        cx.emit(NewEvent::Created(count.head.id));
                    }
                    Err(e) => {
                        this.errors = e.fields().into_iter().map(|(k, v)| (k.to_string(), v)).collect();
                        // A message for a field that is not on screen must still be seen.
                        let shown = ["name", "categoryId", "subcategoryId", "location", "itemIds"].iter().any(|k| this.errors.contains_key(*k));
                        this.form_error = (!shown || this.errors.contains_key("itemIds")).then(|| this.errors.get("itemIds").cloned().unwrap_or_else(|| error_message(state(cx).lang, &e)).into());
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }
}

impl Render for NewCount {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let error = |key: &str| self.errors.get(key).cloned();
        let scope = SCOPES[self.scope];
        let target = self.target.as_ref().map(|select| {
            let (label, key) = match scope {
                "category" => (s.fields_category, "categoryId"),
                "subcategory" => (s.fields_subcategory, "subcategoryId"),
                _ => (s.fields_location, "location"),
            };
            FormField::new(label.to_string(), Select::new(select).large().placeholder(s.stock_count_select_one)).required().error(error(key))
        });
        let cancel = cx.listener(|_, _, _, cx| cx.emit(NewEvent::Cancel));
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(breadcrumb(cx, "count-new-back", s.stock_count_title, s.stock_count_new_title, {
                let this = cx.entity();
                move |_, cx| this.update(cx, |_, cx| cx.emit(NewEvent::Cancel))
            }))
            .child(page_header(cx, s.stock_count_new_title, s.stock_count_new_desc, Vec::new()))
            .child(
                section_card(cx)
                    .max_w(px(theme::FORM_WIDE_WIDTH))
                    .child(FormField::new(s.fields_count_name.to_string(), Input::new(&self.name).large()).required().error(error("name")))
                    .child(FormField::new(s.stock_count_scope.to_string(), Select::new(&self.scope_select).large()).required())
                    .children(target)
                    .children(self.target_error.clone().map(|message| {
                        let this = cx.entity();
                        StatePanel::error(cx, message, move |w, cx| this.update(cx, |f, cx| f.load_target(w, cx)))
                    }))
                    .when(scope == "items", |d| d.child(self.chooser.clone()))
                    .children(self.form_error.clone().map(AlertBanner::danger))
                    .child(
                        form_actions()
                            .child(action_button("count-new-cancel", s.common_cancel, None, false).disabled(self.busy).on_click(cancel))
                            .child(action_button("count-new-save", if self.busy { s.common_saving } else { s.stock_count_create }, None, true).disabled(self.busy).on_click(cx.listener(|this, _, w, cx| this.save(w, cx)))),
                    ),
            )
    }
}

// ------------------------------------------------------------------ one count

enum CountEvent {
    Back,
    Deleted,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Show {
    All,
    Open,
    Done,
}

struct Row {
    input: Entity<InputState>,
    /// Typed and not yet on its way to the server, or refused by it.
    dirty: bool,
    error: Option<SharedString>,
    _subscription: Subscription,
}

enum Mode {
    Counting,
    /// The summary of a fresh read: exactly what the server will apply.
    Confirm(Box<StockCount>),
    Rename(Entity<InputState>, #[allow(dead_code)] Subscription), // held to keep listening
    Add(Entity<ItemChooser>),
}

struct CountDetail {
    client: Arc<Client>,
    id: i64,
    count: Load<StockCount>,
    rows: HashMap<i64, Row>,
    /// Typed numbers waiting to be sent, one after another in the order they were made.
    queue: VecDeque<(i64, Option<i64>)>,
    sending: Option<i64>,
    save_asked: bool,
    mode: Mode,
    /// A message and whether a save, rename or add is on its way.
    error: Option<SharedString>,
    busy: bool,
    search: Entity<InputState>,
    show: Show,
    /// Decided when the filter is chosen: a row must not leave from under the cursor once counted.
    shown: Option<HashSet<i64>>,
    scan: Option<(Entity<ScanPanel>, Subscription)>,
    /// History entries opened or closed by hand (the newest starts open).
    toggled: HashSet<i64>,
    /// Number of the newest read of the count: older answers are ignored.
    generation: u32,
    _search_subscription: Subscription,
}

impl EventEmitter<CountEvent> for CountDetail {}

impl CountDetail {
    fn new(client: Arc<Client>, id: i64, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder(t(cx).stock_count_search));
        let sub = cx.subscribe(&search, |_, _, ev: &InputEvent, cx| {
            if let InputEvent::Change = ev {
                cx.notify();
            }
        });
        let mut page = CountDetail {
            client,
            id,
            count: Load::Loading,
            rows: HashMap::new(),
            queue: VecDeque::new(),
            sending: None,
            save_asked: false,
            mode: Mode::Counting,
            error: None,
            busy: false,
            search,
            show: Show::All,
            shown: None,
            scan: None,
            toggled: HashSet::new(),
            generation: 0,
            _search_subscription: sub,
        };
        page.reload(window, cx);
        page
    }

    fn reload(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.generation += 1;
        let (client, id, generation) = (self.client.clone(), self.id, self.generation);
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.stock_count(id) }).await;
            this.update_in(cx, |this, window, cx| {
                if this.generation != generation {
                    return;
                }
                match result {
                    Ok(count) => this.apply(count, window, cx),
                    // A failed refresh keeps what is on screen, unless the count is gone.
                    Err(e) => match this.count {
                        Load::Ready(_) if e.code() != Some(&ErrorCode::NotFound) => complain(window, cx, |lang| error_message(lang, &e)),
                        _ => this.count = Load::Failed(e),
                    },
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// Takes the server's numbers into the fields, except where something typed is still on its way.
    fn apply(&mut self, count: StockCount, window: &mut Window, cx: &mut Context<Self>) {
        let ids: HashSet<i64> = count.lines.iter().map(|l| l.item_id).collect();
        self.rows.retain(|id, _| ids.contains(id));
        self.queue.retain(|(id, _)| ids.contains(id));
        for line in &count.lines {
            let value = line.counted.map(|n| n.to_string()).unwrap_or_default();
            let id = line.item_id;
            if !self.rows.contains_key(&id) {
                let input = cx.new(|cx| InputState::new(window, cx).placeholder(t(cx).stock_count_count_placeholder));
                let sub = cx.subscribe_in(&input, window, move |this, input, ev: &InputEvent, window, cx| match ev {
                    // The whole figure is selected, so typing replaces it.
                    InputEvent::Focus => input.update(cx, |i, cx| i.select_all(window, cx)),
                    InputEvent::Change => {
                        if let Some(row) = this.rows.get_mut(&id) {
                            (row.dirty, row.error) = (true, None);
                        }
                        cx.notify();
                    }
                    InputEvent::Blur => this.commit(id, window, cx),
                    InputEvent::PressEnter { .. } => this.next_field(id, window, cx),
                });
                self.rows.insert(id, Row { input, dirty: false, error: None, _subscription: sub });
            }
            let waiting = self.sending == Some(id) || self.queue.iter().any(|(q, _)| *q == id);
            let row = &self.rows[&id];
            if !row.dirty && !waiting && row.input.read(cx).value().as_ref() != value {
                row.input.update(cx, |i, cx| i.set_value(value, window, cx));
            }
        }
        self.count = Load::Ready(count);
    }

    /// Queues what was typed. An emptied field clears the count; Enter alone sends nothing, because re-sending a stored
    /// figure would take the stock of now and invent a difference.
    fn commit(&mut self, id: i64, window: &mut Window, cx: &mut Context<Self>) {
        let wrong = t(cx).stock_count_whole_number;
        let Some(row) = self.rows.get_mut(&id) else { return };
        if !row.dirty {
            return;
        }
        let text = row.input.read(cx).value().trim().to_string();
        let counted = match text.is_empty() {
            true => None,
            false => match text.parse::<i64>().ok().filter(|_| text.bytes().all(|b| b.is_ascii_digit())) {
                Some(n) => Some(n),
                None => {
                    row.error = Some(wrong.into());
                    cx.notify();
                    return;
                }
            },
        };
        (row.dirty, row.error) = (false, None);
        self.queue.push_back((id, counted));
        self.pump(window, cx);
    }

    fn commit_all(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        for id in self.rows.keys().copied().collect::<Vec<_>>() {
            self.commit(id, window, cx);
        }
    }

    fn pump(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.sending.is_some() {
            return;
        }
        let Some((item, counted)) = self.queue.pop_front() else { return };
        self.sending = Some(item);
        let (client, id) = (self.client.clone(), self.id);
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.type_count(id, item, counted) }).await;
            this.update_in(cx, |this, window, cx| {
                this.sending = None;
                if let Err(e) = result {
                    let message = e.fields().into_iter().find(|(k, _)| *k == "counted").map_or_else(|| error_message(state(cx).lang, &e), |(_, v)| v);
                    let name = this.line(item).map(|l| l.name.clone()).unwrap_or_default();
                    toast(window, cx, ToastKind::Error, format!("{name}: {message}"));
                    if let Some(row) = this.rows.get_mut(&item) {
                        (row.dirty, row.error) = (true, Some(message.into()));
                    }
                }
                if this.queue.is_empty() {
                    if std::mem::take(&mut this.save_asked) {
                        this.summarise(window, cx);
                    } else {
                        this.reload(window, cx);
                    }
                } else {
                    this.pump(window, cx);
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn line(&self, item: i64) -> Option<&CountLine> {
        match &self.count {
            Load::Ready(c) => c.lines.iter().find(|l| l.item_id == item),
            _ => None,
        }
    }

    /// The lines the search and the filter leave, in the server's order.
    fn visible(&self, cx: &App) -> Vec<CountLine> {
        let needle = self.search.read(cx).value().trim().to_lowercase();
        let Load::Ready(count) = &self.count else { return Vec::new() };
        count
            .lines
            .iter()
            .filter(|l| self.shown.as_ref().is_none_or(|ids| ids.contains(&l.item_id)))
            .filter(|l| needle.is_empty() || format!("{} {}", l.name, l.code).to_lowercase().contains(&needle))
            .cloned()
            .collect()
    }

    fn next_field(&mut self, id: i64, window: &mut Window, cx: &mut Context<Self>) {
        let lines = self.visible(cx);
        let next = lines.iter().position(|l| l.item_id == id).and_then(|i| lines[i + 1..].iter().find(|l| !l.serialized)).and_then(|l| self.rows.get(&l.item_id));
        match next {
            Some(row) => row.input.update(cx, |i, cx| i.focus(window, cx)),
            None => {
                self.commit(id, window, cx);
                window.blur(cx);
            }
        }
    }

    fn set_show(&mut self, show: Show, cx: &mut Context<Self>) {
        self.show = show;
        self.shown = match (&self.count, show) {
            (Load::Ready(c), Show::Open | Show::Done) => Some(c.lines.iter().filter(|l| (show == Show::Done) == l.counted.is_some()).map(|l| l.item_id).collect()),
            _ => None,
        };
        cx.notify();
    }

    fn refused(&self) -> Vec<String> {
        let Load::Ready(count) = &self.count else { return Vec::new() };
        count.lines.iter().filter(|l| self.rows.get(&l.item_id).is_some_and(|r| r.error.is_some())).map(|l| l.name.clone()).collect()
    }

    fn say_unsaved(&self, names: &[String], window: &mut Window, cx: &mut Context<Self>) {
        complain(window, cx, |lang| i18n::count_unsaved(lang, &names.join(", ")));
    }

    /// Save: the typed numbers must be on the server before the summary is shown.
    fn ask_save(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        window.blur(cx);
        self.commit_all(window, cx);
        let refused = self.refused();
        if !refused.is_empty() {
            return self.say_unsaved(&refused, window, cx);
        }
        if self.sending.is_some() {
            self.save_asked = true;
        } else {
            self.summarise(window, cx);
        }
    }

    fn summarise(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let refused = self.refused();
        if !refused.is_empty() {
            self.reload(window, cx);
            return self.say_unsaved(&refused, window, cx);
        }
        self.generation += 1;
        let (client, id, generation) = (self.client.clone(), self.id, self.generation);
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.stock_count(id) }).await;
            this.update_in(cx, |this, window, cx| {
                if this.generation != generation {
                    return;
                }
                match result {
                    Ok(count) => {
                        this.apply(count.clone(), window, cx);
                        if count.head.totals.counted == 0 {
                            let text = t(cx).errors_count_nothing;
                            toast(window, cx, ToastKind::Error, text);
                        } else {
                            (this.mode, this.error) = (Mode::Confirm(Box::new(count)), None);
                        }
                    }
                    Err(e) => complain(window, cx, |lang| error_message(lang, &e)),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// Save, rename or add: one call, then the count is read again. A refusal stays on screen with its message.
    fn send(&mut self, done: &'static str, run: impl FnOnce(&Client, i64) -> Result<(), ezi_core::api::ApiError> + Send + 'static, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        (self.busy, self.error) = (true, None);
        cx.notify();
        let (client, id) = (self.client.clone(), self.id);
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { run(&client, id) }).await;
            this.update_in(cx, |this, window, cx| {
                this.busy = false;
                match result {
                    Ok(()) => {
                        toast(window, cx, ToastKind::Success, done);
                        this.mode = Mode::Counting;
                        this.set_show(Show::All, cx);
                        this.reload(window, cx);
                    }
                    // The field message says more than the general one.
                    Err(e) => this.error = Some(e.fields().into_iter().next().map_or_else(|| error_message(state(cx).lang, &e), |(_, v)| v).into()),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn confirm_remove(&mut self, line: &CountLine, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let this = cx.entity();
        let (id, item) = (self.id, line.item_id);
        let body = if line.counted.is_none() { s.stock_count_remove_empty_body } else { s.stock_count_remove_body };
        confirm(window, cx, i18n::count_remove_title(lang, &line.name), body, i18n::count_remove_item(lang, &line.name), true, move |window, cx| {
            this.update(cx, |page, cx| {
                let client = page.client.clone();
                cx.spawn_in(window, async move |this, cx| {
                    let result = cx.background_executor().spawn(async move { client.remove_count_item(id, item) }).await;
                    this.update_in(cx, |this, window, cx| {
                        if let Err(e) = result {
                            complain(window, cx, |lang| error_message(lang, &e));
                        }
                        this.reload(window, cx);
                    })
                    .ok();
                })
                .detach();
            });
        });
    }

    fn confirm_delete(&mut self, name: &str, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let this = cx.entity();
        let id = self.id;
        confirm(window, cx, i18n::count_delete_title(lang, name), s.stock_count_delete_body, s.stock_count_delete, true, move |window, cx| {
            this.update(cx, |page, cx| {
                let client = page.client.clone();
                cx.spawn_in(window, async move |this, cx| {
                    let result = cx.background_executor().spawn(async move { client.delete_stock_count(id) }).await;
                    this.update_in(cx, |_, window, cx| match result {
                        Ok(()) => {
                            let text = t(cx).stock_count_deleted;
                            toast(window, cx, ToastKind::Success, text);
                            cx.emit(CountEvent::Deleted);
                        }
                        Err(e) => complain(window, cx, |lang| error_message(lang, &e)),
                    })
                    .ok();
                })
                .detach();
            });
        });
    }

    fn export(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (client, id, lang) = (self.client.clone(), self.id, state(cx).lang);
        cx.spawn_in(window, async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let file = client.export_stock_count(id).map_err(|e| error_message(lang, &e))?;
                    files::save_to_downloads(&file.file_name, &file.bytes)
                })
                .await;
            this.update_in(cx, |_, window, cx| match result {
                Ok(path) => toast(window, cx, ToastKind::Success, i18n::export_saved(lang, &path.to_string_lossy())),
                Err(text) => toast(window, cx, ToastKind::Error, text),
            })
            .ok();
        })
        .detach();
    }

    fn open_scan(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        let panel = cx.new(|cx| ScanPanel::new(client, true, window, cx));
        let sub = cx.subscribe_in(&panel, window, |this, _, ev: &ScanEvent, window, cx| {
            this.scan = None;
            if let ScanEvent::Found(item) = ev {
                this.scanned(item, window, cx);
            }
            cx.notify();
        });
        self.scan = Some((panel, sub));
        cx.notify();
    }

    /// The scanned item is brought up alone with the cursor in its field.
    fn scanned(&mut self, item: &LookupItem, window: &mut Window, cx: &mut Context<Self>) {
        let Some(code) = self.line(item.id).map(|l| l.code.clone()) else {
            return complain(window, cx, |lang| i18n::scan_not_in_count(lang, &item.name));
        };
        self.set_show(Show::All, cx);
        self.search.update(cx, |s, cx| s.set_value(code, window, cx));
        if let Some(row) = self.rows.get(&item.id) {
            row.input.update(cx, |i, cx| i.focus(window, cx));
        }
    }

    fn open_rename(&mut self, name: String, window: &mut Window, cx: &mut Context<Self>) {
        let input = cx.new(|cx| InputState::new(window, cx).default_value(name));
        input.update(cx, |i, cx| {
            i.focus(window, cx);
            i.select_all(window, cx);
        });
        let sub = cx.subscribe_in(&input, window, |this, _, ev: &InputEvent, window, cx| {
            if let InputEvent::PressEnter { .. } = ev {
                this.rename(window, cx);
            }
        });
        (self.mode, self.error) = (Mode::Rename(input, sub), None);
        cx.notify();
    }

    fn rename(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Mode::Rename(input, _) = &self.mode else { return };
        let name = input.read(cx).value().trim().to_string();
        self.send(t(cx).stock_count_renamed, move |c, id| c.rename_stock_count(id, &name), window, cx);
    }

    fn open_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Load::Ready(count) = &self.count else { return };
        let (client, taken) = (self.client.clone(), count.lines.iter().map(|l| l.item_id).collect());
        let chooser = cx.new(|cx| ItemChooser::new(client, taken, window, cx));
        (self.mode, self.error) = (Mode::Add(chooser), None);
        cx.notify();
    }

    fn cancel_mode(&mut self, cx: &mut Context<Self>) {
        (self.mode, self.error) = (Mode::Counting, None);
        cx.notify();
    }

    /// The card of the save summary, the rename field or the item chooser, with Cancel and its own action.
    fn mode_card(&self, cx: &mut Context<Self>) -> Option<Div> {
        let (s, lang) = (t(cx), state(cx).lang);
        let saving = |label: &'static str| if self.busy { s.common_saving } else { label };
        let (title, body, action): (SharedString, Div, Button) = match &self.mode {
            Mode::Counting => return None,
            Mode::Confirm(count) => {
                let totals = &count.head.totals;
                let list = count.lines.iter().filter(|l| l.difference.is_some_and(|d| d != 0)).map(|l| {
                    let compare = i18n::count_compare(lang, &format_number(l.system_stock.unwrap_or(0)), &format_number(l.counted.unwrap_or(0)), &l.unit);
                    div().flex().justify_between().gap(px(theme::SPACE_3)).child(div().min_w_0().child(l.name.clone()).child(muted(cx).child(compare))).child(difference(cx, l.difference))
                });
                let skipped: Vec<&str> = count.lines.iter().filter(|l| l.serialized).map(|l| l.name.as_str()).collect();
                let body = div()
                    .flex()
                    .flex_col()
                    .gap(px(theme::SPACE_3))
                    .child(div().child(i18n::count_save_body(lang, totals.differences, totals.not_counted)))
                    .children((!skipped.is_empty()).then(|| muted(cx).child(i18n::count_skipped_serial(lang, &skipped.join(", ")))))
                    .children(list);
                let action = action_button("count-save-confirm", saving(s.stock_count_save_confirm), None, true)
                    .on_click(cx.listener(|this, _, w, cx| this.send(t(cx).stock_count_saved, |c, id| c.save_stock_count(id), w, cx)));
                (i18n::count_save_title(lang, &count.head.name).into(), body, action)
            }
            Mode::Rename(input, _) => {
                let body = div().child(FormField::new(s.fields_count_name.to_string(), Input::new(input).large()).required());
                let action = action_button("count-rename-save", saving(s.common_save), None, true).on_click(cx.listener(|this, _, w, cx| this.rename(w, cx)));
                (s.stock_count_rename.into(), body, action)
            }
            Mode::Add(chooser) => {
                let body = div().flex().flex_col().gap(px(theme::SPACE_3)).child(muted(cx).child(s.stock_count_add_desc)).child(chooser.clone());
                let chooser = chooser.clone();
                let action = action_button("count-add-save", saving(s.stock_count_add), None, true).on_click(cx.listener(move |this, _, w, cx| {
                    let ids = chooser.read(cx).ids();
                    this.send(t(cx).stock_count_added, move |c, id| c.add_count_items(id, &ids), w, cx)
                }));
                (s.stock_count_add_items.into(), body, action)
            }
        };
        Some(
            section_card(cx)
                .max_w(px(theme::FORM_WIDE_WIDTH))
                .child(section_title(cx, title))
                .child(body)
                .children(self.error.clone().map(AlertBanner::danger))
                .child(
                    form_actions()
                        .child(action_button("count-mode-cancel", s.common_cancel, None, false).disabled(self.busy).on_click(cx.listener(|this, _, _, cx| this.cancel_mode(cx))))
                        .child(action.disabled(self.busy)),
                ),
        )
    }

    fn row(&self, line: &CountLine, first: bool, cx: &mut Context<Self>) -> Option<Div> {
        let (s, lang) = (t(cx), state(cx).lang);
        let row = self.rows.get(&line.item_id)?;
        let item = line.item_id;
        let mut info = Vec::new();
        if !line.location.is_empty() {
            info.push(line.location.clone());
        }
        if !line.item_active {
            info.push(s.items_inactive_tag.to_string());
        }
        info.push(match line.system_stock {
            Some(n) => i18n::count_system_was(lang, &format_number(n), &line.unit),
            None => line.unit.clone(),
        });
        let removed = line.clone();
        Some(
            div()
                .flex()
                .flex_col()
                .gap(px(theme::SPACE_HALF))
                .px(px(theme::CARD_PADDING))
                .py(px(theme::SPACE_3))
                .when(!first, |d| d.border_t_1())
                .border_color(color(cx, Token::Border))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(theme::SPACE_4))
                        .child(div().flex_1().min_w_0().child(strong(cx, line.name.clone())).child(muted(cx).flex().flex_wrap().gap(px(theme::SPACE_1)).child(div().font_family(theme::FONT_MONO).child(line.code.clone())).child(format!("· {}", info.join(" · ")))))
                        .child(difference(cx, line.difference))
                        // A click anywhere else sends the number too: it does not take the focus here, unlike in a browser.
                        .child(match line.serialized {
                            true => muted(cx).w(px(theme::LINE_QUANTITY_WIDTH)).child(s.stock_count_by_serial).into_any_element(),
                            false => div().w(px(theme::LINE_QUANTITY_WIDTH)).child(Input::new(&row.input).large()).on_mouse_down_out(cx.listener(move |this, _, w, cx| this.commit(item, w, cx))).into_any_element(),
                        })
                        .child(remove_button(SharedString::from(format!("count-remove-{item}")), i18n::count_remove_item(lang, &line.name)).on_click(cx.listener(move |this, _, w, cx| this.confirm_remove(&removed, w, cx)))),
                )
                .children(row.error.clone().map(|e| div().flex().justify_end().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::DangerIcon)).child(e))),
        )
    }

    fn history(&self, saves: &[CountSave], cx: &mut Context<Self>) -> Div {
        let (s, lang) = (t(cx), state(cx).lang);
        let mut card = section_card(cx).child(section_title(cx, s.stock_count_history));
        if saves.is_empty() {
            return card.child(muted(cx).child(s.stock_count_history_empty));
        }
        for (i, save) in saves.iter().enumerate() {
            let id = save.id;
            let open = (i == 0) != self.toggled.contains(&id);
            let head = div()
                .id(("count-history", id as u64))
                .flex()
                .flex_wrap()
                .items_center()
                .gap(px(theme::SPACE_3))
                .min_h(px(theme::CONTROL_HEIGHT))
                .rounded(px(theme::RADIUS))
                .cursor_pointer()
                .keyboard(cx)
                .child(icon(cx, if open { IconName::ChevronDown } else { IconName::ChevronRight }, theme::ICON, Token::MutedForeground))
                .child(strong(cx, format_date_time(&save.saved_at)))
                .child(muted(cx).child(save.saved_by_name.clone()))
                .child(match &save.transaction_number {
                    Some(number) => muted(cx).font_family(theme::FONT_MONO).child(number.clone()),
                    None => muted(cx).child(s.stock_count_no_adjustment),
                })
                .on_click(cx.listener(move |this, _, _, cx| {
                    if !this.toggled.remove(&id) {
                        this.toggled.insert(id);
                    }
                    cx.notify();
                }));
            card = card.child(head);
            if open {
                let differences = save.lines.iter().filter(|l| l.difference != 0).map(|l| {
                    let numbers = format!("{}: {} {u} · {}: {} {u}", s.stock_count_col_system, format_number(l.system_stock), s.stock_count_col_counted, format_number(l.counted), u = l.unit);
                    div().flex().justify_between().gap(px(theme::SPACE_3)).child(div().min_w_0().child(l.name.clone()).child(muted(cx).child(numbers))).child(difference(cx, Some(l.difference)))
                });
                card = card.children(differences).child(muted(cx).child(i18n::count_matched(lang, save.lines.iter().filter(|l| l.difference == 0).count())));
            }
        }
        card
    }

    fn counting(&self, count: &StockCount, cx: &mut Context<Self>) -> Div {
        let (s, lang) = (t(cx), state(cx).lang);
        let totals = count.head.totals.clone();
        let this = cx.entity();
        let done = totals.counted as f32 / totals.items.max(1) as f32;
        let progress = section_card(cx)
            .child(div().flex().flex_wrap().justify_between().gap(px(theme::SPACE_3)).child(strong(cx, i18n::count_progress(lang, totals.counted, totals.items))).child(muted(cx).child(i18n::count_differences(lang, totals.differences))))
            .child(div().h(px(theme::SPACE_3)).rounded_full().bg(color(cx, Token::Muted)).child(div().h_full().rounded_full().bg(color(cx, Token::Heading)).w(relative(done))));
        let chips = [(Show::All, s.stock_count_show_all, totals.items), (Show::Open, s.stock_count_not_counted, totals.not_counted), (Show::Done, s.stock_count_show_done, totals.counted)];
        let chips = chips.into_iter().enumerate().map(|(n, (show, label, number))| {
            let this = this.clone();
            Chip::new(format!("count-show-{n}"), format!("{label} {number}"), self.show == show, move |_, cx| this.update(cx, |p, cx| p.set_show(show, cx)))
        });
        let lines = self.visible(cx);
        let mut list = section_card(cx).p_0().gap_0();
        if lines.is_empty() {
            let text = if count.lines.is_empty() { s.stock_count_no_items } else { s.stock_count_no_match };
            list = list.child(div().p(px(theme::CARD_PADDING)).text_color(color(cx, Token::MutedForeground)).child(text));
        }
        for (i, line) in lines.iter().enumerate() {
            list = list.children(self.row(line, i == 0, cx));
        }
        let save = |id: &'static str, cx: &mut Context<Self>| action_button(id, s.stock_count_save, None, true).disabled(totals.items == 0).on_click(cx.listener(|this, _, w, cx| this.ask_save(w, cx)));
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(progress)
            .child(
                div()
                    .flex()
                    .gap(px(theme::SPACE_3))
                    .child(div().flex_1().min_w_0().child(Input::new(&self.search).large().prefix(icon(cx, IconName::Search, theme::ICON, Token::MutedForeground))))
                    .child(action_button("count-scan", s.scan_button, Some(IconName::ScanLine), false).on_click(cx.listener(|this, _, w, cx| this.open_scan(w, cx)))),
            )
            .children(self.scan.as_ref().map(|(panel, _)| panel.clone()))
            .child(div().flex().flex_wrap().gap(px(theme::LOGO_GAP)).children(chips))
            .child(list)
            .child(
                div()
                    .flex()
                    .justify_between()
                    .child(action_button("count-add", s.stock_count_add_items, Some(IconName::Plus), false).on_click(cx.listener(|this, _, w, cx| this.open_add(w, cx))))
                    .child(save("count-save-bottom", cx)),
            )
            .child(self.history(&count.saves, cx))
    }
}

impl Render for CountDetail {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let this = cx.entity();
        let back = {
            let this = this.clone();
            move |window: &mut Window, cx: &mut App| {
                this.update(cx, |p, cx| {
                    p.commit_all(window, cx);
                    cx.emit(CountEvent::Back);
                })
            }
        };
        let root = div().flex().flex_col().gap(px(theme::PANEL_GAP));
        let count = match &self.count {
            Load::Loading => return root.child(breadcrumb(cx, "count-back", s.stock_count_title, "", back)).child(StatePanel::loading(cx)),
            Load::Failed(e) => {
                let panel = if e.code() == Some(&ErrorCode::NotFound) {
                    StatePanel::action(s.states_record_not_found, s.states_record_not_found_body, s.stock_count_not_found_back, move |_, cx| this.update(cx, |_, cx| cx.emit(CountEvent::Back)))
                } else {
                    StatePanel::error(cx, error_message(lang, e), move |w, cx| this.update(cx, |p, cx| p.reload(w, cx)))
                };
                return root.child(breadcrumb(cx, "count-back", s.stock_count_title, "", back)).child(panel);
            }
            Load::Ready(count) => count.clone(),
        };
        let name = count.head.name.clone();
        let (rename_name, delete_name) = (name.clone(), name.clone());
        let mut actions = vec![
            action_button("count-rename", s.stock_count_rename, Some(IconName::Pencil), false).on_click(cx.listener(move |this, _, w, cx| this.open_rename(rename_name.clone(), w, cx))).into_any_element(),
            action_button("count-delete", s.stock_count_delete, Some(IconName::Trash), false).danger().on_click(cx.listener(move |this, _, w, cx| this.confirm_delete(&delete_name, w, cx))).into_any_element(),
        ];
        if count.head.save_count > 0 {
            actions.push(action_button("count-export", s.common_export_excel, Some(IconName::Download), false).on_click(cx.listener(|this, _, w, cx| this.export(w, cx))).into_any_element());
        }
        actions.push(action_button("count-save", s.stock_count_save, None, true).disabled(count.head.totals.items == 0).on_click(cx.listener(|this, _, w, cx| this.ask_save(w, cx))).into_any_element());
        let body = match self.mode_card(cx) {
            Some(card) => card,
            None => self.counting(&count, cx),
        };
        root.child(breadcrumb(cx, "count-back", s.stock_count_title, name.clone(), back))
            .child(detail_header(cx, name, Vec::new(), s.stock_count_counting_help, if matches!(self.mode, Mode::Counting) { actions } else { Vec::new() }))
            .child(body)
    }
}

// ------------------------------------------------------------------ the page

enum View {
    List,
    New(Entity<NewCount>, #[allow(dead_code)] Subscription), // held to keep listening
    Detail(i64),
}

pub struct StockCountPage {
    client: Arc<Client>,
    view: View,
    search: Entity<InputState>,
    page: u32,
    list: Load<(Vec<CountHead>, ListMeta)>,
    list_generation: u32,
    /// Opened counts are kept until sign-out, so a number still on its way is never dropped.
    details: HashMap<i64, (Entity<CountDetail>, Subscription)>,
    route: crate::motion::RouteTracker,
    _subscription: Subscription,
}

impl StockCountPage {
    pub fn new(client: Arc<Client>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder(t(cx).common_search));
        let sub = cx.subscribe(&search, |this, _, ev: &InputEvent, cx| {
            if let InputEvent::Change = ev {
                this.page = 1;
                this.fetch(cx);
            }
        });
        let mut page = StockCountPage { client, view: View::List, search, page: 1, list: Load::Loading, list_generation: 0, details: HashMap::new(), route: Default::default(), _subscription: sub };
        page.fetch(cx);
        page
    }

    /// The sidebar was clicked: what is typed in an open count is sent, and the list is read again.
    pub fn show_list(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let View::Detail(id) = self.view {
            if let Some((detail, _)) = self.details.get(&id) {
                detail.update(cx, |d, cx| d.commit_all(window, cx));
            }
        }
        self.view = View::List;
        self.fetch(cx);
    }

    fn fetch(&mut self, cx: &mut Context<Self>) {
        self.list_generation += 1;
        let (generation, client) = (self.list_generation, self.client.clone());
        let (page, search) = (self.page.to_string(), self.search.read(cx).value().trim().to_string());
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let size = PAGE_SIZE.to_string();
                    client.stock_counts(&[("page", &page), ("pageSize", &size), ("sort", "createdAt:desc"), ("search", &search)]).map(|r| {
                        let meta = r.meta.unwrap_or(ListMeta { page: 1, page_size: PAGE_SIZE, total: r.data.len() as u32 });
                        (r.data, meta)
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

    fn open_new(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        let form = cx.new(|cx| NewCount::new(client, window, cx));
        let sub = cx.subscribe_in(&form, window, |this, _, ev: &NewEvent, window, cx| match ev {
            NewEvent::Created(id) => this.open_detail(*id, window, cx),
            NewEvent::Cancel => this.show_list(window, cx),
        });
        self.view = View::New(form, sub);
        cx.notify();
    }

    fn open_detail(&mut self, id: i64, window: &mut Window, cx: &mut Context<Self>) {
        if let Some((detail, _)) = self.details.get(&id) {
            detail.update(cx, |d, cx| {
                d.mode = Mode::Counting;
                d.reload(window, cx);
            });
        } else {
            let client = self.client.clone();
            let detail = cx.new(|cx| CountDetail::new(client, id, window, cx));
            let sub = cx.subscribe_in(&detail, window, move |this, _, ev: &CountEvent, window, cx| {
                if let CountEvent::Deleted = ev {
                    this.view = View::List;
                    this.details.remove(&id);
                }
                this.show_list(window, cx);
            });
            self.details.insert(id, (detail, sub));
        }
        self.view = View::Detail(id);
        cx.notify();
    }

    fn render_list(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let (s, lang) = (t(cx), state(cx).lang);
        let this = cx.entity();
        let new_label = s.stock_count_new.trim_start_matches("+ ");
        let body: AnyElement = match &self.list {
            Load::Loading => StatePanel::loading(cx).into_any_element(),
            Load::Failed(e) => {
                let message = error_message(lang, e);
                let this = this.clone();
                StatePanel::error(cx, message, move |_, cx| this.update(cx, |p, cx| p.fetch(cx))).into_any_element()
            }
            Load::Ready((rows, meta)) => {
                let columns = vec![Column::new(s.stock_count_col_name), Column::new(s.stock_count_col_items).right().width(theme::COL_MINIMUM), Column::new(s.stock_count_col_last).width(theme::COL_CATEGORY), Column::new(s.items_created_at).width(theme::COL_CATEGORY)];
                let cells: Vec<Vec<Cell>> = rows
                    .iter()
                    .map(|r| {
                        let pending = (r.totals.counted > 0).then(|| div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::WarningIcon)).child(i18n::count_pending(lang, r.totals.counted)));
                        let name = div().child(strong(cx, r.name.clone())).children(pending);
                        let last = r.last_saved_at.as_deref().map_or_else(|| s.stock_count_never.to_string(), format_date);
                        vec![Cell::Element(name.into_any_element()), format_number(r.totals.items).into(), last.into(), format_date(&r.created_at).into()]
                    })
                    .collect();
                let ids: Vec<i64> = rows.iter().map(|r| r.id).collect();
                let empty: AnyElement = if self.search.read(cx).value().trim().is_empty() {
                    let this = this.clone();
                    StatePanel::action(s.stock_count_empty_title, s.stock_count_empty_body, new_label, move |w, cx| this.update(cx, |p, cx| p.open_new(w, cx))).into_any_element()
                } else {
                    StatePanel::empty(cx).into_any_element()
                };
                let (this_page, this_row) = (this.clone(), this.clone());
                DataTable::new("counts", columns)
                    .rows(cells)
                    .empty(empty)
                    .paging(Paging { page: meta.page, page_size: meta.page_size, total: meta.total }, move |p, _, cx| {
                        this_page.update(cx, |page, cx| {
                            page.page = p;
                            page.fetch(cx);
                        })
                    })
                    .on_row_click(move |i, window, cx| {
                        if let Some(id) = ids.get(i).copied() {
                            this_row.update(cx, |page, cx| page.open_detail(id, window, cx));
                        }
                    })
                    .into_any_element()
            }
        };
        let add = action_button("count-new", new_label, Some(IconName::Plus), true).on_click(cx.listener(|this, _, w, cx| this.open_new(w, cx)));
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(page_header(cx, s.stock_count_title, s.stock_count_description, vec![add.into_any_element()]))
            .child(Input::new(&self.search).large().prefix(icon(cx, IconName::Search, theme::ICON, Token::MutedForeground)))
            .child(body)
            .into_any_element()
    }
}

impl Render for StockCountPage {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let tag = match &self.view {
            View::List => 0,
            View::New(..) => 1,
            View::Detail(id) => (1 << 32) | *id as u64,
        };
        let element = match &self.view {
            View::List => self.render_list(cx),
            View::New(form, _) => form.clone().into_any_element(),
            View::Detail(id) => self.details.get(id).map_or_else(|| div().into_any_element(), |(d, _)| d.clone().into_any_element()),
        };
        crate::motion::routed(cx, "stock-count", self.route.epoch(tag), element)
    }
}
