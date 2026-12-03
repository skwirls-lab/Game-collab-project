# Owner inputs

The build reads this file during preflight (see `INSTRUCTIONS.md`, section 3). Only section 1 needs filling in; the fiction in section 2 is invented for this test and is ready to use.

## 1. Cloud

None of these values is secret. They come from the setup commands in `INSTRUCTIONS.md`, section 6.

| Input | Value | If blank |
|---|---|---|
| Firebase / Google Cloud project ID | `test-hero-shooter` | deploy steps are skipped and reported |
| Server region (nearest the players, for example `us-central1`, `us-east1`, `us-west1`, `europe-west1`) | `us-east1` | `us-central1` |
| Workload identity provider (`projects/…/providers/github-repo`) | `projects/1067115184059/locations/global/workloadIdentityPools/github/providers/github-repo` | deploy steps are skipped and reported |
| Deploy service account (`game-deployer@….iam.gserviceaccount.com`) | `game-deployer@test-hero-shooter.iam.gserviceaccount.com` | deploy steps are skipped and reported |
| Budget alerts at $1 and $5 created? (yes/no) | | reminder is repeated in the final report |

## 2. Fiction brief (invented for this test)

### The world: the Shattered Coast

When the moon cracked, glowing shards of moonstone called **Lumen** rained onto the harbour city of Brightwater. Lumen powers everything now: lamps, engines, and the strange gear its people build. Rival crews race to claim each new shard-fall, and the biggest one yet has just landed in the old lighthouse dockyard.

Tone: bright, adventurous, comic-book. Rivalry, not grimness.

### The two sides

| | Name | Who they are | Main colour | Accent colour |
|---|---|---|---|---|
| Team A | **Tidewardens** | The harbour's lamplighters and wardens, who want Lumen kept in common trust | Blue `#2F6BFF` | Cyan `#5CE1FF` |
| Team B | **Emberjacks** | Salvagers and forge-crews, who believe Lumen belongs to whoever hauls it out | Red `#E5352B` | Orange `#FF9A3C` |

Heroes are freelancers and can fight for either side. Team identity shows through outline colour and accents, not through the hero's own palette.

### The arena: Beacon Yard

A dockyard built around a broken lighthouse. The largest Lumen shard sits on the raised loading platform at its centre: the control point. Cranes, cargo stacks and a harbourmaster's gantry give cover and high ground; each crew's boathouse is its spawn room.

### Heroes

| Kit | Role | Hero name | One-line identity | Colours | Look notes |
|---|---|---|---|---|---|
| Bulwark | Tank | **Brakka Stonehull** | A dock foreman who welded a harbour gate into armour | Slate grey `#4A5560`, safety yellow `#FFC83D` | Very broad, short legs, huge shoulder plates made of gate panels, riveted chest, hard-hat helm, chunky wrist cannon |
| Skirmisher | Damage | **Pip Quickwater** | The fastest courier in Brightwater, now running jobs with a carbine | Navy `#22305C`, white, red scarf `#E8423B` | Lean and long-legged, trailing scarf, satchel on the hip, goggles pushed up, compact carbine |
| Mender | Support | **Odalys Wren** | A lighthouse medic who bottles Lumen light to heal | Mint `#7FE3C0`, cream `#F4EBD6`, brass | Slight build, long coat, glowing lantern pack on the back, lantern-headed launcher |
| Ravager | Tank | **Korrin Maul** | A shipbreaker who fights with the gauntlets he used to tear hulls apart | Crimson `#B3262E`, bone `#E9DFC9` | Top-heavy, hunched, enormous gauntlets, bare forearms banded with iron, shark-jaw shoulder guard |
| Longshot | Damage | **Sable Finch** | The harbour lookout who never misses what she watches | Plum `#5B2A6E`, brass `#C9A24B` | Tall and narrow, long caped coat, brimmed hat, a rifle built from a brass spyglass |
| Hexer | Support | **Thistle Marrow** | A shard-singer who tunes Lumen with her voice | Magenta `#D63FA6`, deep teal `#12494F` | Light build, layered robes, a floating crystal tuning fork that orbits one hand, chime ornaments |

### Ability names

| Kit | Primary | Ability 1 | Ability 2 | Ultimate |
|---|---|---|---|---|
| Brakka (Bulwark) | Rivet Cannon | Harbour Gate | Dig In | Safe Harbour |
| Pip (Skirmisher) | Courier Carbine | Shortcut | Special Delivery | Rush Hour |
| Odalys (Mender) | Lantern Bolt | Flare Up | Glass Coat | Guiding Light |
| Korrin (Ravager) | Breaker Fists | Cannonball | Catch Breath | Hull Breaker |
| Sable (Longshot) | Longglass | Updraft | Snag Buoy | Horizon Line |
| Thistle (Hexer) | Shard Song | Hum | Discord | Crescendo |

The kit behind each name is defined in the PRD, section 3.5, and `INSTRUCTIONS.md`, section 5.7.

## 3. Art

No family-made art is used in this test. Every art slot is filled with a generated placeholder.
