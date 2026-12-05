//! Items: the list with search and filters, and the item detail with photo, QR code and stock movements.
//! Same data and the same filters as the web Items page; Staff get the limited view the server gives them.

use std::rc::Rc;
use std::sync::Arc;

use ezi_core::api::{Client, ListMeta, Lang};
use ezi_core::format::{format_date, format_number};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::{Item, NameOption};
use ezi_core::theme::{self, Token};
use gpui_kit::component::button::*;
use gpui_kit::assets::IconName;
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::select::{SearchableVec, Select, SelectEvent, SelectState};
use gpui_kit::component::IndexPath;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::asset_card::{AssetCard, AssetEvent};
use crate::item_form::{Done, ItemForm};
use crate::item_import::ItemImport;
use crate::load::Load;
use crate::scan::{ScanEvent, ScanPanel};
use crate::state::{color, state, t};
use crate::widgets::{action_button, breadcrumb, confirm, detail, detail_header, icon, item_name, item_stock_panel, page_header, section_card, section_title, stock_level, stock_tone, tile, toast, Badge, Cell, Chip, Column, DataTable, Paging, PhotoView, QrView, StatePanel, ToastKind};
use ezi_core::files;

/// Rows per page: the dense layout of the redesign (PRD_REDESIGN.md 10.2).
const PAGE_SIZE: u32 = 8;

type Choice = Entity<SelectState<SearchableVec<String>>>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum View {
    List,
    Detail(i64),
    Form,
    Import,
}

#[derive(Default, Clone, PartialEq)]
struct Filters {
    category: Option<i64>,
    subcategory: Option<i64>,
    stock: Option<&'static str>,
    /// Admin only: `Active` (default), `Inactive`, or empty for all records.
    status: &'static str,
}

pub struct ItemsPage {
    /// Open while "Scan" is in use.
    scan: Option<(Entity<ScanPanel>, Subscription)>,
    client: Arc<Client>,
    admin: bool,
    view: View,
    search: Entity<InputState>,
    /// The number on each status pill: All, Safe, Low, Out.
    counts: [Option<u32>; 4],
    status_select: Option<Choice>,
    category_select: Option<Choice>,
    subcategory_select: Option<Choice>,
    categories: Vec<NameOption>,
    subcategories: Vec<NameOption>,
    filters: Filters,
    page: u32,
    list: Load<(Vec<Item>, ListMeta)>,
    list_generation: u32,
    detail: Load<Item>,
    photo: Option<Arc<Vec<u8>>>,
    /// Admin only: units and serial numbers of the shown item.
    assets: Option<(Entity<AssetCard>, Subscription)>,
    detail_generation: u32,
    form: Option<Entity<ItemForm>>,
    import: Option<Entity<ItemImport>>,
    exporting: bool,
    route: crate::motion::RouteTracker,
    _subscriptions: Vec<Subscription>,
}

fn choice(labels: Vec<String>, window: &mut Window, cx: &mut Context<ItemsPage>) -> Choice {
    cx.new(|cx| SelectState::new(SearchableVec::new(labels), Some(IndexPath::default()), window, cx))
}

impl ItemsPage {
    pub fn new(client: Arc<Client>, admin: bool, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let s = t(cx);
        let status_select = admin.then(|| choice([s.items_active_only, s.items_inactive_only, s.items_all_records].map(String::from).to_vec(), window, cx));
        let search = cx.new(|cx| InputState::new(window, cx).placeholder(s.items_search_placeholder.to_string()));

        let mut subs = Vec::new();
        subs.push(cx.subscribe_in(&search, window, |this, _, ev: &InputEvent, _, cx| {
            if let InputEvent::Change = ev {
                this.page = 1;
                this.fetch_list(cx);
            }
        }));
        if let Some(status) = &status_select {
            subs.push(cx.subscribe_in(status, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
                if let SelectEvent::Confirm(Some(label)) = ev {
                    let s = t(cx);
                    this.filters.status = if label == s.items_inactive_only {
                        "Inactive"
                    } else if label == s.items_all_records {
                        ""
                    } else {
                        "Active"
                    };
                    this.page = 1;
                    this.fetch_list(cx);
                }
            }));
        }

