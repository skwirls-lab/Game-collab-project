# Owner inputs

Fill this in before saying "go". The build reads this file during preflight (see `INSTRUCTIONS.md`, section 3). Anything left blank falls back to the default shown and the build continues.

## 1. Cloud

| Input | Value | Default if blank |
|---|---|---|
| Firebase / Google Cloud project ID | | none: deploy steps are skipped and reported |
| Server region (nearest the players, for example `us-central1`, `us-east1`, `us-west1`, `europe-west1`) | | `us-central1` |
| GitHub secret `GCP_SA_KEY` added? (yes/no) | | no: deploy steps are skipped and reported |
| Budget alerts at $1 and $5 created? (yes/no) | | reminder is repeated in the final report |

## 2. Fiction brief

### The world

_Two or three sentences: setting, tone, what the fight is about._

### The two sides

| | Name | Main colour | Accent colour |
|---|---|---|---|
| Team A | | blue | cyan |
| Team B | | red | orange |

### The arena

_Name and one line of flavour for the map (a place in the world)._

### Heroes

Each row maps onto a kit in the PRD (section 3.5). Change "Kit" if a character suits a different one. Colours can be plain words ("deep purple and gold") or hex codes.

| Kit (working name) | Role | Hero name | One-line identity | Colours | Look notes (build, outfit, gear) |
|---|---|---|---|---|---|
| Bulwark | Tank | | | | |
| Skirmisher | Damage | | | | |
| Mender | Support | | | | |
| Ravager | Tank | | | | |
| Longshot | Damage | | | | |
| Hexer | Support | | | | |

### Ability names (optional)

Leave blank to have names proposed during the build. Proposed names are listed in the final report for approval.

| Kit | Primary | Ability 1 | Ability 2 | Ultimate |
|---|---|---|---|---|
| Bulwark | | | | |
| Skirmisher | | | | |
| Mender | | | | |
| Ravager | | | | |
| Longshot | | | | |
| Hexer | | | | |

## 3. Hand-drawn art (optional)

Drop PNG files into `assets/inbox/` at any time. Name them for what they are, for example `portrait-bulwark.png`, `icon-bulwark-ult.png`, `emblem-team-a.png`, `poster-1.png`. Anything present when the presentation phase runs is wired in; slots without a drawing get generated placeholders.
