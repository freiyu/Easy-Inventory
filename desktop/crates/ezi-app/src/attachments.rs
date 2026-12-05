//! Receipts and photos of one record (requirement 6.3): list, add, open and remove. Admin only: the caller decides who
//! gets it. "Open" saves the file to Downloads and opens it with the system's program.

use std::sync::Arc;

use ezi_core::api::{ApiError, Client, ErrorCode};
use ezi_core::format::{format_date, format_number};
use ezi_core::i18n::{self, error_message};
use ezi_core::models::Attachment;
use ezi_core::theme::{self, Token};
use ezi_core::{files, photo};
use gpui_kit::assets::IconName;
use gpui_kit::component::button::ButtonVariants;
use gpui_kit::component::Disableable;
use gpui_kit::prelude::*;
use gpui_kit::*;

use crate::state::{color, state, t};
use crate::widgets::{action_button, confirm, pick_file, section_card, section_title, toast, AlertBanner, ToastKind};

const MAX: usize = 3;

pub struct AttachmentsCard {
    client: Arc<Client>,
    /// The record's path, for example `/purchase-requests/3`.
    parent: String,
    items: Vec<Attachment>,
    busy: bool,
    error: Option<SharedString>,
}

impl AttachmentsCard {
    pub fn new(client: Arc<Client>, parent: String, items: Vec<Attachment>) -> Self {
        AttachmentsCard { client, parent, items, busy: false, error: None }
    }

    fn add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        pick_file(window, cx, |this, path, window, cx| {
            this.busy = true;
            this.error = None;
            cx.notify();
            let (client, parent, lang) = (this.client.clone(), this.parent.clone(), state(cx).lang);
            cx.spawn_in(window, async move |this, cx| {
                let result = cx
                    .background_executor()
                    .spawn(async move {
                        let bytes = std::fs::read(&path).map_err(|_| i18n::strings(lang).ui_file_unreadable.to_string())?;
                        let bytes = photo::attachment(lang, bytes)?;
                        client.add_attachment(&parent, bytes).map_err(|e| error_message(lang, &e).to_string())
                    })
                    .await;
                this.update_in(cx, |this, window, cx| {
                    this.busy = false;
                    match result {
                        Ok(added) => {
                            this.items.push(added);
                            let text = t(cx).attachments_added;
                            toast(window, cx, ToastKind::Success, text);
                        }
                        Err(message) => this.error = Some(message.into()),
                    }
                    cx.notify();
                })
                .ok();
            })
            .detach();
        });
    }

    fn open(&mut self, id: i64, window: &mut Window, cx: &mut Context<Self>) {
        let (client, lang) = (self.client.clone(), state(cx).lang);
        cx.spawn_in(window, async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let file = client.get_file(&format!("/attachments/{id}"), &[]).map_err(|e| error_message(lang, &e).to_string())?;
                    files::save_to_downloads(&file.file_name, &file.bytes)
                })
                .await;
            this.update_in(cx, |_, window, cx| match result {
                Ok(path) => {
                    let text = i18n::export_saved(state(cx).lang, &path.display().to_string());
                    toast(window, cx, ToastKind::Success, text);
                    if files::openable(&path) {
                        cx.open_with_system(&path);
                    }
                }
                Err(message) => toast(window, cx, ToastKind::Error, message),
            })
            .ok();
        })
        .detach();
    }

    fn remove(&mut self, id: i64, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let result: Result<(), ApiError> = cx.background_executor().spawn(async move { client.delete::<()>(&format!("/attachments/{id}")).map(|_| ()) }).await;
            this.update_in(cx, |this, window, cx| {
                match result {
                    Ok(()) => {
                        this.items.retain(|a| a.id != id);
                        let text = t(cx).attachments_removed;
                        toast(window, cx, ToastKind::Success, text);
                    }
                    Err(e) => {
                        // Removed by someone else meanwhile: it is gone either way.
                        if e.code() == Some(&ErrorCode::NotFound) {
                            this.items.retain(|a| a.id != id);
                        }
                        let text = error_message(state(cx).lang, &e);
                        toast(window, cx, ToastKind::Error, text);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }
}

impl Render for AttachmentsCard {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = t(cx);
        let lang = state(cx).lang;
        let muted = color(cx, Token::MutedForeground);
        let rows: Vec<AnyElement> = self
            .items
            .iter()
            .enumerate()
            .map(|(i, a)| {
                let id = a.id;
                let label = i18n::attachment_label(lang, i + 1, &a.kind);
                let detail = format!("{} KB · {}", format_number(((a.size + 512) / 1024).max(1)), format_date(&a.created_at));
                let question = format!("{label} · {detail}. {}", s.attachments_remove_body);
                let this = cx.entity();
                div()
                    .flex()
                    .items_center()
                    .gap(px(theme::SPACE_3))
                    .child(div().flex_1().min_w_0().child(div().font_weight(FontWeight::BOLD).child(label)).child(div().text_size(px(theme::TEXT_META)).text_color(muted).child(detail)))
                    .child(action_button(SharedString::from(format!("attachment-open-{id}")), s.attachments_download, Some(IconName::Download), false).on_click(cx.listener(move |this, _, w, cx| this.open(id, w, cx))))
                    .child(action_button(SharedString::from(format!("attachment-remove-{id}")), s.attachments_remove, None, false).danger().on_click(move |_, window, cx| {
                        let this = this.clone();
                        confirm(window, cx, s.attachments_remove_title, question.clone(), s.attachments_remove, true, move |w, cx| this.update(cx, |card, cx| card.remove(id, w, cx)));
                    }))
                    .into_any_element()
            })
            .collect();
        let note = |text: &'static str| div().text_size(px(theme::TEXT_META)).text_color(muted).child(text);
        section_card(cx)
            .child(section_title(cx, s.attachments_title))
            .when(self.items.is_empty(), |d| d.child(div().text_color(muted).child(s.attachments_empty)))
            .children(rows)
            .map(|d| {
                if self.items.len() >= MAX {
                    d.child(note(s.attachments_full))
                } else {
                    let label = if self.busy { s.attachments_uploading } else { s.attachments_add };
                    d.child(div().flex().child(action_button("attachment-add", label, Some(IconName::Plus), false).disabled(self.busy).on_click(cx.listener(|this, _, w, cx| this.add(w, cx))))).child(note(s.attachments_hint))
                }
            })
            .children(self.error.clone().map(AlertBanner::danger))
    }
}
