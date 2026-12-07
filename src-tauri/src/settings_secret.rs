use keyring::Entry;
use serde_json::{json, Value};
use std::time::Duration;
use zeroize::Zeroize;

const SERVICE: &str = "com.magtar.desktop";
const API_KEY_ACCOUNT: &str = "openai-compatible-provider";

#[derive(serde::Deserialize)]
pub struct ChatMessage {
    role: String,
    content: String,
}

#[tauri::command]
pub fn settings_has_api_key() -> Result<bool, String> {
    let entry = credential_entry()?;
    match entry.get_password() {
        Ok(mut api_key) => {
            api_key.zeroize();
            Ok(true)
        },
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(_) => Err("The operating system credential store could not be read.".to_string()),
    }
}

#[tauri::command]
pub fn settings_save_api_key(mut api_key: String) -> Result<(), String> {
    if api_key.trim().is_empty() || api_key.len() > 4096 {
        api_key.zeroize();
        return Err("Enter an API key up to 4096 characters long.".to_string());
    }
    let result = credential_entry().and_then(|entry| entry.set_password(api_key.trim()).map_err(|_| {
        "The operating system credential store could not save this API key.".to_string()
    }));
    api_key.zeroize();
    result
}

#[tauri::command]
pub fn settings_remove_api_key() -> Result<(), String> {
    let entry = credential_entry()?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("The operating system credential store could not remove this API key.".to_string()),
    }
}

#[tauri::command]
pub async fn settings_openai_compatible_completion(
    endpoint: String,
    model: String,
    messages: Vec<ChatMessage>,
    json_mode: bool,
) -> Result<String, String> {
    let endpoint = validate_endpoint(&endpoint)?;
    let model = model.trim();
    if model.is_empty() || model.len() > 200 {
        return Err("Choose a model name up to 200 characters long.".to_string());
    }
    if messages.is_empty() || messages.len() > 100 {
        return Err("The model request must contain between 1 and 100 messages.".to_string());
    }
    let valid_roles = ["system", "user", "assistant"];
    let total_bytes: usize = messages.iter().map(|message| message.content.len()).sum();
    if total_bytes > 200_000 || messages.iter().any(|message| {
        !valid_roles.contains(&message.role.as_str()) || message.content.trim().is_empty()
    }) {
        return Err("The model request contains an unsupported role, an empty message, or too much text.".to_string());
    }

    let mut payload = json!({
        "model": model,
        "messages": messages.iter().map(|message| json!({"role": message.role, "content": message.content})).collect::<Vec<Value>>(),
        "stream": false,
    });
    if json_mode {
        payload["response_format"] = json!({"type": "json_object"});
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Magtar could not create a model connection.".to_string())?;
    let mut request = client.post(format!("{endpoint}/chat/completions"))
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .json(&payload);

    if !is_loopback_url(&endpoint) {
        if let Ok(entry) = credential_entry() {
            match entry.get_password() {
                Ok(mut api_key) => {
                    request = request.bearer_auth(&api_key);
                    api_key.zeroize();
                },
                Err(keyring::Error::NoEntry) => {},
                Err(_) => return Err("The saved API key could not be read from the operating system credential store.".to_string()),
            }
        }
    }

    let response = request.send().await
        .map_err(|_| "Could not reach the configured model endpoint. Check the URL and that the model server is running.".to_string())?;
    if !response.status().is_success() {
        return Err(format!("The configured model endpoint returned HTTP {}. Check the model name and API key.", response.status().as_u16()));
    }
    let response_text = response.text().await
        .map_err(|_| "The configured model returned an unreadable response.".to_string())?;
    if response_text.len() > 2_000_000 {
        return Err("The configured model response exceeded Magtar's 2 MB limit.".to_string());
    }
    let decoded: Value = serde_json::from_str(&response_text)
        .map_err(|_| "The endpoint did not return an OpenAI-compatible response.".to_string())?;
    decoded.get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|message| message.get("content"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|content| !content.is_empty())
        .map(str::to_string)
        .ok_or_else(|| "The configured model returned no text.".to_string())
}

fn credential_entry() -> Result<Entry, String> {
    Entry::new(SERVICE, API_KEY_ACCOUNT)
        .map_err(|_| "The operating system credential store is unavailable.".to_string())
}

fn validate_endpoint(raw: &str) -> Result<String, String> {
    let parsed = reqwest::Url::parse(raw.trim().trim_end_matches('/'))
        .map_err(|_| "Enter a full model endpoint URL.".to_string())?;
    let host = parsed.host_str().unwrap_or_default();
    let is_local = host.eq_ignore_ascii_case("localhost")
        || host.parse::<std::net::IpAddr>().map(|address| address.is_loopback()).unwrap_or(false);
    if parsed.username() != "" || parsed.password().is_some() || parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("The model endpoint cannot include credentials, a query string, or a fragment.".to_string());
    }
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && is_local) {
        return Err("Use HTTPS for remote providers. HTTP is allowed only for a local model on this computer.".to_string());
    }
    if parsed.path().ends_with("/chat/completions") {
        return Err("Enter the API base URL ending in /v1, not the /chat/completions path.".to_string());
    }
    Ok(parsed.as_str().trim_end_matches('/').to_string())
}

fn is_loopback_url(endpoint: &str) -> bool {
    reqwest::Url::parse(endpoint)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
        .map(|host| host.eq_ignore_ascii_case("localhost") || host.parse::<std::net::IpAddr>().map(|address| address.is_loopback()).unwrap_or(false))
        .unwrap_or(false)
}
