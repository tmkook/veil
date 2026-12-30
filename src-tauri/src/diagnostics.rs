use crate::{Backend, Response, logic, sessions};
use serde_json::{Value, json};
use std::time::Duration;

pub fn inspect(state: &Backend, id: &str, details: bool) -> Response {
    let (conn, _) = sessions::open(state, id, false, false)?;
    let code = concat!(
        include_str!("../../target/inspect.js"),
        "\nreturn diagnostics.inspect(params.details)"
    );
    let data = conn.run(
        code,
        json!({"details":details}),
        Value::Null,
        Duration::from_secs(25),
    )?;
    let db = state.0.lock().map_err(|_| "state")?;
    let p = db.rows.get(id).ok_or("missing")?;
    let engines = db.engines();
    let entry = engines["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["id"] == p["engine"])
        .ok_or("engine-missing")?;
    logic::call(
        "report",
        json!([p, data, details, entry["capabilities"], entry["version"]]),
    )
}
