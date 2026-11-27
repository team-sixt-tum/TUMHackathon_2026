# Story: GTA x SIXT "Last Minute Rental" (Act 1, about 2:30)

Renting a car takes 8 seconds. The rental is the gameplay: drive through the gate and the contract is signed.

Legend: **Player** = what the player does. **NPC / System** = what characters and the game do in response.

## Scene 1: Wake up (0:00 to 0:20)

- **Intro:** the game opens in an underground Sixt garage at night.
  - Orange neon strips, dark wet concrete, rain outside.
- **Shots (no input needed):**
  - Rearview mirror.
  - Driver POV down the lane, with a grey SlowRent queue on the right.
  - The center display shows **SIX** with a **1:30 timer**.
- **Player:** takes control in third person once the shots end.
- **System:** the gate is 40 m ahead of the player spawn (`PlayerSpawn`).
- **NPC (Queue Zombies):** stand in the SlowRent queue, holding wait-number tickets. They do not react or attack.

## Scene 2: The gate (0:20 to 1:00)

- **Phone pairing:**
  - **System:** the phone pairs automatically when the player is within about 15 m of the gate or a car.
  - **Player fallback:** taps "Pair" if auto-pair does not happen.
- **Drive-through contract:**
  - **Player:** drives through `RentalGate_Trigger` at any speed above walking pace, in the driving direction.
  - **System:** the trigger fires once and starts the rental timer.
  - **System:** `SlowMo_Zone` (8 m before and after the gate) drops time to 0.3x for about 2 seconds, with a scan plane and orange data particles.
  - **Player edge case:** stopping inside the gate makes **SIX** say "Keep rolling."
- **Confirmation:**
  - **System:** the overlay "Rented. Go." appears with two badges: rental duration and wait time.
  - The overlay fades after 2 seconds and never blocks gameplay.
- **Swipe-to-Rent (P1, optional swap at the garage terminal):**
  - **Player:** swipes right to rent a car, or left to skip. A controller stick replaces the swipe.
  - **System:** a deck of three cards is shown. A match spawns the chosen car at the garage exit.
- **Talk to SIX (anytime):**
  - **Player:** holds a button or says "SIX", or taps a quick reply: "Next", "Different car", "How long left?".
  - **SIX:** replies in at most two sentences. It explains rentals, hands out missions, and comments on driving.
  - Intents covered: different car, how long left, return, repeat.
  - Subtitles are always on.

## Scene 3: The mission (1:00 to 2:30)

- **NPC (Influencer) enters:**
  - Runs in holding a ring-light phone.
  - Says: "My flight leaves in 90 seconds!"
- **Player: starts the mission:**
  - Holds the interact button for half a second. A hold-to-interact ring fills.
  - **System:** the 90-second timer and waypoint start.
- **Player: drives the Influencer to the airport:**
  - Route runs through a neon city with Queue Zombies lining the street.
  - HUD: timer top center, waypoint with distance, one prompt at a time.
- **NPC (Influencer) reacts live:**
  - Panics at drifts.
  - Hypes up at jumps.
  - His mood meter feeds the final reward.
- **NPC (Queue Zombies) block, never attack:**
  - Driving past them gives a combo bonus.
- **Obstacle: crowd blocking one road segment:**
  - **Option A (player):** honks twice to open a lane.
  - **Option B (default):** takes the detour, which costs about 4 seconds.
- **Ramp jump:**
  - **System:** triggers an automatic 10-second clip in 9:16 format, with share buttons.
  - **Player:** may share the clip or ignore it.
- **Arrival:**
  - **Player:** drives into the airport drop-off zone.
  - **System:** closes the rental automatically, scans damage and fuel, and pays rewards.
- **Result card:**
  - Shows "Customer: 0 seconds waited."
  - Streak goes up by one.
  - A car is unlocked.
  - A **SlowRent truck** appears in the mirror as the Act 2 teaser.

## Act 2 outline (teaser, not built in Act 1)

- **NPC (SlowRent Clerk):** polite, passive-aggressive, obsessed with forms. His trucks drop paperwork barriers.
- **SlowRent:** sabotages the garage.
- **Player:** chases through the city.
- **Final idea:** the player rents the next car mid-chase.

## Systems running in the background (P2)

- **Daily streak:** counts consecutive days of play.
  - TODO: open question. Does a missed day reset the streak, or does one freeze per week protect it?
- **Auto-recorded clips:** the ramp-jump clip is recorded automatically (see Scene 3).

## Open items and assumptions

- TODO: the Sixt logo must come from a supplied asset (`PATH TO LOGO FILE`). Use `LOGO_PLACEHOLDER` until then. Public or commercial use needs written permission from Sixt (note it in the README).
- TODO: the car models, stats, and the SIX voice lines beyond the examples above are not defined. Do not invent them.
- TODO: the exact button mapping for hold-to-interact, horn, and talk-to-SIX is not defined.
- TODO: the 1:30 garage timer and 90-second mission timer are fixed values; keep them in the config file.
