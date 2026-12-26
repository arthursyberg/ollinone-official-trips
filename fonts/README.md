# Fonts of the itinerary PDF

The pages have their own, from npm. These are here so that no build or test asks another address for them. Each is the file as its authors publish it, renamed, under the SIL Open Font License 1.1 in `licenses/`, which the About page shows.

- From [google/fonts](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl) at `ba5b6e5`: Figtree, Bowlby One, Noto Emoji, and Noto Sans with its Arabic, Armenian, Bengali, Devanagari, Georgian, Hebrew, Khmer, Tamil and Thai.
- From [notofonts/noto-cjk](https://github.com/notofonts/noto-cjk/tree/Sans2.004/Sans/OTC) at `Sans2.004`: Noto Sans CJK, which has the Chinese, Japanese and Korean forms of each letter.

To add a script, put its font here, name it in `src/itinerary.typ`, and add its copyright to `licenses/Noto.txt`.
