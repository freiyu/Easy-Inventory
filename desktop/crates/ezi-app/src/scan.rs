//! Scan an item's QR label from a photo file or a typed code (a USB scanner types into the same field). The photo is read
//! here and never sent. A form or a stock count asks for the item itself (`pick`); elsewhere the panel shows what can be
//! done with it. Shown where "Scan" was pressed, not as a dialog.

use std::sync::Arc;

use ezi_core::api::{Client, ErrorCode, Role};
use ezi_core::format::format_number;
use ezi_core::i18n::{self, error_message};
use ezi_core::models::LookupItem;
use ezi_core::theme::{self, Token};
use gpui_kit::assets::IconName;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::{Disableable, Sizable};
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::state::{color, state, t};
use crate::widgets::{action_button, detail, form_actions, section_card, section_title, stock_tone, AlertBanner, Badge, FormField};

/// What the person asked for. The owner of the panel acts and decides whether to close it.
pub enum ScanEvent {
    /// A form or count asked for an item.
    Found(LookupItem),
    Open(i64),
    Outgoing(i64),
    Loan(i64),
    Close,
}

pub struct ScanPanel {
    client: Arc<Client>,
    /// Hand the item to the owner instead of showing actions.
    pick: bool,
    code: Entity<InputState>,
    busy: bool,
    /// The message, and whether it is only "not one of our codes".
    problem: Option<(SharedString, bool)>,
    item: Option<LookupItem>,
    _subscription: Subscription,
}

impl EventEmitter<ScanEvent> for ScanPanel {}

enum Problem {
    Unreadable,
    Unopenable,
    Unknown,
    Server(String),
}

impl ScanPanel {
    pub fn new(client: Arc<Client>, pick: bool, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let code = cx.new(|cx| InputState::new(window, cx));
        let sub = cx.subscribe_in(&code, window, |this, _, ev: &InputEvent, window, cx| match ev {
            InputEvent::PressEnter { .. } => this.find(None, window, cx),
            InputEvent::Change => cx.notify(),
            _ => {}
        });
        // A USB scanner types where the cursor is.
        code.update(cx, |input, cx| input.focus(window, cx));
        ScanPanel { client, pick, code, busy: false, problem: None, item: None, _subscription: sub }
    }

    fn choose_photo(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let rx = cx.prompt_for_paths(PathPromptOptions { files: true, directories: false, multiple: false, prompt: None });
        cx.spawn_in(window, async move |this, cx| {
            if let Ok(Ok(Some(paths))) = rx.await {
                if let Some(path) = paths.into_iter().next() {
                    this.update_in(cx, |this, window, cx| this.find(Some(path), window, cx)).ok();
                }
            }
        })
        .detach();
    }

