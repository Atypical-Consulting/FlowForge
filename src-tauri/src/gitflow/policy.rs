//! Branch name parsing and validation for Gitflow.

use crate::gitflow::init::GitflowConfig;

/// Branch type classification for Gitflow.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BranchType {
    /// Main/master branch
    Main,
    /// Develop branch
    Develop,
    /// Feature branch with name
    Feature(String),
    /// Release branch with version
    Release(String),
    /// Hotfix branch with name/version
    Hotfix(String),
    /// Any other branch
    Other(String),
}

/// Parse a branch name into its Gitflow type, following the repository's
/// configured branch names and prefixes.
pub fn parse_branch_type(name: &str, config: &GitflowConfig) -> BranchType {
    if name == config.main_branch {
        return BranchType::Main;
    }
    if name == config.develop_branch {
        return BranchType::Develop;
    }

    let after = |prefix: &str| {
        name.strip_prefix(prefix)
            .filter(|_| !prefix.is_empty())
            .map(str::to_string)
    };
    if let Some(feature_name) = after(&config.feature_prefix) {
        return BranchType::Feature(feature_name);
    }
    if let Some(version) = after(&config.release_prefix) {
        return BranchType::Release(version);
    }
    if let Some(hotfix_name) = after(&config.hotfix_prefix) {
        return BranchType::Hotfix(hotfix_name);
    }

    BranchType::Other(name.to_string())
}

/// Check if a feature or hotfix name is valid.
///
/// Valid names are a single path component of letters, digits, `-`, `_` and
/// `.` (hotfixes are usually named after a version) that git accepts in a
/// branch name.
pub fn is_valid_feature_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
        && git2::Branch::name_is_valid(&format!("x/{name}")).unwrap_or(false)
}

/// Check if a version string is valid (semver-ish): digits and dots, with an
/// optional pre-release suffix such as `-rc.1`.
pub fn is_valid_version(version: &str) -> bool {
    let (core, pre_release) = match version.split_once('-') {
        Some((core, pre)) => (core, Some(pre)),
        None => (version, None),
    };
    core.split('.')
        .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()))
        && pre_release.is_none_or(|pre| !pre.is_empty() && is_valid_feature_name(version))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_branch_type(name: &str) -> BranchType {
        super::parse_branch_type(name, &GitflowConfig::default())
    }

    #[test]
    fn test_parse_main_branch() {
        assert_eq!(parse_branch_type("main"), BranchType::Main);
    }

    #[test]
    fn test_parse_develop_branch() {
        assert_eq!(parse_branch_type("develop"), BranchType::Develop);
    }

    #[test]
    fn test_parse_feature_branch() {
        assert_eq!(
            parse_branch_type("feature/login"),
            BranchType::Feature("login".to_string())
        );
        assert_eq!(
            parse_branch_type("feature/user-auth"),
            BranchType::Feature("user-auth".to_string())
        );
    }

    #[test]
    fn test_parse_release_branch() {
        assert_eq!(
            parse_branch_type("release/1.0.0"),
            BranchType::Release("1.0.0".to_string())
        );
    }

    #[test]
    fn test_parse_hotfix_branch() {
        assert_eq!(
            parse_branch_type("hotfix/critical-bug"),
            BranchType::Hotfix("critical-bug".to_string())
        );
    }

    #[test]
    fn test_parse_other_branch() {
        assert_eq!(
            parse_branch_type("experiment/test"),
            BranchType::Other("experiment/test".to_string())
        );
    }

    #[test]
    fn test_valid_feature_names() {
        assert!(is_valid_feature_name("login"));
        assert!(is_valid_feature_name("user-auth"));
        assert!(is_valid_feature_name("feature_123"));
        assert!(is_valid_feature_name("ABC123"));
        assert!(is_valid_feature_name("1.0.1"));
    }

    #[test]
    fn test_invalid_feature_names() {
        assert!(!is_valid_feature_name(""));
        assert!(!is_valid_feature_name("path/to/feature"));
        assert!(!is_valid_feature_name("feature@name"));
        assert!(!is_valid_feature_name(".hidden"));
        assert!(!is_valid_feature_name("a..b"));
        assert!(!is_valid_feature_name("x.lock"));
    }

    #[test]
    fn test_valid_versions() {
        assert!(is_valid_version("1.0.0"));
        assert!(is_valid_version("2.1"));
        assert!(is_valid_version("10.20.30"));
        assert!(is_valid_version("2.0.0-rc.1"));
    }

    #[test]
    fn test_invalid_versions() {
        assert!(!is_valid_version(""));
        assert!(!is_valid_version("v1.0.0")); // v prefix not allowed
        assert!(!is_valid_version("abc"));
        assert!(!is_valid_version("1..0"));
        assert!(!is_valid_version("1.0."));
        assert!(!is_valid_version("1.0-"));
    }
}
