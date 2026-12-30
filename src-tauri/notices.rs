use std::{
    collections::BTreeMap,
    env, fs,
    io::{self, Write},
    path::PathBuf,
};

pub fn collect() -> io::Result<()> {
    let home = env::var_os("CARGO_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| dirs::home_dir().unwrap().join(".cargo"));
    let roots: Vec<_> = fs::read_dir(home.join("registry/src"))?
        .flatten()
        .map(|e| e.path())
        .collect();
    let mut notices = BTreeMap::<String, Vec<String>>::new();
    let mut index = Vec::new();
    for record in fs::read_to_string("../Cargo.lock")?
        .split("[[package]]")
        .skip(1)
    {
        if !record.contains("source = \"registry+") {
            continue;
        }
        let mut fields = record
            .lines()
            .filter_map(|l| l.split_once(" = "))
            .map(|(_, v)| v.trim_matches('"'));
        let id = format!("{}-{}", fields.next().unwrap(), fields.next().unwrap());
        let Some(dir) = roots.iter().map(|root| root.join(&id)).find(|d| d.is_dir()) else {
            continue;
        };
        let metadata = fs::read_to_string(dir.join("Cargo.toml"))?;
        let license = metadata
            .lines()
            .find_map(|l| l.strip_prefix("license = "))
            .unwrap_or("see upstream");
        index.push(format!("{id} {license}"));
        for sub in ["", "licenses", "quickjs"] {
            let folder = dir.join(sub);
            if !folder.is_dir() {
                continue;
            }
            for file in fs::read_dir(folder)?.flatten() {
                let name = file.file_name().to_string_lossy().to_uppercase();
                if file.path().is_file()
                    && ["LICENSE", "COPYING", "NOTICE", "LICENCE", "UNLICENSE"]
                        .iter()
                        .any(|s| name.starts_with(s))
                {
                    let body = String::from_utf8_lossy(&fs::read(file.path())?)
                        .trim()
                        .to_owned();
                    notices.entry(body).or_default().push(id.clone());
                }
            }
        }
    }
    let mut dest = fs::File::create("../target/ThirdParty.txt")?;
    writeln!(
        dest,
        "{}\n{}\nRust packages (including build dependencies)\n{}",
        fs::read_to_string("../LICENSE")?,
        fs::read_to_string("../target/veil-ui/third-party.txt")?,
        index.join("\n")
    )?;
    for (body, names) in notices {
        writeln!(dest, "\n{}\n{body}", names.join(", "))?;
    }
    Ok(())
}
