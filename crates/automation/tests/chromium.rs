use serde_json::json;
use std::{
    env, fs,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use veil_automation::Browser;

struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
#[test]
#[ignore = "requires VEIL_ENGINE pointing to a Chromium executable"]
fn real_chromium() {
    let exe = PathBuf::from(env::var_os("VEIL_ENGINE").expect("VEIL_ENGINE"));
    let tmp = Scratch(env::temp_dir().join(format!(
            "veil-cdp-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        )));
    fs::create_dir(&tmp.0).unwrap();
    for headless in [true, false] {
        let browser = Browser::start(
            &exe,
            &tmp.0,
            headless,
            &[
                "--use-mock-keychain".into(),
                "--password-store=basic".into(),
            ],
        )
        .unwrap();
        let value=browser.run(r##"
          const page=await launch({closeAfter:true});
          await page.goto("data:text/html,<input id=q><button onclick='document.title=document.querySelector(%22input%22).value'>Send</button>");
          await page.locator("#q").fill(params.text);
          await page.locator("button").click();
          return await page.evaluate(async () => ({title: document.title, version:navigator.userAgent.includes("Chrome/")}));
        "##,json!({"text":"Veil 测试"}),json!({}),Duration::from_secs(8)).unwrap();
        assert_eq!(value, json!({"title":"Veil 测试","version":true}));
        for code in ["while(true){}", "await new Promise(()=>{})"] {
            assert_eq!(
                browser
                    .run(code, json!({}), json!({}), Duration::from_millis(200))
                    .unwrap_err(),
                "script-timeout"
            );
        }
        assert_eq!(
            browser
                .run("return 42", json!({}), json!({}), Duration::from_secs(1))
                .unwrap(),
            42
        );
        println!("PASS headless={headless} DOM, keyboard, click, promises and timeout recovery");
    }
}

fn offline_browser(exe: &std::path::Path, root: &std::path::Path) -> Browser {
    Browser::start(
        exe,
        root,
        true,
        &[
            "--host-resolver-rules=MAP * ~NOTFOUND".into(),
            "--proxy-server=http://127.0.0.1:1".into(),
            "--disable-background-networking".into(),
        ],
    )
    .unwrap()
}

#[test]
#[ignore = "requires VEIL_ENGINE"]
fn network_and_locators() {
    let exe = PathBuf::from(env::var_os("VEIL_ENGINE").unwrap());
    let dir = Scratch(env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
    let browser = offline_browser(&exe, &dir.0);
    let result=browser.run(r##"
      const p=await launch({closeAfter:true});
      await p.route("**/*",route=>route.request().url().endsWith("/data")?
        route.fulfill({json:{ok:true}}):route.fulfill({contentType:"text/html",body:'<input placeholder="Search"><button onclick="fetch(\'/data\',{method:\'POST\'})">Go</button>'}));
      await p.goto("https://fixture.invalid/");
      await p.getByPlaceholder("Search").fill("abc");
      const captured=p.waitForCapturedResponse("/data",{method:"POST"});
      await p.getByText(/^Go$/).click();
      const response=await captured;
      const popup=new Promise(resolve=>p.on("popup",resolve));
      await p.evaluate(()=>{window.open("about:blank")});
      const child=await popup;
      await child.evaluate(()=>{document.title="Popup"});
      if(await child.title()!=="Popup")throw Error("popup");
      await child.close();
      return [response.json.ok,response.status,await p.locator("input").inputValue()];
    "##,json!({}),json!({}),Duration::from_secs(10)).unwrap();
    assert_eq!(result, json!([true, 200, "abc"]));
}
#[test]
#[ignore = "optional external script and fixture directory, no live site access"]
fn adapter_regression() {
    let folder = env::var_os("VEIL_ADAPTER_TEST").expect("VEIL_ADAPTER_TEST");
    let path = PathBuf::from(folder);
    let exe = PathBuf::from(env::var_os("VEIL_ENGINE").unwrap());
    let dir = Scratch(env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
    let browser = offline_browser(&exe, &dir.0);
    let js = fs::read_to_string(path.join("fixture.js")).unwrap();
    let result = browser
        .run(&js, json!({}), json!({}), Duration::from_secs(75))
        .unwrap();
    assert_eq!(result, true);
}
