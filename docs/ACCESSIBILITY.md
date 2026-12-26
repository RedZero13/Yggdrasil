# Accessibility

We work towards [WCAG 2.2](https://www.w3.org/TR/WCAG22/) level AA. Nobody outside the project has assessed it, and **nobody has yet gone through it with a screen reader**, so this is a record of what's checked and not a claim of conformance.

## What is tested on every push

| What | Where | Criteria |
|---|---|---|
| axe-core's A and AA rules, on every desktop screen, in light, dark, light frame and high contrast | `test/e2e-access.test.js` | 1.1.1, 1.3.1, 1.4.1, 1.4.3, 2.4.2, 2.5.8, 3.1.1, 4.1.2 and others, as far as a program can judge |
| Tabbing through every main screen | `test/e2e-wcag.test.js` | 2.1.1, 2.4.7, 2.4.11 |
| Escape leads out of every panel | `test/e2e-wcag.test.js` | 2.1.2 |
| Text with the wider spacing people may set | `test/e2e-wcag.test.js` | 1.4.12 |
| The largest interface size in a small window | `test/e2e-wcag.test.js` | 1.4.4, 1.4.10 |
| axe-core on every phone screen, light and dark, and double-size text at 320 pixels | `test/phone.test.js` | As above |

## Built in

- Everything that can be dragged can also be moved with a button or a menu entry (2.5.7). Tabs have Move earlier and Move later.
- Motion stops when the system asks for less, or in Settings.
- Nothing depends on colour alone. A high contrast look and a typeface made for low vision are in Settings.
- No sign-in puzzle or memory test. Password fields accept pasting and password managers (3.3.8).
- Live captions for anything a tab plays, in three sizes, at the top or bottom. Dictation into any text field.
- Collections are put in order with buttons.
- Reading mode, read aloud and page zoom work on websites that don't offer them.

## Known gaps

- No pass with VoiceOver, NVDA, Orca or TalkBack.
- Websites are as accessible as their makers left them.
- The interface is in English, Spanish and Hindi only.
