# Investigation Board

![Foundry v14](https://img.shields.io/badge/foundry-v14-blue?style=for-the-badge) ![Github All Releases](https://img.shields.io/github/downloads/mordachai/investigation-board/total.svg?style=for-the-badge) ![GitHub Release](https://img.shields.io/github/v/release/mordachai/investigation-board?display_name=tag&style=for-the-badge&label=Current%20version&cacheSeconds=60&v=6.0.1)

**Pin it. Tie it with yarn. Solve it together.** A shared clue board for Foundry VTT: everyone at the table creates, moves and connects notes on the scene, while the GM decides what the players have found. Made for City of Mist, Call of Cthulhu and every conspiracy you run.

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/W7W01A1ZN1)

## Watch: Build a Case from Scratch

**Part 1: Setting up the investigation.** Reveal the map room by room with regions (no token vision or walls), track clues in Case Files and mark them found, then build the board with notes, photos and yarn.

[<img width="900" alt="Part 1: Setting up an investigation" src="https://raw.githubusercontent.com/mordachai/investigation-board/main/.github/readme/video-part-1.webp" />](https://youtu.be/ndYf-srGVl0)

**Part 2: Three ways to run it.** Clue and region buttons on a journal image, controls inside your journal text, and one-click macros for the hotbar or for map buttons with Macro Button.

[<img width="900" alt="Part 2: Three ways to run the investigation" src="https://raw.githubusercontent.com/mordachai/investigation-board/main/.github/readme/video-part-2.webp" />](https://youtu.be/6F_LjsjWrV8)

> English audio plays by default for English-language viewers. If you hear Portuguese, open ⚙ **Settings → Audio track → English**.

## Eight Notes, Three Boards

**Sticky** · **Photo** · **Index card** · **Handout** · **Document** · **List** · **Audio** · **Video**, plus standalone **pins**. The compendium *Investigation Board Scenes* ships three ready boards.

**Corkboard** (Classic theme)

<img width="900" alt="All notes on the Corkboard scene" src="https://raw.githubusercontent.com/mordachai/investigation-board/main/.github/readme/board-corkboard.webp" />

**Detective's Office** (Classic theme)

<img width="900" alt="All notes on the Detective's Office scene" src="https://raw.githubusercontent.com/mordachai/investigation-board/main/.github/readme/board-office.webp" />

**Holo Grid** (Sci-Fi theme, Circuit connections, neon stamps)

<img width="900" alt="All notes on the Holo Grid scene with the Sci-Fi theme" src="https://github.com/user-attachments/assets/97b64696-de5b-4009-bee1-68f753f0340e" />

## Quick Start

1. Open the **Investigation Board** toolbar (magnifying glass) and click a note type.
2. **Connect**: click a note's pin, then another note's pin. Right-click empty canvas while connecting to create a new linked note there.
3. **Drag anything in**: Actors, Items, Scenes, journal pages, sounds, image files, or paste an image (Ctrl+V).
4. **Right-click a note**: stamps, hide/reveal, frame swap, open the linked document.
5. **GM**: open **Case Files** to decide what players have discovered, and reveal maps region by region.

**Shift + drag** a pin to move it · **Alt + drag** to resize it · **Delete**, **Ctrl+C / V**, **Ctrl+Z** work for everyone · **Esc** cancels a connection.

## What's Inside

- **Case Files** (GM): every clue in one window. Hidden, partly found (actor name stays "???") or found; the notes show up for players on cue.
- **Journal clue controls**: drop a clue into your journal and reveal it, show it to players or move the party from the text.
- **Scene Regions**: a veil over the scene, lifted one region at a time.
- **[Alternate Scenes](#alternate-scenes)**: show different versions of the same location to different players.
- **Macros**: one click turns clues and regions into hotbar macros. Pairs with [Macro Button](https://github.com/mordachai/macro-button).
- **Video notes**: CCTV, CRT, projector or phone footage with grain, glitches and a running timestamp, played in sync for all. [Watch](https://youtu.be/Lvu1c6NTcsU)
- **Lists**: tick items off right on the board.
- **Sci-Fi theme**: holo notes, terminal docs, glowing circuit connections and neon stamps (Encrypted, Flatlined, Logged, Signal Lost, Expunged, Target).
- **Adventures**: export an Adventure and its Case Files, alternate maps and macros go with it.

### Alternate Scenes

**Watch how to set up Alternate Scenes.** Add a different map for the same location, then choose who can see it by selecting players or assigning a key item. Preview the alternate map as the GM and show it to everyone when the time is right.

[<img width="900" alt="Watch the Alternate Scenes tutorial" src=".github/readme/video-alternate-scenes.webp" />](https://youtu.be/dJXCElLcG0E)

## Settings

| Setting | What it does |
| --- | --- |
| **Configure Appearance** | Board theme (Classic or Sci-Fi), font and size, default note and ink colors, pin set (or no pins), stamp color and folder, connection width and style (yarn or circuit). Players can set their own colors. |
| **Configure Note Defaults** (GM) | Default size and placeholder text of each note type. |
| **Player Permissions** (GM) | Optional: let players browse or upload files. The board itself needs no permission. |
| **Automatic Scale per Scene** | Sizes notes to the map's width. With it on, *Scene Scale* is a multiplier; off, a fixed scale. |
| **Show Selection Controls** | Selection box and rotate handle on selected notes. **Allow Scaling** adds the resize handle. |
| **Drop Clues as Photos** | Clues dropped into a journal become small photos instead of links. Alt + drop does the other. |
| **Character Name Key** | Where photo notes read an actor's name, e.g. `prototypeToken.name` or `system.alias`. |

## Install

Search **Investigation Board** in Foundry's *Add-on Modules*, or paste this manifest:

```
https://github.com/mordachai/investigation-board/releases/latest/download/module.json
```

Foundry **v14**. For v13 use [this manifest](https://github.com/mordachai/investigation-board/releases/download/v4.10.1/module.json); for v12, version 1.3.2.

> A GM must be online for players to create and edit notes.