        let mut page = ItemsPage {
            client,
            admin,
            view: View::List,
            search,
            counts: [None; 4],
            status_select,
            category_select: None,
            subcategory_select: None,
            categories: Vec::new(),
            subcategories: Vec::new(),
            filters: Filters { status: "Active", ..Filters::default() },
            page: 1,
            list: Load::Loading,
            list_generation: 0,
            detail: Load::Loading,
            photo: None,
            assets: None,
            detail_generation: 0,
            form: None,
            import: None,
            scan: None,
            exporting: false,
            route: Default::default(),
            _subscriptions: subs,
        };
        page.fetch_list(cx);
        page.fetch_options(window, cx);
        page
    }

    /// Loads the category and subcategory choices, then builds their selects.
    fn fetch_options(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move { Ok::<_, ezi_core::api::ApiError>((client.name_options("/categories")?, client.name_options("/subcategories")?)) })
                .await;
            this.update_in(cx, |this, window, cx| {
                // A failed options request only means the two filters are missing; the list itself still works.
                let Ok((categories, subcategories)) = result else { return };
                let all = t(cx);
                let label = |first: &str, items: &[NameOption]| std::iter::once(first.to_string()).chain(items.iter().map(|o| o.name.clone())).collect::<Vec<_>>();
                let category_select = choice(label(all.items_all_categories, &categories), window, cx);
                let subcategory_select = choice(label(all.items_all_subcategories, &subcategories), window, cx);
                this._subscriptions.push(cx.subscribe_in(&category_select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
                    let SelectEvent::Confirm(label) = ev;
                    {
                        this.filters.category = label.as_ref().and_then(|l| this.categories.iter().find(|c| &c.name == l)).map(|c| c.id);
                        this.page = 1;
                        this.fetch_list(cx);
                    }
                }));
                this._subscriptions.push(cx.subscribe_in(&subcategory_select, window, |this, _, ev: &SelectEvent<SearchableVec<String>>, _, cx| {
                    let SelectEvent::Confirm(label) = ev;
                    {
                        this.filters.subcategory = label.as_ref().and_then(|l| this.subcategories.iter().find(|c| &c.name == l)).map(|c| c.id);
                        this.page = 1;
                        this.fetch_list(cx);
                    }
                }));
                this.categories = categories;
                this.subcategories = subcategories;
                this.category_select = Some(category_select);
                this.subcategory_select = Some(subcategory_select);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn open_scan(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        let panel = cx.new(|cx| ScanPanel::new(client, false, window, cx));
        let sub = cx.subscribe(&panel, |this, _, ev: &ScanEvent, cx| {
            this.scan = None;
            match *ev {
                ScanEvent::Open(id) => this.open_detail(id, cx),
                ScanEvent::Outgoing(id) => cx.emit(ItemAction::Outgoing(id)),
                ScanEvent::Loan(id) => cx.emit(ItemAction::Loan(id)),
                ScanEvent::Found(_) | ScanEvent::Close => {}
            }
            cx.notify();
        });
        self.scan = Some((panel, sub));
        cx.notify();
    }

    /// Back to the list, with the numbers fetched again.
    pub fn show_list(&mut self, cx: &mut Context<Self>) {
        self.scan = None;
        self.view = View::List;
        self.fetch_list(cx);
    }

    fn query(&self, cx: &App) -> Vec<(String, String)> {
        let mut q = vec![("page".to_string(), self.page.to_string()), ("pageSize".to_string(), PAGE_SIZE.to_string()), ("sort".to_string(), "name:asc".to_string())];
        let search = self.search.read(cx).value().trim().to_string();
        if !search.is_empty() {
            q.push(("search".into(), search));
        }
        if let Some(c) = self.filters.category {
            q.push(("categoryId".into(), c.to_string()));
        }
        if let Some(c) = self.filters.subcategory {
            q.push(("subcategoryId".into(), c.to_string()));
        }
        if let Some(s) = self.filters.stock {
            q.push(("stockStatus".into(), s.into()));
        }
        if self.admin && !self.filters.status.is_empty() {
            q.push(("status".into(), self.filters.status.into()));
        }
        q
    }

    fn dirty(&self, cx: &App) -> bool {
        !self.search.read(cx).value().trim().is_empty() || self.filters.category.is_some() || self.filters.subcategory.is_some() || self.filters.stock.is_some() || (self.admin && self.filters.status != "Active")
    }

    fn fetch_list(&mut self, cx: &mut Context<Self>) {
        self.list_generation += 1;
        let (generation, client, query) = (self.list_generation, self.client.clone(), self.query(cx));
        if !matches!(self.list, Load::Ready(_)) {
            self.list = Load::Loading;
        }
        cx.notify();
        self.fetch_counts(generation, cx);
        cx.spawn(async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let q: Vec<(&str, &str)> = query.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
                    client.items(&q).map(|s| {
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

    /// The pill numbers: the same filters, one row asked, only the total read (as the web page does).
    /// A failed count only leaves a pill without its number.
    fn fetch_counts(&mut self, generation: u32, cx: &mut Context<Self>) {
        let client = self.client.clone();
        let base: Vec<(String, String)> = self.query(cx).into_iter().filter(|(k, _)| !["page", "pageSize", "sort", "stockStatus"].contains(&k.as_str())).collect();
        cx.spawn(async move |this, cx| {
            let counts = cx
                .background_executor()
                .spawn(async move {
                    [None, Some("Safe"), Some("Low"), Some("Out")].map(|status| {
                        let mut q: Vec<(&str, &str)> = base.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
                        q.extend([("page", "1"), ("pageSize", "1")]);
                        q.extend(status.map(|s| ("stockStatus", s)));
                        client.items(&q).ok().and_then(|s| s.meta).map(|m| m.total)
                    })
                })
                .await;
            this.update(cx, |this, cx| {
                if this.list_generation == generation {
                    this.counts = counts;
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    fn pick_status(&mut self, status: Option<&'static str>, cx: &mut Context<Self>) {
        self.filters.stock = status;
        self.page = 1;
        self.fetch_list(cx);
    }

    pub fn clear_filters(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.filters = Filters { status: "Active", ..Filters::default() };
        self.page = 1;
        self.search.update(cx, |s, cx| s.set_value("", window, cx));
        for select in [self.status_select.as_ref(), self.category_select.as_ref(), self.subcategory_select.as_ref()].into_iter().flatten() {
            select.update(cx, |s, cx| s.set_selected_index(Some(IndexPath::default()), window, cx));
        }
        self.fetch_list(cx);
    }


    /// What the form and the import screen call when they finish: `Some(id)` opens that item, `None` goes back to the list.
    fn finished(&self, cx: &mut Context<Self>) -> Done {
        let this = cx.entity().downgrade();
        Rc::new(move |id, _window, cx| {
            this.update(cx, |page, cx| {
                page.form = None;
                page.import = None;
                match id {
                    Some(id) => page.open_detail(id, cx),
                    None => page.show_list(cx),
                }
            })
            .ok();
        })
    }

    /// The add form (`edit` None) or the edit form for the item shown on the detail page.
    fn open_form(&mut self, edit: bool, window: &mut Window, cx: &mut Context<Self>) {
        let (item, photo) = match (&self.detail, edit) {
            (Load::Ready(item), true) => (Some(item.clone()), self.photo.clone()),
            _ => (None, None),
        };
        let (client, done) = (self.client.clone(), self.finished(cx));
        self.form = Some(cx.new(|cx| ItemForm::new(client, item, photo, done, window, cx)));
        self.view = View::Form;
        cx.notify();
    }

    fn open_import(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (client, done) = (self.client.clone(), self.finished(cx));
        self.import = Some(cx.new(|cx| ItemImport::new(client, done, window, cx)));
        self.view = View::Import;
        cx.notify();
    }

    /// Excel export of the list as filtered now, saved to the Downloads folder (never over an existing file).
    fn export(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.exporting {
            return;
        }
        self.exporting = true;
        cx.notify();
        let (client, query) = (self.client.clone(), self.query(cx));
        let lang = state(cx).lang;
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { save_items_export(&client, &query, lang) }).await;
            this.update_in(cx, |this, window, cx| {
                this.exporting = false;
                export_toast(window, cx, result);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// The QR code as a PNG file in `dir` (never over an existing file), at `scale` pixels per module. The file is named after the item,
    /// not the code, so Staff, who may not read the code, do not learn it from the name.
    fn write_qr(&self, dir: std::path::PathBuf, scale: u32) -> Result<std::path::PathBuf, String> {
        let Load::Ready(item) = &self.detail else { return Err("no item".into()) };
        let value = item.qr_value().ok_or_else(|| "no QR value".to_string())?;
        let bytes = ezi_core::qr::png(value, scale).ok_or_else(|| "this value cannot be drawn as a QR code".to_string())?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = files::unique_path(&dir, &files::qr_png_name(&item.name));
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(path)
    }

    /// The QR code as a PNG file in the Downloads folder.
    fn download_qr(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let lang = state(cx).lang;
        match files::downloads_dir().ok_or_else(|| "no Downloads folder".to_string()).and_then(|dir| self.write_qr(dir, 8)) {
            Ok(path) => toast(window, cx, ToastKind::Success, i18n::export_saved(lang, &path.to_string_lossy())),
            Err(text) => toast(window, cx, ToastKind::Error, text),
        }
    }

    /// Prints the QR code: a PNG in the temporary folder is sent to the Windows print dialog. On failure the error shows in a toast.
    fn print_qr(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        match self.write_qr(std::env::temp_dir(), 12).and_then(|path| files::print_image(&path)) {
            Ok(()) => {}
            Err(text) => toast(window, cx, ToastKind::Error, text),
        }
    }

    fn confirm_status(&mut self, id: i64, name: String, active: bool, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let this = cx.entity();
        let (title, body, label) = if active { (i18n::activate_title(lang, &name), s.items_activate_body, s.items_activate) } else { (i18n::deactivate_title(lang, &name), s.items_deactivate_body, s.items_deactivate) };
        confirm(window, cx, title, body, label, false, move |window, cx| {
            this.update(cx, |page, cx| page.set_active(id, active, window, cx));
        });
    }

    fn set_active(&mut self, id: i64, active: bool, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.set_item_active(id, active) }).await;
            this.update_in(cx, |this, window, cx| match result {
                Ok(()) => {
                    let s = t(cx);
                    toast(window, cx, ToastKind::Success, if active { s.items_activated } else { s.items_deactivated });
                    this.open_detail(id, cx);
                }
                Err(e) => {
                    let message = error_message(state(cx).lang, &e);
                    toast(window, cx, ToastKind::Error, message)
                }
            })
            .ok();
        })
        .detach();
    }

    fn confirm_delete(&mut self, id: i64, name: String, window: &mut Window, cx: &mut Context<Self>) {
        let (s, lang) = (t(cx), state(cx).lang);
        let this = cx.entity();
        confirm(window, cx, i18n::delete_title(lang, &name), s.items_delete_body, s.items_delete, true, move |window, cx| {
            this.update(cx, |page, cx| page.delete(id, window, cx));
        });
    }

    fn delete(&mut self, id: i64, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.delete_item(id) }).await;
            this.update_in(cx, |this, window, cx| match result {
                Ok(()) => {
                    let text = t(cx).items_deleted;
                    toast(window, cx, ToastKind::Success, text);
                    this.show_list(cx);
                }
                // For example "has history": the server's own message says to deactivate instead.
                Err(e) => {
                    let message = error_message(state(cx).lang, &e);
                    toast(window, cx, ToastKind::Error, message)
                }
            })
            .ok();
        })
        .detach();
    }

    /// The empty "add item" form (the dashboard's button).
    pub fn new_item(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.open_form(false, window, cx);
    }

    pub fn open_detail(&mut self, id: i64, cx: &mut Context<Self>) {
        self.view = View::Detail(id);
        self.detail = Load::Loading;
        self.photo = None;
        self.assets = None;
        self.detail_generation += 1;
        let (generation, client) = (self.detail_generation, self.client.clone());
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let item = client.item(id)?;
                    // The photo is optional: a failed download leaves the empty state, the item itself is shown.
                    let photo = item.photo_version.as_ref().and_then(|_| client.item_photo(id).ok());
                    Ok::<_, ezi_core::api::ApiError>((item, photo))
                })
                .await;
            this.update(cx, |this, cx| {
                if this.detail_generation == generation {
                    match result {
                        Ok((item, photo)) => {
                            this.photo = photo.map(Arc::new);
                            if this.admin {
                                let card = cx.new(|cx| AssetCard::new(this.client.clone(), &item, cx));
                                let events = cx.subscribe(&card, move |this, _, ev: &AssetEvent, cx| match *ev {
                                    AssetEvent::Changed => this.open_detail(id, cx),
                                    AssetEvent::ShowLoan(loan) => cx.emit(ItemAction::ShowLoan(loan)),
                                });
                                this.assets = Some((card, events));
                            }
                            this.detail = Load::Ready(item);
                        }
                        Err(e) => this.detail = Load::Failed(e),
                    }
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }
}

impl ItemsPage {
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
            Load::Ready((items, meta)) => {
                let columns = if admin {
                    vec![Column::new(s.items_col_name), Column::new(s.items_col_category).width(theme::COL_CATEGORY), Column::new(s.dashboard_col_stock_minimum).width(theme::COL_STOCK_BAR), Column::new(s.items_col_minimum).right().width(theme::COL_MINIMUM), Column::new(s.common_status).width(theme::COL_STATUS)]
                } else {
                    vec![Column::new(s.items_col_name), Column::new(s.items_col_category).width(theme::COL_CATEGORY), Column::new(s.items_col_subcategory).width(theme::COL_CATEGORY), Column::new(s.items_col_unit).width(theme::COL_MINIMUM), Column::new(s.items_col_availability).width(theme::COL_STATUS)]
                };
                let rows: Vec<Vec<Cell>> = items
                    .iter()
                    .map(|i| {
                        let name = if i.status == "Inactive" { format!("{}  ·  {}", i.name, s.items_inactive_tag) } else { i.name.clone() };
                        let name = Cell::Element(item_name(cx, name, i.code.clone().filter(|_| admin)).into_any_element());
                        let badge = Badge::new(stock_tone(i.stock_status), i18n::stock_label(lang, admin, i.stock_status)).into();
                        if admin {
                            let level = stock_level(cx, i.current_stock.unwrap_or(0), i.unit.clone(), i.minimum_stock.unwrap_or(0), i.stock_status);
                            vec![name, i.category_name.clone().into(), Cell::Element(level.into_any_element()), format_number(i.minimum_stock.unwrap_or(0)).into(), badge]
                        } else {
                            vec![name, i.category_name.clone().into(), i.subcategory_name.clone().into(), i.unit.clone().into(), badge]
                        }
                    })
                    .collect();
                let ids: Vec<i64> = items.iter().map(|i| i.id).collect();
                let empty: AnyElement = if self.dirty(cx) {
                    let this = this.clone();
                    StatePanel::action(s.items_empty_filtered, s.items_empty_filtered_body, s.common_clear, move |w, cx| this.update(cx, |p, cx| p.clear_filters(w, cx))).into_any_element()
                } else {
                    StatePanel::message(cx, s.items_empty_title, "").into_any_element()
                };
                let this_page = this.clone();
                let this_row = this.clone();
                let export = admin.then(|| {
                    action_button("items-export", if self.exporting { s.common_exporting } else { s.common_export_excel }, Some(IconName::Download), false).disabled(self.exporting).on_click(cx.listener(|this, _, window, cx| this.export(window, cx)))
                });
                let head = div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .px(px(theme::CARD_PADDING))
                    .py(px(theme::SPACE_3))
                    .child(div().text_size(px(theme::TEXT_LABEL)).text_color(color(cx, Token::MutedForeground)).child(i18n::items_count(lang, i64::from(meta.total))))
                    .children(export);
                DataTable::new("items", columns)
                    .head(head)
                    .rows(rows)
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

        let select = |sel: &Option<Choice>| sel.as_ref().map(|s| div().w(px(theme::FILTER_SELECT_WIDTH)).child(Select::new(s).large()));
        let mut actions: Vec<AnyElement> = vec![action_button("items-scan", s.scan_button, Some(IconName::ScanLine), false).on_click(cx.listener(|this, _, window, cx| this.open_scan(window, cx))).into_any_element()];
        actions.extend(if admin {
            vec![
                action_button("items-import", s.item_import_button, Some(IconName::Upload), false).on_click(cx.listener(|this, _, window, cx| this.open_import(window, cx))).into_any_element(),
                action_button("items-add", s.items_add.trim_start_matches("+ "), Some(IconName::Plus), true).on_click(cx.listener(|this, _, window, cx| this.open_form(false, window, cx))).into_any_element(),
            ]
        } else {
            Vec::new()
        });
        use ezi_core::models::StockStatus as St;
        let pills = [(None, s.items_all_pill, Token::Ghost), (Some(("Safe", St::Safe)), "", Token::FillSafe), (Some(("Low", St::Low)), "", Token::FillLow), (Some(("Out", St::Out)), "", Token::FillOut)];
        let pills = pills.into_iter().enumerate().map(|(n, (status, all, dot))| {
            let value = status.map(|(v, _)| v);
            let label = status.map_or(all, |(_, st)| i18n::stock_label(lang, admin, st));
            let label = self.counts[n].map_or(label.to_string(), |c| format!("{label}  {}", format_number(i64::from(c))));
            let this = this.clone();
            Chip::new(format!("items-pill-{n}"), label, self.filters.stock == value, move |_, cx| this.update(cx, |p, cx| p.pick_status(value, cx))).dot(dot)
        });
        div()
            .flex()
            .flex_col()
            .gap(px(theme::PANEL_GAP))
            .child(page_header(cx, s.items_title, if admin { s.items_desc_admin } else { s.items_desc_staff }, actions))
            .children(self.scan.as_ref().map(|(panel, _)| panel.clone()))
            .child(div().flex().flex_wrap().gap(px(theme::LOGO_GAP)).children(pills))
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(theme::SPACE_3))
                    .child(div().flex_1().min_w(px(theme::FILTER_SEARCH_WIDTH)).child(Input::new(&self.search).large().prefix(icon(cx, IconName::Search, theme::ICON, Token::MutedForeground))))
                    .children(select(&self.category_select))
                    .children(select(&self.subcategory_select))
                    .children(select(&self.status_select)),
            )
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
                let id = match self.view {
                    View::Detail(id) => id,
                    _ => 0,
                };
                let this = this.clone();
                StatePanel::error(cx, message, move |_, cx| this.update(cx, |p, cx| p.open_detail(id, cx))).into_any_element()
            }
            Load::Ready(item) => {
                let header_desc = if admin { format!("{}  ·  {}", item.code.clone().unwrap_or_default(), item.category_name) } else { item.category_name.clone() };
                let dash = |v: Option<String>| v.filter(|v| !v.is_empty()).unwrap_or_else(|| "-".into());
                let day = |v: &Option<String>| dash(v.as_deref().map(|d| format_date(&d[..10.min(d.len())])));
                let mut pairs: Vec<(&str, String)> = vec![(s.fields_category, item.category_name.clone()), (s.fields_subcategory, item.subcategory_name.clone()), (s.fields_unit, item.unit.clone())];
                if admin {
                    pairs.extend([
                        (s.fields_preferred_supplier, dash(item.supplier_name.clone())),
                        (s.items_last_price, format!("Rp {}", format_number(item.last_purchase_price.unwrap_or(0)))),
                        (s.fields_location, dash(item.location.clone())),
                        (s.items_created_at, day(&item.created_at)),
                        (s.items_updated_at, day(&item.updated_at)),
                    ]);
                }
                let mut details = section_card(cx).child(section_title(cx, s.items_details_card)).child(
                    div().flex().flex_wrap().gap_y(px(theme::PANEL_GAP)).children(pairs.into_iter().map(|(label, value)| detail(cx, label, value).w(relative(0.5)).pr(px(theme::SPACE_4)))),
                );
                if admin {
                    details = details.children(item.notes.clone().filter(|n| !n.is_empty()).map(|n| detail(cx, s.common_notes, n)));
                }
                // The QR code sits under the photo, with text buttons below it (nothing is drawn over the symbol).
                let qr = item.qr_value().map(|v| {
                    let download = action_button("item-qr-download", s.items_qr_download, Some(IconName::Download), false).w_full().on_click(cx.listener(|this, _, window, cx| this.download_qr(window, cx)));
                    let print = action_button("item-qr-print", s.items_print_label, None, false).w_full().on_click(cx.listener(|this, _, window, cx| this.print_qr(window, cx)));
                    div().flex().flex_col().gap(px(theme::SPACE_2)).w_full().child(QrView::new(v, admin)).child(download).child(print)
                });
                let side = section_card(cx)
                    .w(px(theme::SIDE_CARD_WIDTH))
                    .flex_none()
                    .child(div().flex().justify_center().child(PhotoView::new(self.photo.clone(), s.items_photo_none)))
                    .children(qr);

                use ezi_core::models::StockStatus as St;
                let stock = if admin {
                    let minimum = item.minimum_stock.unwrap_or(0);
                    item_stock_panel(
                        cx,
                        s.items_current_stock,
                        item.current_stock.unwrap_or(0),
                        &item.unit,
                        minimum,
                        item.stock_status,
                        format!("{} {}", s.items_col_minimum, format_number(minimum)),
                        vec![(s.items_minimum_stock, minimum), (s.items_reserved, item.reserved.unwrap_or(0)), (s.items_available_for_loan, item.available_for_loan)],
                    )
                    .into_any_element()
                } else {
                    // Staff learn only whether it can be borrowed, never a number.
                    let tone = if item.stock_status == St::Out { Token::DangerIcon } else { Token::MutedForeground };
                    section_card(cx)
                        .child(section_title(cx, s.items_stock_card))
                        .child(div().flex().child(Badge::new(stock_tone(item.stock_status), i18n::stock_label(lang, false, item.stock_status))))
                        .child(div().text_size(px(theme::TEXT_BODY)).text_color(color(cx, tone)).child(s.items_staff_stock_note))
                        .into_any_element()
                };

                let movements = admin.then(|| {
                    let rows = item.movements.iter().map(|m| {
                        let (picture, tile_bg, tone) = movement_look(&m.kind);
                        let sign = if m.quantity_change > 0 { "+" } else { "" };
                        div()
                            .flex()
                            .items_center()
                            .gap(px(theme::RADIUS_INPUT))
                            .py(px(theme::SPACE_3))
                            .border_t_1()
                            .border_color(color(cx, Token::Border))
                            .child(tile(cx, picture, theme::TILE, tile_bg, tone))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .child(div().font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(i18n::tx_type_label(lang, &m.kind)))
                                    .child(div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(format!("{}  ·  {}", format_date(&m.date), m.user_name))),
                            )
                            .child(div().w(px(theme::COL_NUMBER)).font_family(theme::FONT_MONO).text_size(px(theme::TEXT_META)).child(m.number.clone()))
                            .child(div().w(px(theme::COL_MINIMUM)).flex().justify_end().text_size(px(theme::TEXT_SECTION)).font_weight(FontWeight::EXTRA_BOLD).text_color(color(cx, tone)).child(format!("{sign}{}", format_number(m.quantity_change))))
                            .child(div().w(px(theme::COL_DATE)).flex().justify_end().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(format!("{}: {}", s.items_col_balance, format_number(m.balance_after))))
                    });
                    section_card(cx)
                        .gap(px(theme::SPACE_2))
                        .child(section_title(cx, s.items_movements))
                        .map(|d| if item.movements.is_empty() { d.child(div().text_size(px(theme::TEXT_BODY)).text_color(color(cx, Token::MutedForeground)).child(s.items_movements_empty)) } else { d.children(rows) })
                });

                let mut badges = vec![Badge::new(stock_tone(item.stock_status), i18n::stock_label(lang, admin, item.stock_status)).into_any_element()];
                if item.status == "Inactive" {
                    badges.push(Badge::new(crate::widgets::Tone::Neutral, s.items_inactive_tag).into_any_element());
                }
                let actions: Vec<AnyElement> = if admin {
                    let (id, name, active) = (item.id, item.name.clone(), item.status == "Active");
                    let (name_a, name_d) = (name.clone(), name);
                    vec![
                        action_button("item-edit", s.items_edit, Some(IconName::Pencil), false).on_click(cx.listener(|this, _, window, cx| this.open_form(true, window, cx))).into_any_element(),
                        action_button("item-status", if active { s.items_deactivate } else { s.items_activate }, Some(IconName::Power), false).on_click(cx.listener(move |this, _, window, cx| this.confirm_status(id, name_a.clone(), !active, window, cx))).into_any_element(),
                        action_button("item-delete", s.items_delete, Some(IconName::Trash), false).danger().on_click(cx.listener(move |this, _, window, cx| this.confirm_delete(id, name_d.clone(), window, cx))).into_any_element(),
                    ]
                } else {
                    Vec::new()
                };
                let current = if admin { item.code.clone().unwrap_or_default() } else { item.name.clone() };
                let back = this.clone();
                div()
                    .flex()
                    .flex_col()
                    .gap(px(theme::PANEL_GAP))
                    .child(breadcrumb(cx, "items-back", s.items_title, current, move |_, cx| back.update(cx, |p, cx| p.show_list(cx))))
                    .child(detail_header(cx, item.name.clone(), badges, header_desc, actions))
                    .child(div().flex().items_start().gap(px(theme::PANEL_GAP)).child(div().flex().flex_col().flex_1().min_w_0().gap(px(theme::PANEL_GAP)).child(stock).child(details)).child(side))
                    .children(self.assets.as_ref().map(|(card, _)| card.clone()))
                    .children(movements)
                    .into_any_element()
            }
        };
        // While loading or after an error there is no record to head the page: only the way back.
        if matches!(self.detail, Load::Ready(_)) {
            return content;
        }
        let back = this.clone();
        div().flex().flex_col().gap(px(theme::PANEL_GAP)).child(breadcrumb(cx, "items-back", s.items_title, "", move |_, cx| back.update(cx, |p, cx| p.show_list(cx)))).child(content).into_any_element()
    }
}

