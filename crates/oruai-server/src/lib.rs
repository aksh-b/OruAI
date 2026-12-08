//! The oruai HTTP API: REST for agents, sessions, runs, models and keys;
//! Server-Sent Events for live runs; an OpenAI-compatible endpoint; the
//! OpenAPI document; and the dashboard's static files.

mod a2a;
mod api;
mod apps;
mod auth;
mod bundles;
mod data;
mod deployments;
mod error;
mod evals;
mod finetune;
mod governance;
mod knowledge;
mod marketplace;
pub mod mcp_server;
mod media;
mod notifications;
mod openai;
mod openapi;
mod optimizer;
mod orgs;
mod personas;
mod prompts;
mod recordings;
mod setup;
mod sources;
mod sso;
mod suggestions;
mod triggers;
mod ui;
mod versions;
mod voice;
mod workflows;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::Router;
use axum::routing::get;
use oruai::agent::Runtime;
use oruai::{AuthMode, Oruai};
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;

pub use auth::{AuthPolicy, Principal, required_scope};
pub use orgs::{Instance, Orgs, Tenant};
pub use ui::Dashboard;
pub use versions::{spec_yaml, unified_diff};

/// What handlers work with: the request's organization's oruai, runtime and
/// workflows (see [`Tenant`]), plus every organization and the policy.
#[derive(Clone)]
pub struct AppState {
    pub oruai: Arc<Oruai>,
    pub rt: Runtime,
    pub wf: oruai::orchestra::Workflows,
    pub auth: AuthPolicy,
    pub orgs: Orgs,
    /// The organization this state belongs to.
    pub org: Arc<oruai::store::Org>,
}

pub struct ServeOptions {
    pub bind: SocketAddr,
    /// The dashboard served at `/`.
    pub dashboard: Dashboard,
    /// Overrides `server.auth` from config.
    pub auth: Option<AuthMode>,
    /// Treat the server as reachable only from this machine even though it
    /// binds a non-loopback address (a container port published on
    /// 127.0.0.1). Lets `auth = "auto"` stay open until a key exists.
    pub local: bool,
}

/// The full router: API, OpenAI-compatible routes, OpenAPI docs and the
/// dashboard.
pub async fn router(
    oruai: Arc<Oruai>,
    auth: AuthPolicy,
    dashboard: impl Into<Dashboard>,
) -> Result<Router, oruai::Error> {
    let control = oruai.runtime().await?.store().clone();
    let root = orgs::start(oruai.clone(), control.clone()).await?;
    let org = control
        .get_org(oruai::store::DEFAULT_ORG)
        .await?
        .ok_or_else(|| oruai::Error::Invalid("the default organization is missing".into()))?;
    let orgs = Orgs::new(root.clone());
    // Other organizations' schedules and watchers run from the start.
    orgs.open_all().await;
    let mcp = oruai.config().server.mcp.clone();
    let state = AppState {
        oruai,
        rt: root.rt,
        wf: root.wf,
        auth,
        orgs,
        org: Arc::new(org),
    };
    let mut routes = api::routes();
    if mcp.enabled {
        let handler =
            mcp_server::OruaiMcp::new(state.oruai.clone(), state.rt.clone(), state.wf.clone());
        routes = routes.nest_service("/mcp", mcp_server::http_service(handler, &mcp));
    }
    let app = routes
        .merge(knowledge::routes())
        .merge(workflows::routes())
        .merge(apps::routes())
        .merge(versions::routes())
        .merge(personas::routes())
        .merge(prompts::routes())
        .merge(marketplace::routes())
        .merge(bundles::routes())
        .merge(evals::routes())
        .merge(optimizer::routes())
        .merge(governance::routes())
        .merge(sources::routes())
        .merge(data::routes())
        .merge(notifications::routes())
        .merge(deployments::routes())
        .merge(finetune::routes())
        .merge(suggestions::routes())
        .merge(orgs::routes())
        .merge(sso::routes())
        .merge(media::routes())
        .merge(recordings::routes())
        .merge(voice::routes())
        .merge(triggers::routes())
        .merge(setup::routes())
        .merge(a2a::routes())
        .merge(openai::routes())
        .route("/openapi.json", get(openapi::spec))
        .route("/docs", get(openapi::docs))
        // Inside authentication, so the audit log knows who it was.
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            governance::record,
        ))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth::authenticate,
        ))
        .with_state(state)
        .layer(TraceLayer::new_for_http())
        .layer(CorsLayer::permissive());
    Ok(dashboard.into().mount(app))
}

pub async fn serve(
    oruai: Arc<Oruai>,
    opts: ServeOptions,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let settings = oruai.config().server.clone();
    let mode = opts.auth.unwrap_or(settings.auth);
    let local = opts.local || opts.bind.ip().is_loopback();
    if mode == AuthMode::Off && !local {
        tracing::warn!(bind = %opts.bind, "authentication is off on a non-local address");
    }
    let policy = AuthPolicy::new(mode, local, settings.rate_limit_per_minute);
    governance::start_retention(oruai.clone());
    sources::start_scheduler(oruai.clone());
    data::start_scheduler(oruai.clone());
    recordings::recover(oruai.clone());
    optimizer::recover(oruai.clone());
    let app = router(oruai, policy, opts.dashboard).await?;
    let listener = tokio::net::TcpListener::bind(opts.bind).await?;
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown())
        .await?;
    Ok(())
}

async fn shutdown() {
    let _ = tokio::signal::ctrl_c().await;
}
