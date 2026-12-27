//! Only ordinary search terms belong in the local MRU. In particular, never
//! retain a pasted URL (including share text around it) or a playback command.
pub(crate) fn valid_length(term: &str) -> bool {
    !term.is_empty() && term.chars().count() <= 120
}

// Older previews treated readlist IDs as ordinary search terms.
pub(crate) fn collection_command(term: &str) -> bool {
    term.split_at_checked(2).is_some_and(|(prefix, id)| {
        prefix.eq_ignore_ascii_case("rl")
            && !id.is_empty()
            && id.bytes().all(|b| b.is_ascii_digit())
    })
}

pub(crate) fn recordable(term: &str) -> bool {
    if !valid_length(term)
        || collection_command(term)
        || term.chars().any(char::is_control)
        || term.contains(['/', '\\', '@', '?', ':', '。', '／', '：'])
    {
        return false;
    }
    let lower = term.to_ascii_lowercase();
    if lower.split_whitespace().any(|word| {
        word.split('.')
            .skip(1)
            .any(|part| part.starts_with(char::is_alphabetic))
    }) {
        return false;
    }
    !(lower.len() == 12
        && lower.starts_with("bv")
        && lower.bytes().all(|b| b.is_ascii_alphanumeric())
        || ["av", "ss", "ep", "live", "cv"].iter().any(|prefix| {
            lower
                .strip_prefix(prefix)
                .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
        }))
}
