# Accessibility

Target: WCAG 2.1 level AA. This page says what was checked and what was not. It is not a formal conformance claim.

## Checked by a script

`npm run build && npm run a11y` in `frontend/` runs axe-core on 24 pages, in English and Hindi, at 1280 and 375 pixels wide: 96 views. It also fails when a page scrolls sideways or throws an error. CI runs it on every push. `npm run hindi` lists interface text that has no Hindi.

Axe cannot judge everything. Spots it is unsure about, mostly text on gradients, are counted at the end; `SHOW_UNSURE=1` lists them.

## Built in

- A "Skip to the page" link, visible focus, one `h1` per page, and focus moves to the page when you navigate.
- The map has a text version: the shelter list says the same thing, and shelter names are buttons.
- Colour is never the only sign. Coverage always has numbers next to it.
- Results and errors are announced (`role="status"` and `role="alert"`).
- Motion stops when the system asks for less, and snow has its own switch.
- The page language is set, so a screen reader can use a Hindi voice.

## Slow internet

**Save data** turns off the map, photos and snow. It switches on by itself on 2G or when the phone asks to save data.

`lite.html` is a separate volunteer page with no framework. Compressed sizes:

| | Size |
|---|---:|
| Light volunteer page, everything | about 9 KB |
| Its answer from the server (`GET /lite`), before compression | about 0.8 KB |
| The full app's first script and styles, without fonts or map | about 130 KB |

It shares the offline queue with the full app, so taps without signal are sent later.

## Not checked yet

- **No one has used it with a real screen reader** (TalkBack, NVDA or VoiceOver), and no disabled person has tested it. Do this before real use.
- No test on a real 2G connection. The sizes are measured, the loading time is not.
- The Hindi was not reviewed by a native speaker working in relief.
- The 3D map cannot be used fully by keyboard. The shelter list and the 2D map are the alternatives.
- Technical notes under "How it works on AWS" are in English only.
