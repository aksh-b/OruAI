use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::json;

/// An error as the API reports it: a status and `{"error": {"message"}}`.
pub struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    pub fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }

    pub fn message(&self) -> &str {
        &self.message
    }

    pub fn not_found(what: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, what)
    }

    pub fn bad_request(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, msg)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(json!({"error": {"message": self.message}})),
        )
            .into_response()
    }
}

impl From<oruai::data::DataError> for ApiError {
    fn from(e: oruai::data::DataError) -> Self {
        use oruai::data::DataError as D;
        match e {
            D::NotFound(m) => Self::not_found(m),
            D::Invalid(m) | D::Database(m) => Self::bad_request(m),
            D::Refused(m) => Self::new(StatusCode::FORBIDDEN, m),
            D::Store(e) => e.into(),
        }
    }
}

impl From<oruai::media::MediaError> for ApiError {
    fn from(e: oruai::media::MediaError) -> Self {
        use oruai::media::MediaError as E;
        match e {
            E::Invalid(m) => Self::bad_request(m),
            E::Llm(m) => Self::new(StatusCode::BAD_GATEWAY, m.to_string()),
            E::Store(s) => s.into(),
        }
    }
}

impl From<oruai::store::StoreError> for ApiError {
    fn from(e: oruai::store::StoreError) -> Self {
        match e {
            oruai::store::StoreError::NotFound(m) => Self::not_found(m),
            oruai::store::StoreError::Conflict(m) => Self::new(StatusCode::CONFLICT, m),
            other => Self::new(StatusCode::INTERNAL_SERVER_ERROR, other.to_string()),
        }
    }
}

impl From<oruai::agent::AgentError> for ApiError {
    fn from(e: oruai::agent::AgentError) -> Self {
        use oruai::agent::AgentError as E;
        match e {
            E::NotFound(m) => Self::not_found(m),
            E::Invalid(m) | E::Template(m) => Self::bad_request(m),
            E::Model(m) => Self::bad_request(m.to_string()),
            E::Store(s) => s.into(),
            E::Memory(m) => m.into(),
            E::Skill(s) => s.into(),
        }
    }
}

impl From<oruai::memory::MemoryError> for ApiError {
    fn from(e: oruai::memory::MemoryError) -> Self {
        use oruai::memory::MemoryError as E;
        match e {
            E::Store(s) => s.into(),
            E::NotFound(m) => Self::not_found(m),
            E::Invalid(m) => Self::bad_request(m),
            E::Llm(m) => Self::new(StatusCode::BAD_GATEWAY, m.to_string()),
        }
    }
}

impl From<oruai::skills::SkillError> for ApiError {
    fn from(e: oruai::skills::SkillError) -> Self {
        use oruai::skills::SkillError as E;
        match e {
            E::Store(s) => s.into(),
            E::Invalid(m) => Self::bad_request(m),
            E::Io(m) => Self::new(StatusCode::INTERNAL_SERVER_ERROR, m),
        }
    }
}

impl From<oruai::Error> for ApiError {
    fn from(e: oruai::Error) -> Self {
        match e {
            oruai::Error::NotFound(m) => Self::not_found(m),
            oruai::Error::Agent(a) => a.into(),
            oruai::Error::Store(s) => s.into(),
            oruai::Error::Memory(m) => m.into(),
            oruai::Error::Skill(s) => s.into(),
            oruai::Error::Workflow(w) => w.into(),
            oruai::Error::Eval(e) => e.into(),
            oruai::Error::Data(d) => d.into(),
            oruai::Error::Invalid(m) => Self::bad_request(m),
            other => Self::bad_request(other.to_string()),
        }
    }
}

impl From<oruai::eval::EvalError> for ApiError {
    fn from(e: oruai::eval::EvalError) -> Self {
        use oruai::eval::EvalError as E;
        match e {
            E::NotFound(m) => Self::not_found(m),
            E::Invalid(m) => Self::bad_request(m),
            E::Store(s) => s.into(),
            E::Agent(a) => a.into(),
            E::Llm(l) => l.into(),
        }
    }
}

impl From<oruai::llm::LlmError> for ApiError {
    fn from(e: oruai::llm::LlmError) -> Self {
        Self::new(StatusCode::BAD_GATEWAY, e.to_string())
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

impl From<oruai::triggers::TriggerError> for ApiError {
    fn from(e: oruai::triggers::TriggerError) -> Self {
        use oruai::triggers::TriggerError as E;
        match e {
            E::Invalid(m) => Self::bad_request(m),
            E::NotFound(m) => Self::not_found(m),
            E::Store(e) => e.into(),
            E::Agent(e) => e.into(),
            E::Workflow(e) => e.into(),
        }
    }
}

impl From<oruai::orchestra::WorkflowError> for ApiError {
    fn from(e: oruai::orchestra::WorkflowError) -> Self {
        use oruai::orchestra::WorkflowError as E;
        match e {
            E::Invalid(m) => Self::bad_request(m),
            E::NotFound(m) => Self::not_found(m),
            E::Agent(a) => a.into(),
            E::Store(s) => s.into(),
        }
    }
}