    /// Reads the photo (if one is given), or takes the typed code, and looks the item up.
    fn find(&mut self, photo: Option<std::path::PathBuf>, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.code.read(cx).value().trim().to_string();
        if self.busy || (photo.is_none() && typed.is_empty()) {
            return;
        }
        self.busy = true;
        self.problem = None;
        cx.notify();
        let (client, lang) = (self.client.clone(), state(cx).lang);
        cx.spawn_in(window, async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let code = match photo {
                        None => typed,
                        Some(path) => {
                            let bytes = std::fs::read(path).map_err(|_| Problem::Unopenable)?;
                            ezi_core::qr::read_photo(&bytes).map_err(|()| Problem::Unopenable)?.ok_or(Problem::Unreadable)?
                        }
                    };
                    // A refused value (an address from some other QR, say) is simply not one of our codes.
                    client.lookup_item(&code).map_err(|e| match e.code() {
                        Some(ErrorCode::NotFound | ErrorCode::Validation) => Problem::Unknown,
                        _ => Problem::Server(error_message(lang, &e)),
                    })
                })
                .await;
            this.update_in(cx, |this, window, cx| {
                this.busy = false;
                let s = t(cx);
                match result {
                    Ok(item) if this.pick => cx.emit(ScanEvent::Found(item)),
                    Ok(item) => this.item = Some(item),
                    Err(problem) => {
                        this.problem = Some(match problem {
                            Problem::Unreadable => (s.scan_unreadable.into(), false),
                            Problem::Unopenable => (s.scan_unopenable.into(), false),
                            Problem::Unknown => ((if state(cx).role == Role::Admin { s.scan_unknown_admin } else { s.scan_unknown_staff }).into(), true),
                            Problem::Server(message) => (message.into(), false),
                        });
                        this.code.update(cx, |input, cx| input.focus(window, cx));
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn again(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.item = None;
        self.code.update(cx, |input, cx| {
            input.set_value("", window, cx);
            input.focus(window, cx);
        });
        cx.notify();
    }

    fn result(&self, item: &LookupItem, cx: &mut Context<Self>) -> Div {
        let (s, lang) = (t(cx), state(cx).lang);
        let admin = state(cx).role == Role::Admin;
        let (id, active) = (item.id, item.status == "Active");
        let sub = if admin {
            item.code.clone().unwrap_or_default()
        } else {
            [item.category_name.clone(), item.subcategory_name.clone()].into_iter().flatten().collect::<Vec<_>>().join(", ")
        };
        let note = |text: &'static str| div().text_size(px(theme::TEXT_LABEL)).child(text);
        let go = |button: &'static str, label: &'static str, primary: bool, event: fn(i64) -> ScanEvent, cx: &mut Context<Self>| {
            action_button(button, label, None, primary).on_click(cx.listener(move |_, _, _, cx| cx.emit(event(id))))
        };
        let mut actions = form_actions()
            .child(action_button("scan-close", s.common_close, None, false).on_click(cx.listener(|_, _, _, cx| cx.emit(ScanEvent::Close))))
            .child(action_button("scan-again", s.scan_again, None, false).on_click(cx.listener(|this, _, w, cx| this.again(w, cx))))
            .child(go("scan-open", s.scan_open_item, false, ScanEvent::Open, cx));
        if active && admin && item.current_stock.unwrap_or(0) > 0 {
            actions = actions.child(go("scan-out", s.scan_outgoing, false, ScanEvent::Outgoing, cx));
        }
        if active && item.lendable {
            actions = actions.child(go("scan-loan", if admin { s.scan_loan } else { s.scan_request_loan }, true, ScanEvent::Loan, cx));
        }
        section_card(cx)
            .child(div().flex().flex_wrap().items_center().gap(px(theme::SPACE_3)).child(section_title(cx, item.name.clone())).child(Badge::new(stock_tone(item.stock_status), i18n::stock_label(lang, admin, item.stock_status))))
            .child(div().text_size(px(theme::TEXT_LABEL)).text_color(color(cx, Token::MutedForeground)).child(sub))
            .when(admin, |d| {
                let numbers = [(s.scan_in_stock, item.current_stock), (s.scan_reserved, item.reserved), (s.scan_lendable, item.available_for_loan)];
                d.child(div().flex().gap(px(theme::PANEL_GAP)).children(numbers.map(|(label, n)| detail(cx, label, format_number(n.unwrap_or(0))))))
            })
            .when(!active, |d| d.child(AlertBanner::warning(s.scan_inactive)))
            .when(active && !item.lendable, |d| d.child(note(s.scan_not_available)))
            .child(actions)
    }
}

impl Render for ScanPanel {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if let Some(item) = self.item.clone() {
            return self.result(&item, cx);
        }
        let s = t(cx);
        let empty = self.code.read(cx).value().trim().is_empty();
        section_card(cx)
            .child(section_title(cx, s.scan_title))
            .child(div().text_size(px(theme::TEXT_LABEL)).text_color(color(cx, Token::MutedForeground)).child(s.scan_help))
            .children(self.problem.clone().map(|(message, unknown)| if unknown { AlertBanner::warning(message) } else { AlertBanner::danger(message) }))
            .when(self.busy, |d| d.child(div().text_size(px(theme::TEXT_LABEL)).child(s.scan_reading)))
            .child(div().flex().child(action_button("scan-photo", s.scan_choose, Some(IconName::ImageUp), true).disabled(self.busy).on_click(cx.listener(|this, _, w, cx| this.choose_photo(w, cx)))))
            .child(FormField::new(s.scan_type_label.to_string(), Input::new(&self.code).large()))
            .child(
                form_actions()
                    .child(action_button("scan-cancel", s.common_close, None, false).on_click(cx.listener(|_, _, _, cx| cx.emit(ScanEvent::Close))))
                    .child(action_button("scan-find", s.scan_find, None, false).disabled(self.busy || empty).on_click(cx.listener(|this, _, w, cx| this.find(None, w, cx)))),
            )
    }
}
