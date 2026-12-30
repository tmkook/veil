//! Run trusted JavaScript against a Chromium instance over its loopback CDP socket.
use rquickjs::{CatchResultExt, Context, Function, Promise, Runtime, function::MutFn};
use serde_json::{Value, json};
use std::{
    cell::RefCell,
    fs,
    io::ErrorKind,
    net::{Ipv4Addr, TcpStream},
    path::Path,
    process::{Child, Command, Stdio},
    rc::Rc,
    thread,
    time::{Duration, Instant},
};
use tungstenite::{Message, client};

pub struct Browser {
    child: Child,
    endpoint: String,
    port: u16,
}
impl Browser {
    pub fn start(
        executable: &Path,
        directory: &Path,
        headless: bool,
        args: &[String],
    ) -> Result<Self, String> {
        fs::create_dir_all(directory).map_err(|e| e.to_string())?;
        let port_file = directory.join("DevToolsActivePort");
        if port_file.exists() {
            return Err("profile already in use or stale DevToolsActivePort".into());
        }
        let mut cmd = Command::new(executable.canonicalize().map_err(|e| e.to_string())?);
        cmd.arg(format!("--user-data-dir={}", directory.display()))
            .args([
                "--remote-debugging-port=0",
                "--remote-debugging-address=127.0.0.1",
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-background-networking",
            ]);
        if headless {
            cmd.arg("--headless=new");
        }
        #[cfg(target_os = "macos")]
        cmd.arg("--use-mock-keychain");
        let mut browser = Self {
            child: cmd
                .args(args)
                .arg("about:blank")
                .stdout(Stdio::null())
                .spawn()
                .map_err(|e| e.to_string())?,
            endpoint: String::new(),
            port: 0,
        };
        let deadline = Instant::now() + Duration::from_secs(15);
        while Instant::now() < deadline {
            if let Some(code) = browser.child.try_wait().map_err(|e| e.to_string())? {
                return Err(format!("engine exited: {code}"));
            }
            if let Ok(s) = fs::read_to_string(&port_file) {
                let mut lines = s.lines();
                if let (Some(port), Some(path)) = (
                    lines.next().and_then(|v| v.parse::<u16>().ok()),
                    lines.next(),
                ) && path.starts_with("/devtools/browser/")
                {
                    browser.endpoint = format!("ws://127.0.0.1:{port}{path}");
                    browser.port = port;
                    fs::remove_file(&port_file).map_err(|e| e.to_string())?;
                    return Ok(browser);
                }
            }
            thread::sleep(Duration::from_millis(40));
        }
        Err("engine startup timeout".into())
    }
    pub fn run(
        &self,
        code: &str,
        params: Value,
        profile: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        self.connection().run(code, params, profile, timeout)
    }
    pub fn connection(&self) -> Connection {
        Connection {
            endpoint: self.endpoint.clone(),
            port: self.port,
        }
    }
    pub fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}
