//! The window around every signed-in screen: sidebar by role (248 px), user menu (theme, language, sign out), content area.

use std::rc::Rc;
use std::sync::Arc;

use ezi_core::api::{Client, Lang};
use ezi_core::format::initials;
use ezi_core::models::Badges;
use ezi_core::i18n::Strings;
use ezi_core::nav::{self, Group, Page};
use ezi_core::theme::{self, Token};
use gpui_kit::assets::IconName;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::assets;
use crate::state::{color, state, t, AppState, ThemePref};
use crate::theme::set_pref;
use crate::widgets::{icon, Logo, Keyboard};

/// Builds the content of a page. Screens register here as they are added.
pub type PageBuilder = Rc<dyn Fn(Page, &mut Window, &mut App) -> AnyElement>;

pub struct AppShell {
    page: Page,
    content: PageBuilder,
    /// For the sidebar numbers; without it the numbers are simply not shown.
    client: Option<Arc<Client>>,
    badges: Badges,
    /// `Client::writes` at the last badge read.
    seen_writes: u64,
    route: crate::motion::RouteTracker,
    menu_open: bool,
    on_sign_out: Option<Rc<dyn Fn(&mut Window, &mut App)>>,
    on_page: Option<Rc<dyn Fn(Page, &mut Window, &mut App)>>,
}

pub fn page_label(s: &Strings, page: Page) -> &'static str {
    match page {
        Page::Dashboard => s.nav_dashboard,
        Page::Items => s.nav_items,
        Page::Categories => s.nav_categories,
        Page::Suppliers => s.nav_suppliers,
        Page::Stock => s.nav_stock,
        Page::StockCount => s.nav_stock_count,
        Page::Loans => s.nav_loans,
        Page::Purchases => s.nav_purchases,
        Page::Expenses => s.nav_expenses,
        Page::Reports => s.nav_reports,
        Page::Trends => s.nav_trends,
        Page::Backup => s.nav_backup,
        Page::Users => s.nav_users,
        Page::ActivityLog => s.nav_activity,
        Page::Profile => s.nav_profile,
    }
}

fn group_label(s: &Strings, g: Group) -> &'static str {
    match g {
        Group::Inventory => s.nav_group_inventory,
        Group::Operations => s.nav_group_operations,
        Group::Admin => s.nav_group_admin,
    }
}

impl AppShell {
    pub fn new(content: PageBuilder) -> Self {
        AppShell { page: Page::Dashboard, content, client: None, badges: Badges::default(), seen_writes: 0, route: Default::default(), menu_open: false, on_sign_out: None, on_page: None }
    }

    /// The client the sidebar numbers are read with (Admin only: Staff get no numbers).
    pub fn client(mut self, client: Arc<Client>) -> Self {
        self.client = Some(client);
        self
    }

    /// Shows a page, as a click on its sidebar item does.
    pub fn go(&mut self, page: Page, window: &mut Window, cx: &mut Context<Self>) {
        self.page = page;
        self.menu_open = false;
        if let Some(on_page) = self.on_page.clone() {
            on_page(page, window, cx);
        }
        self.refresh_badges(cx);
        cx.notify();
    }

