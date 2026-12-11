# Story Card

Animated picture books that show a child what happens at the dentist. The children's version of Visual Consent, but a separate app with its own look: a nursery bookshelf, an open book, and cartoon animals drawn in 3D.

| Book | Animal | Procedure |
|---|---|---|
| Hattie's Shiny Helmet | hippo | Hall crown |
| Rosie's Tooth Raincoats | rabbit | Fissure sealants |
| Charlie Mends a Tooth | crocodile | Filling |
| Tilly's Tooth Paint | tiger | Fluoride varnish |
| Kiki and the Happy Air | koala | Inhalation sedation |
| Penny's Special Sleep | panda | Treatment under general anaesthetic |

There are two shelves. **Under 9** holds the storybooks above. **9 to 12** holds a plainer guide to each of the same six procedures: second person, proper terms explained once, a heading on every page, "good to know" boxes and three questions to ask at the end. The guides reuse the storybooks' pictures, drawn without faces on the teeth, sugar bugs or the nightcap.

Olive the owl is the dental team in every book. Bruno the bear is the anaesthetist ("the sleep doctor") in the general anaesthetic book.

## How it is put together

- `src/engine.js` draws everything: toon materials with an ink outline, the animal builder, the cartoon tooth (with its hole, grooves, sealant, filling and crown), the tools and the sparkles. Each picture is a pure function of time, so any page can be drawn at any moment.
- `src/stories.js` holds the books: the words, the "can you...?" prompts, the grown-ups notes and one `act(S, t)` per page that poses the picture.
- `src/ui.js` is the bookshelf, the reader, page turning, read-aloud and the grown-ups sheet. `src/app.css` is the look.
- `vendor/` holds three.js r149 and the two fonts (Fredoka for titles, Andika for the story), with their licences.
- `python3 story-card/tools/build.py` writes `index.html`, one file of about 800 KB with everything inlined. Edit `src/`, rebuild, commit both. Add `--artifact out.html` for the Claude artifact copy.

Nothing is saved or sent anywhere. There are no boxes to type in.

## Wording rules

- Short sentences in words a child knows. Say what they will feel and taste, honestly (a little pinch, a sour taste, a tight squeeze).
- Friendly names: sugar bugs, tooth helmet, tooth raincoat, tooth shampoo, sleepy jelly and sleepy juice, magic blue torch, cotton pillows, Slurpy the straw, Buzzy the tooth cleaner, happy air.
- Every operative book shows the hand-up stop signal or says it does not hurt, whichever is true.
- No needle or blood is drawn.
- General anaesthetic is a "special sleep", never "put to sleep", and the story says it is not like sleeping at night and that the sleep doctor wakes her up. Fasting times are left to the hospital. The mask page, the hand page and the tooth-out pages can each be unticked.
- A Hall crown needs separators: the story shows the bands being worked down through the contacts, then lifted out a few days later, before the crown is tried in. Those two pages and the numbing pages (filling) are on by default; the grown-ups sheet can untick them.
- Fluoride varnish aftercare follows the Childsmile leaflet (soft food for the rest of the day, no fluoride drops or tablets for two days).

## Tests

`tests/smoke.js` opens the app under the site content security policy, draws every page of every book at several moments with and without the optional pages, and checks that nothing is stored.
