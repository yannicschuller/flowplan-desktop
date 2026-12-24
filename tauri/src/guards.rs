//! What the window lets through: the rules of the Electron app's guards.js,
//! as plain functions with tests.
use serde_json::Value;
use tauri::Url;

fn loopback(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

/// The address of an instance: an https origin (http only for loopback
/// addresses), nothing else. A typed "flowplan.example.com" gets https://.
pub fn instance_origin(value: &str) -> Option<Url> {
    let value = value.trim();
    let url = if value.contains("://") { Url::parse(value) } else { Url::parse(&format!("https://{value}")) }.ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    if url.scheme() == "https" || (url.scheme() == "http" && loopback(&url)) {
        return Url::parse(&url.origin().ascii_serialization()).ok();
    }
    None
}

pub fn same_origin(a: &Url, b: &Url) -> bool {
    a.origin().is_tuple() && a.origin() == b.origin()
}

/// The app's own pages: tauri://localhost, on Windows http(s)://tauri.localhost.
pub fn own_page(url: &Url) -> bool {
    url.scheme() == "tauri" || (cfg!(windows) && url.host_str() == Some("tauri.localhost"))
}

/// What goes to the system browser or mail program: http(s), mailto, tel.
pub fn external_url(url: &Url) -> bool {
    match url.scheme() {
        "http" | "https" => url.username().is_empty() && url.password().is_none(),
        "mailto" | "tel" => true,
        _ => false,
    }
}

/// flowplan://open?instance=…&page=…[&row=…] or flowplan://open?url=… as an
/// address of the instance the app is connected to; anything else is None.
pub fn link_target(link: &Url, instance: &Url) -> Option<Url> {
    if link.scheme() != "flowplan" || link.host_str() != Some("open") {
        return None;
    }
    let get = |key: &str| link.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned());
    if let Some(url) = get("url") {
        let url = Url::parse(&url).ok()?;
        let fine = same_origin(&url, instance) && url.username().is_empty() && !url.path().starts_with("/api/");
        return fine.then_some(url);
    }
    if !same_origin(&instance_origin(&get("instance")?)?, instance) {
        return None;
    }
    let mut hash = Vec::new();
    for key in ["page", "row", "thread"] {
        if let Some(id) = get(key) {
            let uuid = id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
            if !uuid || (key != "page" && hash.is_empty()) {
                return None;
            }
            hash.push(format!("{key}={}", id.to_lowercase()));
        }
    }
    let mut url = instance.clone();
    if !hash.is_empty() {
        url.set_fragment(Some(&hash.join("&")));
    }
    Some(url)
}

/// Whether the answer of /api/health is Flowplan's (classifyHealth).
pub fn is_flowplan(data: &Value) -> bool {
    data["service"] == "flowplan" || (data["checks"].get("database").is_some() && data.get("searchBacklog").is_some())
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "11111111-1111-4111-8111-111111111111";
    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn origins() {
        let origin = |s: &str| instance_origin(s).map(|u| u.to_string());
        assert_eq!(origin("flowplan.example.com").as_deref(), Some("https://flowplan.example.com/"));
        assert_eq!(origin("https://a.example/x?y").as_deref(), Some("https://a.example/"));
        assert_eq!(origin("http://localhost:3000").as_deref(), Some("http://localhost:3000/"));
        assert_eq!(origin("localhost:3000").as_deref(), Some("https://localhost:3000/"));
        for bad in ["http://a.example", "https://u:p@a.example", "file:///etc/passwd", "javascript:alert(1)", ""] {
            assert_eq!(origin(bad), None, "{bad}");
        }
    }

    #[test]
    fn links() {
        let own = url("https://a.example/");
        let to = |s: &str| link_target(&url(s), &own).map(|u| u.to_string());
        assert_eq!(to(&format!("flowplan://open?instance=https://a.example&page={ID}")), Some(format!("https://a.example/#page={ID}")));
        assert_eq!(to("flowplan://open?url=https://a.example/%23page%3Dx").as_deref(), Some("https://a.example/#page=x"));
        assert_eq!(to("flowplan://open?instance=https://b.example"), None);
        assert_eq!(to("flowplan://open?url=https://a.example/api/x"), None);
        assert_eq!(to(&format!("flowplan://open?instance=https://a.example&row={ID}")), None);
        assert_eq!(to("flowplan://share?text=x"), None);
    }

    #[test]
    fn external() {
        assert!(external_url(&url("https://b.example/")));
        assert!(!external_url(&url("file:///etc/passwd")));
        assert!(!external_url(&url("https://u@b.example/")));
        assert!(!same_origin(&url("data:text/html,x"), &url("data:text/html,x")));
    }
}