    /// Reads the sidebar numbers again: low plus out items, overdue plus due soon loans, requests waiting for approval.
    /// Staff get a loans number only (their own); the server leaves the others at zero.
    pub fn refresh_badges(&mut self, cx: &mut Context<Self>) {
        let Some(client) = self.client.clone() else { return };
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.dashboard() }).await;
            this.update(cx, |this, cx| {
                // A failed read keeps the numbers that are there: the sidebar is not a place for an error.
                if let Ok(Some(badges)) = result.map(|d| d.badges) {
                    this.badges = badges;
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    fn badge_count(&self, page: Page) -> i64 {
        match page {
            Page::Items => self.badges.items,
            Page::Loans => self.badges.loans,
            Page::Purchases => self.badges.purchases,
            _ => 0,
        }
    }

    /// Called each time a sidebar item is chosen, with the page (a screen can fetch fresh data).
    pub fn on_page(mut self, f: impl Fn(Page, &mut Window, &mut App) + 'static) -> Self {
        self.on_page = Some(Rc::new(f));
        self
    }

    /// What the Sign out button does (the auth gate signs out on the server and shows the login screen).
    pub fn on_sign_out(mut self, f: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        self.on_sign_out = Some(Rc::new(f));
        self
    }

    fn nav_item(&self, page: Page, cx: &mut Context<Self>) -> impl IntoElement {
        let active = self.page == page;
        let s = t(cx);
        let fg = if active { Token::Heading } else { Token::SidebarForeground };
        let hover = color(cx, Token::Accent);
        let picture = color(cx, if active { Token::SidebarActiveIcon } else { Token::MutedForeground });
        let count = self.badge_count(page);
        let badge_bg = if page == Page::Purchases { Token::InfoSoft } else { Token::DangerSoft };
        div()
            .id(SharedString::from(format!("nav-{:?}", page)))
            .flex()
            .flex_none()
            .items_center()
            .gap(px(theme::LOGO_GAP))
            .h(px(theme::NAV_ITEM_HEIGHT))
            .px(px(theme::LOGO_GAP))
            .rounded(px(theme::RADIUS))
            .cursor_pointer()
            .keyboard(cx)
            .text_color(color(cx, fg))
            .text_size(px(theme::TEXT_BODY))
            .font_weight(if active { FontWeight::BOLD } else { FontWeight::NORMAL })
            .map(|d| if active { d.bg(color(cx, Token::SidebarActive)) } else { d.hover(move |s| s.bg(hover)) })
            .on_click(cx.listener(move |this, _, window, cx| this.go(page, window, cx)))
            .child(svg().path(assets::page_icon(page.icon())).size(px(theme::NAV_ICON)).flex_none().text_color(picture))
            .child(div().flex_1().min_w_0().truncate().child(page_label(s, page)))
            .when(count > 0, |d| {
                d.child(
                    div()
                        .flex()
                        .justify_center()
                        .items_center()
                        .h(px(theme::COUNT_HEIGHT))
                        .min_w(px(theme::BADGE_MIN_WIDTH))
                        .px(px(theme::SPACE_2))
                        .rounded_full()
                        .bg(color(cx, badge_bg))
                        .text_size(px(theme::TEXT_META))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(color(cx, Token::Heading))
                        .child(count.to_string()),
                )
            })
    }

    /// One row of the user menu: a dot marks the chosen theme or language.
    fn menu_item(&self, id: &'static str, label: &'static str, picture: Option<IconName>, chosen: bool, cx: &App, on: impl Fn(&mut Window, &mut App) + 'static) -> impl IntoElement {
        let hover = color(cx, Token::Muted);
        div()
            .id(id)
            .flex()
            .flex_none()
            .items_center()
            .gap(px(theme::LOGO_GAP))
            .h(px(theme::USER_MENU_ITEM))
            .px(px(theme::LOGO_GAP))
            .rounded(px(theme::RADIUS))
            .cursor_pointer()
            .keyboard(cx)
            .text_size(px(theme::TEXT_LABEL))
            .text_color(color(cx, Token::Heading))
            .map(|d| if chosen { d.bg(color(cx, Token::Secondary)) } else { d.hover(move |s| s.bg(hover)) })
            .child(div().flex().justify_center().w(px(theme::ICON_SMALL)).child(div().when(chosen, |d| d.size(px(theme::SPACE_2)).rounded_full().bg(color(cx, Token::Primary)))))
            .children(picture.map(|p| icon(cx, p, theme::ICON_SMALL, Token::MutedForeground)))
            .child(label)
            .on_click(move |_, w, cx| on(w, cx))
    }

    fn user_menu(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let (lang, pref) = (state(cx).lang, state(cx).pref);
        let line = color(cx, Token::Border);
        let group = |label: &'static str| div().px(px(theme::LOGO_GAP)).pt(px(theme::SPACE_2)).text_size(px(theme::TEXT_META)).font_weight(FontWeight::SEMIBOLD).text_color(color(cx, Token::MutedForeground)).child(label);
        let rule = || div().flex_none().w_full().my(px(theme::SPACE_1)).h(px(theme::HAIRLINE)).bg(line);
        let out = self.on_sign_out.clone();
        div()
            .id("user-menu")
            .flex()
            .flex_col()
            .gap(px(theme::SPACE_HALF))
            .p(px(theme::SPACE_2))
            .max_h_full()
            .overflow_y_scroll()
            .rounded(px(theme::RADIUS_BLOCK))
            .border_1()
            .border_color(line)
            .bg(color(cx, Token::Popover))
            .occlude()
            .child(group(s.user_theme))
            .child(self.menu_item("theme-light", s.user_theme_light, Some(IconName::Sun), pref == ThemePref::Light, cx, |w, cx| set_pref(ThemePref::Light, w, cx)))
            .child(self.menu_item("theme-dark", s.user_theme_dark, Some(IconName::Moon), pref == ThemePref::Dark, cx, |w, cx| set_pref(ThemePref::Dark, w, cx)))
            .child(self.menu_item("theme-system", s.user_theme_system, Some(IconName::Monitor), pref == ThemePref::System, cx, |w, cx| set_pref(ThemePref::System, w, cx)))
            .child(rule())
            .child(group(s.user_language))
            .child(self.menu_item("lang-en", s.ui_language_en, None, lang == Lang::En, cx, |_, cx| set_lang(Lang::En, cx)))
            .child(self.menu_item("lang-id", s.ui_language_id, None, lang == Lang::Id, cx, |_, cx| set_lang(Lang::Id, cx)))
            .child(rule())
            .child(self.menu_item("sign-out", s.user_sign_out, Some(IconName::LogOut), false, cx, move |w, cx| {
                if let Some(out) = &out {
                    out(w, cx);
                }
            }))
    }
}

pub fn set_lang(lang: Lang, cx: &mut App) {
    cx.update_global::<AppState, _>(|s, _| s.lang = lang);
    cx.refresh_windows();
}

impl Render for AppShell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // Like the web: a saved change reads the sidebar numbers again, not only a change of page.
        let writes = self.client.as_ref().map_or(0, |c| c.writes());
        if writes != self.seen_writes {
            self.seen_writes = writes;
            self.refresh_badges(cx);
        }
        let s = t(cx);
        let role = state(cx).role;
        let name = state(cx).user_name.clone();

        let mut groups: Vec<AnyElement> = Vec::new();
        for (group, pages) in nav::sidebar(role) {
            let mut items: Vec<AnyElement> = Vec::new();
            for p in pages {
                items.push(self.nav_item(p, cx).into_any_element());
            }
            let heading = group.filter(|_| nav::show_group_labels(role)).map(|g| {
                div()
                    .flex()
                    .items_center()
                    .h(px(theme::NAV_GROUP_HEIGHT))
                    .mt(px(theme::LOGO_GAP))
                    .px(px(theme::SPACE_3))
                    .text_size(px(theme::TEXT_META))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(color(cx, Token::MutedForeground))
                    .child(group_label(s, g))
            });
            groups.push(div().flex().flex_col().flex_none().gap(px(theme::SPACE_HALF)).children(heading).children(items).into_any_element());
        }

        let user_row = div()
            .id("user-row")
            .flex()
            .flex_none()
            .items_center()
            .gap(px(theme::LOGO_GAP))
            .p(px(theme::SPACE_3))
            .rounded(px(theme::RADIUS_BLOCK))
            .bg(color(cx, Token::Card))
            .cursor_pointer()
            .keyboard(cx)
            // An avatar with the initials, the name over the role, and the up-down chevrons: the web user menu button.
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_center()
                    .size(px(theme::AVATAR_SIZE))
                    .flex_none()
                    .rounded_full()
                    .bg(color(cx, Token::SidebarActive))
                    .text_size(px(theme::TEXT_LABEL))
                    .font_weight(FontWeight::BOLD)
                    .text_color(color(cx, Token::SidebarActiveIcon))
                    .child(initials(&name)),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .child(div().truncate().text_size(px(theme::TEXT_BODY)).font_weight(FontWeight::BOLD).text_color(color(cx, Token::Heading)).child(name.clone()))
                    .child(div().text_size(px(theme::TEXT_META)).text_color(color(cx, Token::MutedForeground)).child(format!("{:?}", role))),
            )
            .child(svg().path(assets::chevrons()).size(px(theme::ICON_SMALL)).flex_none().text_color(color(cx, Token::MutedForeground)))
            .on_click(cx.listener(|this, _, _, cx| {
                this.menu_open = !this.menu_open;
                cx.notify();
            }));

        let sidebar = div()
            // Escape closes the user menu, as on the web.
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| {
                if this.menu_open && event.keystroke.key == "escape" {
                    this.menu_open = false;
                    cx.notify();
                }
            }))
            .relative()
            .flex()
            .flex_col()
            .flex_none()
            .gap(px(theme::SPACE_4))
            .w(px(theme::SIDEBAR_WIDTH))
            .h_full()
            .px(px(theme::RADIUS_INPUT))
            .py(px(theme::SPACE_6))
            .bg(color(cx, Token::Sidebar))
            .text_color(color(cx, Token::SidebarForeground))
            .child(div().flex().flex_none().px(px(theme::SPACE_2)).child(Logo::new(false)))
            .child(div().id("nav").flex().flex_col().flex_1().min_h_0().gap(px(theme::SPACE_HALF)).overflow_y_scroll().children(groups))
            .child(user_row)
            // The menu opens above the user row and covers the navigation, it does not push it.
            .when(self.menu_open, |d| {
                d.child(
                    div()
                        .absolute()
                        .left(px(theme::RADIUS_INPUT))
                        .right(px(theme::RADIUS_INPUT))
                        .top(px(theme::SPACE_6))
                        .bottom(px(theme::SPACE_6 + theme::USER_ROW_HEIGHT + theme::SPACE_2))
                        .flex()
                        .flex_col()
                        .justify_end()
                        .child(self.user_menu(cx)),
                )
            });

        let page = (self.content)(self.page, window, cx);
        // The content area fades and rises when the page changes; the sidebar stays still, and nothing plays at the first draw.
        let page = crate::motion::routed(cx, "route", self.route.epoch(self.page as u64), page);
        div()
            .flex()
            .size_full()
            .bg(color(cx, Token::Background))
            .text_color(color(cx, Token::Foreground))
            .child(sidebar)
            .child(
                div()
                    .id("content")
                    .flex_1()
                    // Without this a wide table pushes the page past the window instead of shrinking its flexible column.
                    .min_w_0()
                    .h_full()
                    .overflow_y_scroll()
                    .track_scroll(&state(cx).content_scroll)
                    .child(div().w_full().min_w_0().max_w(px(theme::CONTENT_MAX + 2.0 * theme::PAGE_X)).mx_auto().px(px(theme::PAGE_X)).pt(px(theme::PAGE_TOP)).pb(px(theme::PAGE_X)).child(page)),
            )
    }
}
