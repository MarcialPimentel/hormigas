# Flowers from Packet Patch

_2026-12-24. Source: Packet Patch, Marz's own game (`MarcialPimentel/packet-patch`), commit `e52e8cd8e6fc40fcf01008e0eb63b299bf5a8112`._

The first art shared between two of Marz's games. The same plants grow in both: these come out of Packet Patch's own model code and data, not a redraw.

**In the game:** Pinstripe Tulip, Humbug Daisy, Bullseye Pansy, Hula Sunflower and Pepperbell in clumps, and Peacock Anemone as the rare one. They grow among the daisies in the Whole Yard's Old Garden and the 3D Patch's meadow, and two stand over the 3D nest.

**Left out on purpose:** Freckle Poppy. It's red and spotted, and a red poppy means an aphid herd here.

![The daisy in its five colours, then the six from Packet Patch](row.jpg)

Before and after on the maps: `docs/progress/2026-12-24-packet-patch-flowers/`.

## Files

| File | What it is |
|---|---|
| `plants.json` | The commit, which plants, and how much of each shape is kept |
| `export.mjs` | Grows the plants with Packet Patch's code and writes the two files below |
| `client/src/components/three/packet-flowers.json` | The shapes and plain colours |
| `client/src/components/three/packet-flowers.webp` | The petal prints, all on one sheet |
| `client/src/components/three/packetFlowers.ts` | Draws them |
| `client/src/components/three/flower-mix.json` | How many, how big, clump size, spacing, the rare one's odds |
| `client/src/components/three/flowerMix.ts` | Decides which flower grows where |

## What was simplified

Packet Patch's plants are made to be seen close up. Every piece there is a grid of points, and we keep only some rows and columns (`keep` in `plants.json`). Nothing is moved, so the outline, the number of petals and heads, and the colours are Packet Patch's.

| Plant | Triangles there | Here |
|---|---|---|
| Pinstripe Tulip | 4,812 | 421 |
| Humbug Daisy | 8,508 | 399 |
| Bullseye Pansy | 4,944 | 399 |
| Hula Sunflower | 5,608 | 238 |
| Pepperbell | 7,088 | 522 |
| Peacock Anemone | 7,152 | 566 |

The garden daisy is 373.

- **Dropped:** the hair-thin stalks under the pollen, the wind, and opening from a bud (they're exported in full bloom).
- **The petal prints** (stripes, rings, speckles) are Packet Patch's own drawings, put on one 512 x 256 sheet with a dark edge added.
- **Drawn like Hormigas:** toon bands and the dark ink line. Stems, hearts and bells get the outline shell. Petals and leaves are thin sheets, so their line is printed on the edge. They're evenly lit, like the aphids' poppy, so the markings keep their colour.

## Update a plant, or add another

Needs `npm install` here and the `packet-patch` folder beside this repo's folder. It's only read, never changed.

1. In `plants.json`, set `commit` to the Packet Patch commit you want, and add the plant's id (from its `src/data/plants.json`) to `plants`.
2. Run `node art/packet-patch/flowers/export.mjs`. Pass the path to `packet-patch` if it's somewhere else, and set `CHROME_PATH` if Playwright has no browser of its own. It prints each plant's triangles, and stops with a message if Packet Patch's shapes no longer fit the `keep` rules.
3. Add the id to `common` or `rare` in `flower-mix.json`.
4. Run `npm test -w client`, then look at it in `/?test`: **Models > Flowers** names every one, and **Old Garden** shows them growing.
5. Update the table above.

## Do the same with another game

What made this work, for the next pair of games:

- Take the art from the other game's own code or source files at a commit you write down, with a script that can be run again.
- Keep the shapes and colours, and redraw only the finish (light and outline) in the look of the game it's visiting.
- Check first what each thing already means in the game it's visiting (the poppy).
- Keep the total count the same: visitors take some of the places, they don't add more.
