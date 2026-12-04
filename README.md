# Shattered Coast (proof of concept)

A 3v3 hero shooter that runs in a browser tab: six heroes, two modes, bots, keyboard and mouse or controller.

**Play:** https://test-hero-shooter.web.app  ·  **Trailer:** [`docs/media/trailer.mp4`](docs/media/trailer.mp4)

![The six heroes](docs/media/shot-heroes.jpg)
![First-person view of each hero in the practice range](docs/media/shot-first-person-all.jpg)
![A fight on the control point](docs/media/trailer-still-3-clash.jpg)
![Beacon Yard](docs/media/shot-arena-1.jpg)

## Where to read

| For | Read |
|---|---|
| Trying the game and what to check | [`docs/PLAYTEST.md`](docs/PLAYTEST.md) |
| How three people and their agents work on it together | [`docs/howto/collaboration.md`](docs/howto/collaboration.md) |
| Adding a hero, an ability or art | [`docs/howto/`](docs/howto) |
| What was built, what was learned, and how to start the real project | [`docs/HANDOVER.md`](docs/HANDOVER.md) |
| Where code lives | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) |
| Rules for agents | [`CLAUDE.md`](CLAUDE.md) |

## Running it

```
npm install
npm run dev      # server on :8080, game on http://localhost:5173
npm run verify   # every check
```
