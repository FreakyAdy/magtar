mod opencode_acp;
mod settings_secret;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .manage(opencode_acp::OpenCodeAcpState::default())
        .invoke_handler(tauri::generate_handler![
            opencode_acp::opencode_acp_start,
            opencode_acp::opencode_acp_write,
            opencode_acp::opencode_acp_stop,
            settings_secret::settings_has_api_key,
            settings_secret::settings_save_api_key,
            settings_secret::settings_remove_api_key,
            settings_secret::settings_openai_compatible_completion
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Magtar desktop application");
}
