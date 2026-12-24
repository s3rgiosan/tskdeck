//! Parsing of `tsk --version` output.

use super::runner::{Tsk, TskError};

/// The first tsk with review checks (`tsk checks`) and project titles (`tsk project title`).
pub const MIN_TSK: (u32, u32, u32) = (0, 14, 0);

/// The first tsk whose `add` takes steps, task links and a status.
pub const ADD_IN_FULL_TSK: (u32, u32, u32) = (0, 15, 0);

/// Reads `tsk 0.13.0` into `(0, 13, 0)`.
pub fn parse_version(output: &str) -> Option<(u32, u32, u32)> {
    let token = output
        .trim()
        .strip_prefix("tsk ")?
        .split_whitespace()
        .next()?;
    let mut parts = token.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch_part = parts.next()?;
    let digits: String = patch_part
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    let patch = digits.parse().ok()?;
    Some((major, minor, patch))
}

/// The version of the `tsk` that runs.
pub fn installed_version(tsk: &Tsk) -> Result<(u32, u32, u32), TskError> {
    let output = tsk.run(&["--version".to_string()])?;
    parse_version(&output).ok_or_else(|| TskError::Parse {
        message: format!("unrecognised version output: {}", output.trim()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_version() {
        assert_eq!(parse_version("tsk 0.13.0\n"), Some((0, 13, 0)));
        assert_eq!(parse_version("nope"), None);
    }

    #[test]
    fn ignores_prerelease_suffix() {
        assert_eq!(parse_version("tsk 1.2.3-rc1"), Some((1, 2, 3)));
    }

    #[test]
    fn min_version_ordering() {
        assert!((0, 13, 9) < MIN_TSK);
        assert!((0, 14, 1) >= MIN_TSK);
    }
}
