//! Talk to a running `oruai serve` over HTTP.
//!
//!     oruai serve &                      # or scripts/serve.sh
//!     ORUAI_API_KEY=oruai_... cargo run -p oruai --example client -- "Hello!"
//!
//! `ORUAI_SERVER` picks the server (default http://127.0.0.1:8484).

use futures::StreamExt;
use oruai::agent::RunEvent;
use oruai::client::{Client, RunOptions};

#[tokio::main]
async fn main() -> Result<(), oruai::client::ClientError> {
    let text = std::env::args().nth(1).unwrap_or_else(|| "Hello!".into());
    let oruai = Client::from_env();
    println!("server: {}", oruai.health().await?);

    // The built-in assistant, streamed as it writes.
    let mut events = oruai.stream(RunOptions::default(), &text).await?;
    while let Some(e) = events.next().await {
        match e?.event {
            RunEvent::TextDelta { text } => print!("{text}"),
            RunEvent::ToolCall { name, .. } => println!("\n[{name}]"),
            _ => {}
        }
    }
    println!();
    Ok(())
}