#[derive(Clone)]
pub struct Connection {
    endpoint: String,
    port: u16,
}
impl Connection {
    pub fn endpoint(&self) -> &str {
        &self.endpoint
    }
    pub fn from_endpoint(endpoint: String) -> Result<Self, String> {
        let (raw, path) = endpoint
            .strip_prefix("ws://127.0.0.1:")
            .and_then(|s| s.split_once("/devtools/browser/"))
            .ok_or("invalid endpoint")?;
        if path.is_empty() || !path.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
            return Err("invalid endpoint".into());
        }
        let port = raw.parse::<u16>().map_err(|_| "invalid port")?;
        Ok(Self { endpoint, port })
    }
    pub fn run(
        &self,
        code: &str,
        params: Value,
        profile: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        self.evaluate(
            json!({"code":code,"params":params,"profile":profile}),
            timeout,
            None,
        )
    }
    pub fn evaluate(
        &self,
        input: Value,
        timeout: Duration,
        ready: Option<std::sync::mpsc::Sender<String>>,
    ) -> Result<Value, String> {
        Self::execute(input, timeout, ready, Some(self.connect(timeout)?))
    }
    pub fn worker(input: Value, timeout: Duration) -> Result<Value, String> {
        Self::execute(input, timeout, None, None)
    }
    fn connect(&self, timeout: Duration) -> Result<tungstenite::WebSocket<TcpStream>, String> {
        let socket = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, self.port).into(), timeout)
            .map_err(|e| e.to_string())?;
        socket
            .set_read_timeout(Some(timeout))
            .map_err(|e| e.to_string())?;
        socket
            .set_write_timeout(Some(timeout))
            .map_err(|e| e.to_string())?;
        socket.set_nodelay(true).map_err(|e| e.to_string())?;
        let (ws, _) = client(self.endpoint.as_str(), socket).map_err(|e| e.to_string())?;
        ws.get_ref()
            .set_read_timeout(Some(Duration::from_millis(10)))
            .map_err(|e| e.to_string())?;
        Ok(ws)
    }
    fn execute(
        input: Value,
        timeout: Duration,
        ready: Option<std::sync::mpsc::Sender<String>>,
        ws: Option<tungstenite::WebSocket<TcpStream>>,
    ) -> Result<Value, String> {
        let end = Instant::now() + timeout;
        let ws = Rc::new(RefCell::new(ws));
        let rt = Runtime::new().map_err(|e| e.to_string())?;
        rt.set_interrupt_handler(Some(Box::new(move || Instant::now() >= end)));
        let context = Context::full(&rt).map_err(|e| e.to_string())?;
        context
            .with(|ctx| {
                let channel = ws.clone();
                let acquire = Function::new(
                    ctx.clone(),
                    move |headless: bool, close_after: bool| -> rquickjs::Result<()> {
                        if channel.borrow().is_some() {
                            return Ok(());
                        }
                        let connect = || -> Result<_, String> {
                            use std::io::Write;
                            println!(
                                "{}",
                                json!({"launch":true,"headless":headless,"closeAfter":close_after})
                            );
                            std::io::stdout().flush().map_err(|e| e.to_string())?;
                            let mut line = String::new();
                            std::io::stdin()
                                .read_line(&mut line)
                                .map_err(|e| e.to_string())?;
                            Self::from_endpoint(line.trim().to_owned())?.connect(timeout)
                        };
                        *channel.borrow_mut() = Some(connect().map_err(|e| {
                            rquickjs::Error::new_from_js_message("launch", "CDP", e)
                        })?);
                        Ok(())
                    },
                )
                .map_err(|e| e.to_string())?;
                ctx.globals()
                    .set("acquire", acquire)
                    .map_err(|e| e.to_string())?;
                let send = ws.clone();
                let func = Function::new(
                    ctx.clone(),
                    MutFn::new(move |body: String| {
                        send.borrow_mut()
                            .as_mut()
                            .ok_or_else(|| rquickjs::Error::new_from_js("launch", "CDP"))?
                            .send(Message::Text(body.into()))
                            .map_err(|e| {
                                rquickjs::Error::new_from_js_message("CDP", "socket", e.to_string())
                            })
                    }),
                )
                .map_err(|e| e.to_string())?;
                ctx.globals()
                    .set("sendCDP", func)
                    .map_err(|e| e.to_string())?;
                install_helpers(&ctx).map_err(|e| e.to_string())?;
                ctx.eval::<(), _>(concat!(
                    include_str!("locators.js"),
                    "\n",
                    include_str!("network.js"),
                    "\n",
                    include_str!("bridge.js")
                ))
                .catch(&ctx)
                .map_err(|e| e.to_string())?;
                let step: Function = ctx
                    .globals()
                    .get("tick")
                    .map_err(|e: rquickjs::Error| e.to_string())?;
                ctx.globals()
                    .set("payload", input.to_string())
                    .map_err(|e| e.to_string())?;
                let notify = Function::new(ctx.clone(), move |agent: String| {
                    if let Some(ref tx) = ready {
                        let _ = tx.send(agent);
                    }
                })
                .map_err(|e| e.to_string())?;
                ctx.globals()
                    .set("notifyReady", notify)
                    .map_err(|e| e.to_string())?;
                let promise: Promise = ctx
                    .eval("execute(JSON.parse(payload))")
                    .catch(&ctx)
                    .map_err(|e| e.to_string())?;
                loop {
                    while Instant::now() < end && ctx.execute_pending_job() {}
                    if Instant::now() >= end {
                        return Err("script-timeout".into());
                    }
                    if let Some(result) = promise.result::<String>() {
                        let output = result.catch(&ctx).map_err(|e| e.to_string())?;
                        return serde_json::from_str(&output).map_err(|e| e.to_string());
                    }
                    let read = ws.borrow_mut().as_mut().map(|socket| socket.read());
                    let packet = if let Some(read) = read {
                        match read {
                            Ok(Message::Text(t)) => t.to_string(),
                            Ok(Message::Close(_)) => return Err("engine disconnected".into()),
                            Ok(_) => String::new(),
                            Err(tungstenite::Error::Io(e))
                                if matches!(
                                    e.kind(),
                                    ErrorKind::TimedOut | ErrorKind::WouldBlock
                                ) =>
                            {
                                String::new()
                            }
                            Err(e) => return Err(e.to_string()),
                        }
                    } else {
                        thread::sleep(Duration::from_millis(5));
                        String::new()
                    };
                    step.call::<_, ()>((packet,))
                        .catch(&ctx)
                        .map_err(|e| e.to_string())?;
                }
            })
            .map_err(|err| {
                if Instant::now() >= end {
                    "script-timeout".to_owned()
                } else {
                    err
                }
            })
    }
}
impl Drop for Browser {
    fn drop(&mut self) {
        if self.port != 0 {
            let wait = Duration::from_millis(500);
            if let Ok(stream) =
                TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, self.port).into(), wait)
            {
                let _ = stream.set_read_timeout(Some(wait));
                let _ = stream.set_write_timeout(Some(wait));
                if let Ok((mut ws, _)) = client(self.endpoint.as_str(), stream) {
                    let _ = ws.send(Message::Text(
                        json!({"id":1,"method":"Browser.close"}).to_string().into(),
                    ));
                }
            }
            for _ in 0..40 {
                if let Ok(Some(_)) = self.child.try_wait() {
                    return;
                }
                thread::sleep(Duration::from_millis(50));
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn install_helpers(ctx: &rquickjs::Ctx<'_>) -> rquickjs::Result<()> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let globals = ctx.globals();
    globals.set(
        "uuid",
        Function::new(ctx.clone(), || uuid::Uuid::new_v4().to_string())?,
    )?;
    globals.set(
        "encode64",
        Function::new(ctx.clone(), |text: String| STANDARD.encode(text))?,
    )?;
    globals.set(
        "decode64",
        Function::new(ctx.clone(), |text: String| {
            STANDARD
                .decode(text)
                .map(|b| String::from_utf8_lossy(&b).to_string())
                .unwrap_or_default()
        })?,
    )?;
    globals.set("urlParts",Function::new(ctx.clone(),|text:String,base:String|{
        let base=url::Url::parse(&base).ok();
        url::Url::options().base_url(base.as_ref()).parse(&text).ok().map(|u|json!({
         "origin":u.origin().ascii_serialization(),"href":u.as_str(),"hostname":u.host_str().unwrap_or(""),"pathname":u.path(),
         "username":u.username(),"password":u.password().unwrap_or(""),"protocol":format!("{}:",u.scheme()),
         "search":u.query().map(|s|format!("?{s}")).unwrap_or_default(),"params":u.query_pairs().collect::<Vec<_>>()
        }).to_string())
    })?)?;
    Ok(())
}
