This module is free. Wanna do a cool thing?

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/W7W01A1ZN1)

---

#### Note: If you're looking for a version that works in v13 this is the one:

```
https://github.com/mordachai/investigation-board/releases/download/v4.10.1/module.json
```

---

# Investigation Board

![Foundry v14](https://img.shields.io/badge/foundry-v14-blue?style=for-the-badge) ![Github All Releases](https://img.shields.io/github/downloads/mordachai/investigation-board/total.svg?style=for-the-badge) ![GitHub Release](https://img.shields.io/github/v/release/mordachai/investigation-board?display_name=tag&style=for-the-badge&label=Current%20version&cacheSeconds=60&v=6.0.0)

A Foundry VTT module that lets everyone create, edit and move notes on the scene, tie them together with yarn, and lets the GM run the whole mystery from a journal. A must-have for investigative games like City of Mist, Call of Cthulhu, and all your conspiracy adventures.

## NEW >> The Board Has Its Own Toolbar

Notes no longer live in the Drawing Tools. They have their own **Investigation Board** group in the scene controls (magnifying glass icon): drawing tools can't grab notes, and the board can't grab drawings.

- **Players no longer need "Use Drawing Tools".** Everyone gets the Investigation Board toolbar. If you granted that permission only for this module, you can remove it in *Configure Permissions*.
- Players' new notes are created by the GM's client, so **a GM must be online** for players to create notes (editing already worked this way).
- **Delete** key, **Copy / Paste** (Ctrl+C / Ctrl+V) and **Undo** (Ctrl+Z) work on notes, for players too. Cut (Ctrl+X) is GM-only.
- **Audio and Video notes are separate buttons**: *Create Audio Note* (cassette) and *Create Video Note* (VHS).
- The **Placeables sidebar** has its own board tab listing only notes: select, Hide/Show, Lock and Delete work there.

## NEW >> Lists

A to-do list for the board: **Create List** in the toolbar (or *Convert to… → List* on a pin).

- Give it a **title** and write **one item per line**. Pick a style: **Bullets**, **Boxes** or **Numbered** (numbers are automatic).
- **Click an item on the board to tick it off**, no need to open the list: boxes get a check, bullets and numbers get a line through. Hovering an item highlights it. Everyone sees it at once.
- Edit the items whenever you like: ticked items stay ticked.
- Long lists shrink to fit the page.

## NEW >> Maps: Reveal a Scene Region by Region

Case Files now has a **Maps** tab. Instead of making the players explore with token vision, you uncover the map one area at a time.

- **Drop a Scene** on the Maps tab. Its map regions get covered by a **Veil** until you reveal them: *Faint* (blurred, faded map), *Black*, or *None*. The rest of the scene stays visible. Tweak the look with the sliders. You see the veil in diagonal stripes with the map clear between them; set their opacity, or switch them off for a faint full veil, in the veil look panel (GM view only).
- **Add regions** with the *Add region* button: it opens Foundry's region tools with the rectangle picked, so you just drag one out (switch to another shape if you like). Click it again for each new region. Regions drawn that way join the map and get a row in the Maps tab: **click its toggle to reveal it** to the players. *Reveal all / Veil all* works for the whole scene.
- **Your other regions stay out**: traps, teleports or sounds are never listed or revealed. To use regions the scene already has, open **List regions**: every region shows as a tag; click a tag's coloured dot to put it on the map (or *All*), click its name to select that region on the canvas.
- **Illustrations**: click or drop an image on a region's thumbnail. Whoever sees the region sees the picture painted over that area (videos loop too).
- **Alternate Maps**: a second version of a map that only some players see, the **Seers**. A haunted manor seen through a medium's eyes, a hacker's overlay of the building, the dream version of the town.
  - Make one with **+**, give it an image on each scene that uses it.
  - Turn players on as seers, or drop an Item as the **Key item**: anyone whose character carries an item with that name sees it. Works in any system.
  - A region can be **seen first by** an alternate map's seers before everyone else.
  - **Show to everyone** switches the whole table to the alternate map, with a scene transition (fade by default; pick any of Foundry's transitions).
  - **Preview** an alternate map yourself, or **view as players**, without changing anything for them.
- **Journal controls**: drag a scene's name from the Maps tab into a journal page to get a **Map** control (reveal all, switch the map for everyone). Drag a region row to get a **Reveal** control for that region.

> The veil hides the map on screen. It is not a secret: the scene image still reaches every player's computer.

## NEW >> Macros (and Macro Button)

Turn your clues and regions into macros with one click, ready for the hotbar.

- **Clues tab → Make macros**: one macro per clue, cycling its discovery like the icon in the journal, plus an **Activate: \<Scene\>** macro for each location. The code icon on a group makes macros for that group only.
- **Maps tab → Make macros**: one macro per region (reveal / veil) and a **Reveal all: \<Scene\>** per map. The code icon on a scene makes that scene's macros only.
- They go in a **Case Files Macros** folder, sorted by group and by scene, with the clue's picture as their icon.
- **Run it again any time**: macros are updated in place, never duplicated, and the ones whose clue or region is gone are deleted.

Pairs with **[Macro Button](https://github.com/mordachai/macro-button)** (recommended): drop the macros on the scene as buttons and reveal clues, move the party or uncover rooms right from the map.

Every macro does exactly what clicking the journal control does. In your own macros:

```js
investigationBoard.controls.press("@Clue[Actor.abc123]{The Butler}", "reveal");
investigationBoard.caseFiles.macros();   // same as "Make macros" in the Clues tab
investigationBoard.maps.macros();        // same as "Make macros" in the Maps tab
```

## NEW >> Picture Previews in Journal Controls

Hover the icon of a clue link (or the photo of a photo clue) to see its picture: the actor's portrait, the item, the **full scene background** for a location, a region's illustration. Players who can read the page only get previews of what they already discovered.

## NEW >> Adventures Carry Your Case

Exporting an **Adventure compendium** now also stores its Case Files clues, its alternate maps and the Case Files macros its Macro Buttons use. Import the adventure and the case is ready: clues in Case Files, maps on their scenes, buttons working.

Seers are not stored (they are users of your world), and image files never travel inside an adventure: keep alternate maps, illustrations and handouts somewhere the importing server can reach, like your adventure module's own folder.

## Clue Journal (GM) >> [Check YouTube Video](https://youtu.be/67_GnZ-NBzs)

[<img width="900" alt="Clue Journal video" src="https://img.youtube.com/vi/67_GnZ-NBzs/maxresdefault.jpg" />](https://youtu.be/67_GnZ-NBzs)

Run your mystery from a journal. Write your case notes as usual and drop your clues right into the text. Clues come from **Case Files**, the GM-only folder (Investigation Board toolbar) where you drop the Actors, Items, Scenes, journal pages and sounds your players can find.

- **Drop** a Case Files entry into a journal text page while editing it. It becomes a clue: a small link, or a photo with the text wrapping around it.
  - **Alt + drop** gives the other form (see the *Drop Clues as Photos* setting).
  - **Shift + drop** a scene to make an **Activate** button that moves the party there.
  - **Right-click** a clue to switch it between photo and link, or to remove it.
- **Click the small icon** to reveal the clue: red = hidden, orange = partly discovered (actors, name stays "???"), green = discovered. Its notes appear on the board for the players.
- **Click the name** to jump to its notes on the board. **Double-click** to open it.
- **Image button = Show to Players**: shows the clue's image to everyone, like Foundry's "Show Players". A hidden clue is revealed at the same time.
- **Image pages**: drop clues on a map or a photo to place them as small markers. Drag a marker by its name to move it.
- Players who can see the page see the clues but can't use them. Players who can't see it only see a black bar where each clue is.
- **Notes made before their clue was in Case Files**: drag the Case Files entry onto the note to join them, or right-click the note → **Add to Case Files**. If an entry shows the same picture, the menu offers it first, so the same asset isn't added twice. The note then reveals and hides with its clue.

## Move & Resize Pins

**SHIFT + LEFT MOUSE BUTTON DRAG** = Move pin  //  **ALT + LEFT MOUSE BUTTON DRAG** = Resize pin

<img width="714" alt="Moving and resizing pins" src="https://github.com/user-attachments/assets/47031bf9-d147-48ae-90a8-263f1aa1d5f1" />

"Reset Pin" is in the right-click menu.

## Sci-Fi Board Theme + Circuit Connections

Running a cyberpunk, sci-fi horror, or hacking-heavy game? Switch the whole board to the **Sci-Fi (Holo)** theme in *Configure Appearance*: holographic note backgrounds, terminal/hologram/dataslate doc styles, and matching pins and stamps.

<img width="900" alt="Sci-Fi board theme" src="https://github.com/user-attachments/assets/5d78e7f3-c9ca-4aba-8894-f42035a21a2c" />

Pairs with the **Circuit** connection style: each note gets 4 anchor points (top/right/bottom/left) instead of a single pin, and connections route as glowing PCB-style traces with clean 90° bends. Drag from any anchor to any anchor on another note, and Shift+click a line to grab and rewire either end.

## Batch Edit Connections

The **Batch Edit** button in the Investigation Board toolbar opens a panel to change pins and connection colors on many notes at once.

<img width="900" alt="Batch Edit panel" src="https://github.com/user-attachments/assets/3db14754-1884-48dd-87ac-6de9434c9c3f" />

## Stamp Overlays

Right-click a note → **Stamp** → pick one: CLASSIFIED, EVIDENCE, DECEASED, MISSING, REDACTED... It lands on Photos, Handouts, Index Cards and Document notes. Point the stamp folder (in *Configure Appearance*) at your own white .webp images with transparency, and pick their color there too.

<img width="900" alt="Stamps on notes" src="https://github.com/user-attachments/assets/48162afa-0e73-424b-b49c-8140e9b27beb" />

## Video Notes >> [Check YouTube Video](https://youtu.be/Lvu1c6NTcsU)

Pick the format of your footage for better immersion: CCTV, CRT 4:3, Flat screen 16:9, Film projector and even Cellphone portrait. Add effects (film grain, tracking glitches, rolling shutter, the lo-fi Tape Effect on the sound) and a running **timestamp**, so you can add the *when* to the *who* and *how* of your mysteries! The GM can **Open for All** and play it in sync for the whole table.

[<img width="900" alt="Video Notes" src="https://github.com/user-attachments/assets/0f636b1c-8eda-489a-8074-0becf0927e42" />](https://youtu.be/Lvu1c6NTcsU)

*My old high school principal, good times...*

---

## Installation

In Foundry VTT, go to the Add-on Modules tab, search for "investigation board" and click Install.

Or click Install Module and paste this manifest URL:

```
https://github.com/mordachai/investigation-board/releases/latest/download/module.json
```

Then enable the module in your world under Manage Modules.

## Compatibility

- **Foundry VTT v14**
- For Foundry v13.x, use the v13 version linked at the top of this page
- For Foundry v12.x, please use module version 1.3.2 (has a lot less features)
