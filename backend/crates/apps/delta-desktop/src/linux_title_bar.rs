//! The Linux title bar and window outline take the colours of the page's theme.
//!
//! GTK draws the bar from the desktop's theme, so with the app's own theme set
//! to another one the bar stayed as the desktop has it: dark over a light or
//! sepia page. Asking for the light variant (`Window::set_theme`) is not
//! enough: it does nothing when the desktop's theme is itself a dark one, such
//! as `Yaru-dark`, and has no sepia. The shell therefore paints the bar itself,
//! with a style sheet of its own over the theme's.
//!
//! The page sends the colours, since only it knows them: its `shell.ts` posts
//! them to the [`MESSAGE_HANDLER`] script message handler whenever the theme is
//! applied, the first time included. Until then the bar is the desktop's, as is
//! the placeholder page.
//!
//! The outline is a 1px ring GTK draws around the window, nearly black in a dark
//! desktop theme, which stood out around a light page.
//!
//! Only a bar GTK draws is painted. On X11 the window manager may draw it.

#[cfg(target_os = "linux")]
use tauri::{Runtime, WebviewWindow};

/// The script message handler the page posts the colours to; the page's
/// `shell.ts` holds the same name.
#[cfg(target_os = "linux")]
const MESSAGE_HANDLER: &str = "titleBarColors";

/// The name the style sheet selects the main window by, so that the dialogs
/// keep the desktop's look.
const WIDGET_NAME: &str = "delta-main-window";

/// A colour as the page's tokens write it: `R G B`, each 0 to 255.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Rgb(u8, u8, u8);

impl Rgb {
    fn parse(text: &str) -> Option<Self> {
        let mut parts = text.split_whitespace().map(|part| part.parse().ok());
        let rgb = Self(parts.next()??, parts.next()??, parts.next()??);
        parts.next().is_none().then_some(rgb)
    }

    fn css(self) -> String {
        format!("rgb({}, {}, {})", self.0, self.1, self.2)
    }
}

/// What the page sends: the bar's background, its text, and the line
/// under it, which the window's outline shares.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Colors {
    background: Rgb,
    text: Rgb,
    border: Rgb,
}

impl Colors {
    /// Read `background;text;border`. Anything else is `None`: the colours go
    /// into a style sheet, so nothing but numbers may pass.
    fn parse(message: &str) -> Option<Self> {
        let mut parts = message.split(';').map(Rgb::parse);
        let colors = Self {
            background: parts.next()??,
            text: parts.next()??,
            border: parts.next()??,
        };
        parts.next().is_none().then_some(colors)
    }

    /// The style sheet that paints the main window's bar and outline. A window
    /// without focus keeps the colours, with the text faded and the shadow
    /// lighter.
    ///
    /// GTK draws the outline and the shadow in one `box-shadow`, so the shadow
    /// is written here too, the transparent layers keeping its size the same in
    /// every state. A window tiled to an edge has the outline alone, and a
    /// maximized or full-screen one has neither.
    fn style_sheet(self) -> String {
        let bar = format!("#{WIDGET_NAME} headerbar.titlebar");
        let frame = format!("#{WIDGET_NAME}:not(.maximized):not(.fullscreen) decoration");
        let tiled = [
            "tiled",
            "tiled-top",
            "tiled-right",
            "tiled-bottom",
            "tiled-left",
        ]
        .map(|class| format!("#{WIDGET_NAME}.{class}:not(.maximized):not(.fullscreen) decoration"))
        .join(", ");
        let background = self.background.css();
        let text = self.text.css();
        let border = self.border.css();
        format!(
            "{bar}, {bar}:backdrop {{ background: {background}; border-color: {border}; \
             box-shadow: none; }}\n\
             {bar} .title, {bar} button.titlebutton {{ color: {text}; text-shadow: none; \
             -gtk-icon-shadow: none; }}\n\
             {bar}:backdrop .title, {bar} button.titlebutton:backdrop {{ \
             color: alpha({text}, 0.6); }}\n\
             {bar} button.titlebutton:hover {{ background: alpha({text}, 0.1); }}\n\
             {bar} button.titlebutton:active {{ background: alpha({text}, 0.2); }}\n\
             {frame} {{ box-shadow: 0 3px 9px 1px rgba(0, 0, 0, 0.5), 0 0 0 1px {border}; }}\n\
             {frame}:backdrop {{ box-shadow: 0 3px 9px 1px transparent, \
             0 2px 6px 2px rgba(0, 0, 0, 0.2), 0 0 0 1px {border}; }}\n\
             {tiled} {{ box-shadow: 0 0 0 1px {border}, 0 0 0 20px transparent; }}\n"
        )
    }
}

/// Paint `window`'s title bar with the colours the page posts. Must run on the
/// main thread, after the window is built.
#[cfg(target_os = "linux")]
pub fn install<R: Runtime>(window: &WebviewWindow<R>) -> anyhow::Result<()> {
    use gtk::prelude::{CssProviderExt, WidgetExt};
    use webkit2gtk::{UserContentManagerExt, WebViewExt};

    window.gtk_window()?.set_widget_name(WIDGET_NAME);
    window.with_webview(|webview| {
        let webview = webview.inner();
        let (Some(manager), Some(screen)) =
            (webview.user_content_manager(), WidgetExt::screen(&webview))
        else {
            tracing::warn!("the webview takes no messages; the title bar keeps the desktop's look");
            return;
        };
        let provider = gtk::CssProvider::new();
        gtk::StyleContext::add_provider_for_screen(
            &screen,
            &provider,
            gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
        );
        manager.connect_script_message_received(Some(MESSAGE_HANDLER), move |_, message| {
            let message = message.js_value().map(|value| value.to_string());
            let Some(colors) = message.as_deref().and_then(Colors::parse) else {
                tracing::warn!(?message, "refused title bar colours that are not colours");
                return;
            };
            if let Err(err) = provider.load_from_data(colors.style_sheet().as_bytes()) {
                tracing::warn!("could not paint the title bar: {err}");
            }
        });
        if !manager.register_script_message_handler(MESSAGE_HANDLER) {
            tracing::warn!("could not listen for the title bar's colours");
        }
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pages_colours_are_read_in_order() {
        assert_eq!(
            Colors::parse("234 221 190;67 41 11;203 175 118"),
            Some(Colors {
                background: Rgb(234, 221, 190),
                text: Rgb(67, 41, 11),
                border: Rgb(203, 175, 118),
            })
        );
    }

    #[test]
    fn anything_but_three_colours_is_refused() {
        for message in [
            "",
            "1 2 3;4 5 6",
            "1 2 3;4 5 6;7 8 9;1 2 3",
            "1 2;4 5 6;7 8 9",
            "1 2 3 4;4 5 6;7 8 9",
            "1 2 256;4 5 6;7 8 9",
            "1 2 3;4 5 6;7 8 9} * { color: red",
        ] {
            assert_eq!(Colors::parse(message), None, "{message}");
        }
    }

    #[test]
    fn the_style_sheet_paints_only_the_main_window() {
        let sheet = Colors::parse("234 221 190;67 41 11;203 175 118")
            .unwrap()
            .style_sheet();
        assert!(sheet.contains("background: rgb(234, 221, 190)"));
        for rule in sheet.lines() {
            let selectors = rule.split('{').next().unwrap();
            for selector in selectors.split(',') {
                assert!(
                    selector.trim().starts_with("#delta-main-window"),
                    "{selector}"
                );
            }
        }
    }
}
