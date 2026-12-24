//! What an artifact points at, checked before the system opens it.

use std::path::Path;

#[derive(Debug, PartialEq)]
pub enum Target<'a> {
    Link(&'a str),
    File(&'a str),
}

/// Accepts an `http` or `https` link, or the absolute path of a file that exists.
pub fn parse(target: &str) -> Result<Target<'_>, String> {
    let lower = target.to_ascii_lowercase();
    if lower.starts_with("https://") || lower.starts_with("http://") {
        return Ok(Target::Link(target));
    }
    // Two leading separators name a computer on the network on Windows, and even a look at such a path
    // connects to it.
    if target.starts_with(r"\\") || target.starts_with("//") {
        return Err(format!(
            "{target} is on the network. tskdeck opens local files only."
        ));
    }
    let path = Path::new(target);
    if !path.is_absolute() {
        return Err(format!("{target} is not a web link or an absolute path."));
    }
    if !path.exists() {
        return Err(format!("There is no file at {target}."));
    }
    Ok(Target::File(target))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_links_open_as_links() {
        assert_eq!(
            parse("HTTPS://example.test/1"),
            Ok(Target::Link("HTTPS://example.test/1"))
        );
    }

    #[test]
    fn only_files_that_exist_open() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        std::fs::write(&file, "a").unwrap();
        let file = file.to_str().unwrap();
        assert_eq!(parse(file), Ok(Target::File(file)));
        assert!(parse(&format!("{file}.gone")).is_err());
    }

    #[test]
    fn other_schemes_and_relative_paths_are_refused() {
        for target in [
            r"\\host\share\a.exe",
            "//host/share/a",
            "file:///tmp/a",
            "javascript:alert(1)",
            "a/b.txt",
            "-a",
            "",
        ] {
            assert!(parse(target).is_err(), "{target}");
        }
    }
}
