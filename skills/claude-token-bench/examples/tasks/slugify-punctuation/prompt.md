`slugify` in `slugify.js` leaves punctuation and extra spaces in its output.
Fix it so that any run of characters other than a-z and 0-9 becomes a single `-`,
with no `-` at the start or end. For example, `"  Hello,   World!  "` gives `"hello-world"`.
Run `node --test` before you finish.
