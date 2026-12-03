# How to add your own art

The game has picture slots: places where it shows an image file. In this proof of concept every slot holds a placeholder that the game drew of itself. To use your own drawing, replace the file. No code changes.

## The slots

All files are PNG and live in `assets/art/`.

| File | Size | Where it shows |
|---|---|---|
| `portrait-<hero>.png` | 512 × 512 | Hero select cards, scoreboard |
| `icon-<hero>-0.png`, `icon-<hero>-1.png` | 128 × 128 | The two ability tiles on the HUD and in hero select |
| `icon-<hero>-2.png` | 128 × 128 | The ultimate tile |
| `emblem-a.png`, `emblem-b.png` | 256 × 256, transparent background | Team headers, the objective bar, the floor of each spawn room |
| `poster-1.png` to `poster-4.png` | 512 × 768 | Posters on the arena walls |

`<hero>` is the hero's id: `bulwark`, `skirmisher`, `mender`, `ravager`, `longshot` or `hexer`.

## Replacing a picture

1. Draw or scan your picture and save it as a PNG. Any size with the same shape (square, or 2:3 for posters) works; the sizes above are what the placeholders use.
2. Give it the slot's file name and put it in `assets/art/`, over the placeholder.
3. Run `npm run dev` and look: portraits and icons are in hero select, emblems in the lobby, posters on the yard's long walls.
4. Commit the file. The next deploy shows it to everyone.

A photo of a pencil drawing works well. Bold outlines and flat colours match the game's look best.

## If a picture is missing

A slot whose file is missing shows the built-in fallback (a drawn glyph or a blank frame) and the game carries on. `npm run test:int` lists any slot without a file.

## Getting the placeholders back

`npm run art` redraws every placeholder into `assets/art/`. It overwrites the whole folder, so run it only when you want the placeholders back, and use `git checkout assets/art/<file>` afterwards to restore any drawing you want to keep.

## Adding more posters

Posters cycle through `poster-1.png` to `poster-4.png`. To add a fifth, add the file, raise `POSTER_SLOTS` in `packages/client/src/render/arena.ts`, and add the name to the list in `packages/headless/src/art.int.test.ts`.
