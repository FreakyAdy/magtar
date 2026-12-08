use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::thread;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct OpenCodeAcpState {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
}

impl Drop for OpenCodeAcpState {
    fn drop(&mut self) {
        if let Ok(stdin) = self.stdin.get_mut() {
            stdin.take();
        }
        if let Ok(child) = self.child.get_mut() {
            if let Some(mut child) = child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

#[tauri::command]
pub fn opencode_acp_start(app: AppHandle, state: State<'_, OpenCodeAcpState>) -> Result<String, String> {
    let mut child_slot = state
        .child
        .lock()
        .map_err(|_| "OpenCode process state is unavailable.".to_string())?;
    if let Some(child) = child_slot.as_mut() {
        if child
            .try_wait()
            .map_err(|_| "Could not inspect the OpenCode process.".to_string())?
            .is_none()
        {
            return Err("OpenCode ACP is already running.".to_string());
        }
        *child_slot = None;
        if let Ok(mut stdin) = state.stdin.lock() {
            stdin.take();
        }
    }

    let workspace = app
        .path()
        .app_data_dir()
        .map_err(|_| "Could not locate Magtar's local data folder.".to_string())?
        .join("acp-workspace");
    fs::create_dir_all(&workspace)
        .map_err(|_| "Could not create Magtar's isolated OpenCode workspace.".to_string())?;

    #[cfg(windows)]
    let mut command = {
        let mut command = Command::new("cmd.exe");
        command.args(["/d", "/s", "/c", "opencode acp"]);
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = Command::new("opencode");
        command.arg("acp");
        command
    };

    let existing_no_proxy = std::env::var("NO_PROXY")
        .or_else(|_| std::env::var("no_proxy"))
        .unwrap_or_default();
    let merged_no_proxy = if existing_no_proxy.trim().is_empty() {
        "127.0.0.1,localhost,::1".to_string()
    } else {
        format!("{existing_no_proxy},127.0.0.1,localhost,::1")
    };
    command.env("NO_PROXY", &merged_no_proxy);
    command.env("no_proxy", &merged_no_proxy);

    let mut child = command
        .current_dir(&workspace)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "Could not start `opencode acp`. Install OpenCode and make sure it is on PATH.".to_string())?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "OpenCode ACP did not provide a protocol stream.".to_string())?;
    let stderr = child.stderr.take();
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "OpenCode ACP did not provide an input stream.".to_string())?;
    *state
        .stdin
        .lock()
        .map_err(|_| "OpenCode input state is unavailable.".to_string())? = Some(stdin);
    *child_slot = Some(child);

    let message_app = app.clone();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) if !line.trim().is_empty() => {
                    let _ = message_app.emit("magtar://opencode-message", line);
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        let _ = message_app.emit("magtar://opencode-exit", "OpenCode ACP closed its output stream.");
    });

    if let Some(stderr) = stderr {
        thread::spawn(move || {
            // Keep the pipe drained without forwarding raw command logs to the UI.
            for _line in BufReader::new(stderr).lines() {
                // OpenCode's stdout is reserved for ACP JSON-RPC messages.
            }
        });
    }

    Ok(workspace.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn opencode_acp_write(payload: Value, state: State<'_, OpenCodeAcpState>) -> Result<(), String> {
    validate_client_message(&payload)?;
    let encoded = serde_json::to_vec(&payload)
        .map_err(|_| "Could not encode the OpenCode ACP message.".to_string())?;
    if encoded.len() > 1_000_000 {
        return Err("OpenCode ACP message is larger than the local limit.".to_string());
    }

    let mut stdin = state
        .stdin
        .lock()
        .map_err(|_| "OpenCode input state is unavailable.".to_string())?;
    let input = stdin
        .as_mut()
        .ok_or_else(|| "OpenCode ACP is not connected.".to_string())?;
    input
        .write_all(&encoded)
        .and_then(|_| input.write_all(b"\n"))
        .and_then(|_| input.flush())
        .map_err(|_| "Could not write to the OpenCode ACP process.".to_string())
}

#[tauri::command]
pub fn opencode_acp_stop(state: State<'_, OpenCodeAcpState>) -> Result<(), String> {
    let mut stdin = state
        .stdin
        .lock()
        .map_err(|_| "OpenCode input state is unavailable.".to_string())?;
    stdin.take();
    drop(stdin);

    let mut child = state
        .child
        .lock()
        .map_err(|_| "OpenCode process state is unavailable.".to_string())?;
    if let Some(mut process) = child.take() {
        let _ = process.kill();
        let _ = process.wait();
    }
    Ok(())
}

fn validate_client_message(payload: &Value) -> Result<(), String> {
    if payload.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return Err("OpenCode ACP accepts JSON-RPC 2.0 messages only.".to_string());
    }

    if let Some(method) = payload.get("method").and_then(Value::as_str) {
        let allowed = matches!(
            method,
            "initialize"
                | "session/new"
                | "session/prompt"
                | "session/set_mode"
                | "session/set_config_option"
                | "session/cancel"
                | "session/close"
        );
        if !allowed {
            return Err("That OpenCode ACP method is not enabled in Magtar.".to_string());
        }
    } else if payload.get("id").is_none() || payload.get("result").is_none() {
        return Err("OpenCode ACP responses must include an id and result.".to_string());
    }

    Ok(())
}
