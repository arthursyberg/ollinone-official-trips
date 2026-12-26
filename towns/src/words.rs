//! How names are compared. build.rs writes every name in the list this way,
//! and an address is read the same way, so change it only here.

use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

/// A text without capitals, accents or punctuation, with one space between
/// words: `Saint-Malo` is `saint malo`, and `Xi’an` is `xian`.
pub fn plain(text: &str) -> String {
    let mut plain = String::with_capacity(text.len());
    for letter in text.nfkd().filter(|letter| !is_accent(*letter)).nfc() {
        match letter {
            '\'' | '’' | '‘' | 'ʼ' | 'ʻ' | '`' | '´' | '״' | '׳' => {}
            'ß' => plain.push_str("ss"),
            'æ' | 'Æ' => plain.push_str("ae"),
            'œ' | 'Œ' => plain.push_str("oe"),
            'þ' | 'Þ' => plain.push_str("th"),
            'ø' | 'Ø' => plain.push('o'),
            'đ' | 'Đ' | 'ð' | 'Ð' => plain.push('d'),
            'ł' | 'Ł' => plain.push('l'),
            'ħ' | 'Ħ' => plain.push('h'),
            'ı' => plain.push('i'),
            // Arabic letters that people swap, and the Persian ones for them.
            'ة' => plain.push('ه'),
            'ى' | 'ی' => plain.push('ي'),
            'ک' => plain.push('ك'),
            // The same small letter at the end of a Greek word.
            'ς' => plain.push('σ'),
            // Japanese writes a place's name with the small letter or the large one.
            'ヶ' => plain.push('ケ'),
            _ if letter.is_alphanumeric() || is_combining_mark(letter) => {
                plain.extend(
                    letter
                        .to_lowercase()
                        .map(|small| if small == 'ς' { 'σ' } else { small }),
                );
            }
            _ if !plain.is_empty() && !plain.ends_with(' ') => plain.push(' '),
            _ => {}
        }
    }
    plain.truncate(plain.trim_end().len());
    plain
}

/// The marks on Latin, Greek and Cyrillic letters, and the vowels that Arabic
/// and Hebrew mostly leave out. Other scripts can't do without theirs.
fn is_accent(mark: char) -> bool {
    matches!(mark, '\u{300}'..='\u{36f}' | '\u{610}'..='\u{61a}' | '\u{640}' | '\u{64b}'..='\u{65f}'
        | '\u{670}' | '\u{591}'..='\u{5bd}' | '\u{5bf}'..='\u{5c7}' | '\u{200b}'..='\u{200f}')
}