/// The picture and colours of a stock movement, by transaction type (the web `movementLooks`).
fn movement_look(kind: &str) -> (IconName, Token, Token) {
    match kind {
        "IN" | "LOAN_RETURN" => (IconName::ArrowDownToLine, Token::SuccessSoft, Token::SuccessIcon),
        "OUT" | "LOAN_ISSUE" => (IconName::ArrowUpFromLine, Token::WarningSoft, Token::WarningIcon),
        "REVERSAL" => (IconName::Undo2, Token::DangerSoft, Token::DangerIcon),
        _ => (IconName::SlidersHorizontal, Token::InfoSoft, Token::InfoIcon),
    }
}

/// A scan asked for a page this one does not own; the signed-in shell opens it.
pub enum ItemAction {
    Outgoing(i64),
    Loan(i64),
    /// Open this loan (the holder of a unit).
    ShowLoan(i64),
}

impl EventEmitter<ItemAction> for ItemsPage {}

impl Render for ItemsPage {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let tag = match self.view {
            View::List => 0,
            View::Detail(id) => (1 << 32) | id as u64,
            View::Form => 2,
            View::Import => 3,
        };
        let element = match self.view {
            View::List => self.render_list(cx),
            View::Detail(_) => self.render_detail(cx),
            View::Form => self.form.clone().map(|f| f.into_any_element()).unwrap_or_else(|| div().into_any_element()),
            View::Import => self.import.clone().map(|i| i.into_any_element()).unwrap_or_else(|| div().into_any_element()),
        };
        crate::motion::routed(cx, "items", self.route.epoch(tag), element)
    }
}

/// Writes the items Excel export for `query` (the whole filtered list, not one page) to the Downloads folder, never over a file.
/// Blocking: call it off the UI thread. The error is the message to show.
pub fn save_items_export(client: &Client, query: &[(String, String)], lang: Lang) -> Result<std::path::PathBuf, String> {
    let q: Vec<(&str, &str)> = query.iter().filter(|(k, _)| k != "page" && k != "pageSize").map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let file = client.export_items(&q).map_err(|e| error_message(lang, &e))?;
    let dir = files::downloads_dir().ok_or_else(|| "no Downloads folder".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = files::unique_path(&dir, &file.file_name);
    std::fs::write(&path, &file.bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Says where the export was saved, or why it was not.
pub fn export_toast(window: &mut Window, cx: &mut App, result: Result<std::path::PathBuf, String>) {
    let lang = state(cx).lang;
    match result {
        Ok(path) => toast(window, cx, ToastKind::Success, i18n::export_saved(lang, &path.to_string_lossy())),
        Err(text) => toast(window, cx, ToastKind::Error, text),
    }
}
