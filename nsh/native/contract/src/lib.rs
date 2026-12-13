pub mod downloads;
pub mod profile;
mod search_input;
pub mod vod;

const VERSION: u32 = 1;

pub fn negotiate_version(requested: u32) -> Option<u32> {
    (requested == VERSION).then_some(VERSION)
}

#[cfg(test)]
mod tests {
    use super::negotiate_version;

    #[test]
    fn accepts_the_current_protocol_version() {
        assert_eq!(negotiate_version(1), Some(1));
    }

    #[test]
    fn rejects_other_protocol_versions() {
        for version in [0, 2, u32::MAX] {
            assert_eq!(negotiate_version(version), None);
        }
    }
}
