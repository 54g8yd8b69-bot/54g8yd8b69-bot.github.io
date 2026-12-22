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
| Freya's First Visit | fox | First visit and check-up |
| Pip Sits Still | dog | X-rays (small films and the panoramic machine) |
| Leo's Sleepy Tooth | lion | Local anaesthetic on its own |
| Milo's Tooth Comes Out | monkey | Extraction with local anaesthetic |
| Coco's Wobbly Tooth | cat | Splint for an injured front tooth |
| Maisie's Deep-Down Clean | mouse | Pulp treatment on a baby tooth |
| Percy's Penguin Spot | penguin | Silver diamine fluoride |
| Polly's Squishy Mould | pig | Impressions and scans |
| Fergus and the Tooth Trampoline | frog | Rubber dam |

There are two shelves. **Under 9** holds the storybooks above. **9 to 12** holds a plainer guide to each of the same six procedures: second person, proper terms explained once, a heading on every page, "good to know" boxes and three questions to ask at the end. The guides reuse the storybooks' pictures, drawn without faces on the teeth, sugar bugs or the nightcap.

The 9 to 12 guides also have **cut-away chapters** in the style of the adult explainers in Visual Consent: a section through three back teeth showing enamel, dentine, nerve, gum and jaw bone, with labels on leader lines. They show decay spreading, a filling, a crown seating on its cement, pulp treatment, a sealed groove, silver diamine fluoride, an extraction and where local anaesthetic works. That shelf is drawn with smooth shading on a dark teal stage, and has a play/pause button and a slider instead of "Watch again". The section is painted on a canvas in `CutSet` (engine.js) and redrawn only when its inputs change.

Olive the owl is the dental team in every book. Bruno the bear is the anaesthetist ("the sleep doctor") in the general anaesthetic book.

## Besides the books

- **Today's plan**: pick the steps of this visit in order, then show them as a now-and-next row that is ticked off as you go. Steps link to their story. Nothing is saved; the plan lasts until the page is closed.
- **Practice corner**: balloon breathing (in for 4, out for 5, five times), counting along to 5, 10 or 20, and a stop hand to rehearse the stop signal.
- **Send-home code**: the grown-ups sheet of each book shows a QR code for `https://notile.co.uk/story-card/#<book>`. Families can only open it if Story Card is exempt from the site login.

## How it is put together

- `src/engine.js` draws everything: toon materials with an ink outline, the animal builder, the cartoon tooth (with its hole, grooves, sealant, filling and crown), the tools and the sparkles. Each picture is a pure function of time, so any page can be drawn at any moment.
- `src/stories.js` holds the books: the words, the "can you...?" prompts, the grown-ups notes and one `act(S, t)` per page that poses the picture.
- `src/ui.js` is the bookshelf, the reader, page turning, read-aloud and the grown-ups sheet. `src/app.css` is the look.
- `vendor/` holds three.js r149, the QR code generator and the two fonts (Fredoka for titles, Andika for the story), with their licences.
- `python3 story-card/tools/build.py` writes `index.html`, one file of about 800 KB with everything inlined. Edit `src/`, rebuild, commit both. Add `--artifact out.html` for the Claude artifact copy.

Nothing is saved or sent anywhere. There are no boxes to type in.

## Wording rules

- Short sentences in words a child knows. Say what they will feel and taste, honestly (a little pinch, a sour taste, a tight squeeze).
- Friendly names: sugar bugs, tooth helmet, tooth raincoat, tooth shampoo, sleepy jelly and sleepy juice, magic blue torch, cotton pillows, Slurpy the straw, Buzzy the tooth cleaner, happy air.
- Every operative book shows the hand-up stop signal or says it does not hurt, whichever is true.
- No needle or blood is drawn.
- More friendly names: tooth brace (splint), tooth trampoline (rubber dam), special drops (silver diamine fluoride), squishy mould (impression). The splint story gives no number of weeks, because that depends on the injury. The silver diamine fluoride story says plainly that the spot turns black and stays black.
- General anaesthetic is a "special sleep", never "put to sleep", and the story says it is not like sleeping at night and that the sleep doctor wakes her up. Fasting times are left to the hospital. The mask page, the hand page and the tooth-out pages can each be unticked.
- A Hall crown needs separators: the story shows the bands being worked down through the contacts, then lifted out a few days later, before the crown is tried in. Those two pages and the numbing pages (filling) are on by default; the grown-ups sheet can untick them.
- Fluoride varnish aftercare follows the Childsmile leaflet (soft food for the rest of the day, no fluoride drops or tablets for two days).

## Tests

`tests/smoke.js` opens the app under the site content security policy, draws every page of every book at several moments with and without the optional pages, and checks that nothing is stored.
