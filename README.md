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

A Foundry VTT module that lets everyone create, edit, and move sticky and photo notes on the scene. A must-have for investigative games like City of Mist, Call of Cthulhu, and all your conspiracy adventures.

## 6.0.0 >> The board has its own toolbar

Notes no longer live in the Drawing Tools. They have their own **Investigation Board** group in the scene controls (magnifying glass icon), with its own layer: drawing tools can't grab notes, and the board can't grab drawings.

- **Players no longer need "Use Drawing Tools".** Everyone gets the Investigation Board toolbar. If you granted that permission only for this module, you can remove it in *Configure Permissions*.
- Players' new notes are created by the GM's client, so **a GM must be online** for players to create notes (editing already worked this way). Players you give "Use Drawing Tools" still create notes directly.
- The **Delete** key deletes any selected note, for everyone, like the right-click Delete.
- **Copy / paste** (Ctrl+C / Ctrl+V) works for players too. Cut (Ctrl+X) is GM-only; for players it copies.
- **Ctrl+Z** on the board undoes note changes; Ctrl+Z in the Drawing Tools no longer touches notes.
- **Audio and video notes are separate**: the toolbar has a *Create Audio Note* (cassette) and a *Create Video Note* (VHS) button, replacing the Media Note with its audio/video switch. Existing media notes keep their mode.
- **Video notes can use the Tape Effect** (Effects tab → Sound, off by default).
- The **Placeables sidebar** has a board tab listing only notes: select, Hide/Show, Lock and Delete work there. The Drawings tab no longer lists notes.

## NEW FEATURE >> Clue Journal (GM) >> [Check YouTube Video](https://youtu.be/67_GnZ-NBzs)

[<img width="900" alt="Clue Journal video" src="https://img.youtube.com/vi/67_GnZ-NBzs/maxresdefault.jpg" />](https://youtu.be/67_GnZ-NBzs)

Run your mystery from a journal. Write your case notes as usual and drop your clues right into the text.

- **Drop** a Case Files entry into a journal text page while editing it. It becomes a clue: a small link, or a photo with the text wrapping around it.
  - **Alt + drop** gives the other form (see the *Drop Clues as Photos* setting below).
  - **Shift + drop** a scene to make an **Activate** button that moves the party there.
  - **Right-click** a clue to switch it between photo and link, or to remove it.
- **Click the small icon** to reveal the clue: green magnifier = hidden, amber = partly discovered (actors), check = discovered. Its notes appear on the board for the players.
- **Click the name** to jump to its notes on the board. **Double-click** to open it.
- **Eye button = Show to Players**: shows the clue's image to everyone, like Foundry's "Show Players". A hidden clue is revealed at the same time (an actor only partly, so the name stays "???"). Locations show the full scene picture.
- **Image pages**: drop clues on a map or a photo to place them as small markers. Drag a marker by its name to move it.
- Players who can see the page see the clues but can't use them. Players who can't see it only see a black bar where each clue is.

## NEW FEATURE >> Case Files (GM)

<img width="862" height="739" alt="image" src="https://github.com/user-attachments/assets/c6d5dd79-ab16-4a7a-8774-58da64f41ecd" />

A GM-only folder for the clues your players can find. Open it with the **Case Files** button in the Investigation Board toolbar.

- **Drop in** Actors, Items, Scenes, Journals, journal pages, playlist sounds or whole Folders.
- **Organize** them in groups, with private GM comments.
- **Drag** an entry onto the board to make a note.
- **Reveal** it with one click on its icon when the players find it: its notes appear for them (archive = hidden, check = discovered). Actors cycle through three states: hidden, **partially discovered** (face only, name shows "???") and **fully discovered**. The same icons sit next to each document in the sidebars and next to each page in a journal, and work the same way; a journal's `n/m` badge reveals all its pages at once. Right-click in the sidebar works too.
- **Revealed journal pages** also show up in the players' Journal sidebar, and the note's **Open** item opens them. Only the revealed pages are visible, not the rest of the journal.
- **Show to Players** with the eye button on an entry (actors, items, scenes and images).
- **Reset** hides everything again, ready for the next table: the arrow button on a group hides that group, **Reset All** in the toolbar hides the whole case.
- **Export / import** to back it up or move it to another world.

### Macros & API

Use `investigationBoard` in a macro (or `game.modules.get("investigation-board").api` from another module):

```js
investigationBoard.open.caseFiles();                 // open Case Files
investigationBoard.caseFiles.discover(actor);         // fully discovered
investigationBoard.caseFiles.discover(actor, "partial");
investigationBoard.caseFiles.hide(actor);
investigationBoard.caseFiles.show(actor);             // Show to Players
investigationBoard.caseFiles.reset();                 // hide everything
```

Also available: `add`, `remove`, `status`, `place`, `entries`, `groups`, `export`, `import`. You can pass a document or its UUID. Only the GM can make changes.

## NEW FEATURE >> Photo or Handout: Pick the Frame

Any picture on the board can be a **Photo** (polaroid with a caption) or a **Handout** (just the image, no border).

- **Alt + drop** gives the other frame. Actors, Items and Scenes become Handouts; image pages become Photos. This works when dragging from the sidebars and from Case Files (Alt + click **Add to board** too).
- **Right-click** a Photo → **Show as Handout**, or a Handout → **Show as Photo**. The note keeps its connections, link, stamp and Case Files reveal state. Switching back to Photo brings back its caption.

## Works with Journal Modules

**Open** on a note (and the link in the Note Previewer) opens journals the same way a journal link does. If you use a module that changes how journals open, such as Monk's Enhanced Journal, notes now open there too.

## NEW FEATURE >> Move & Resize Pins

**SHIFT + LEFT MOUSE BUTTON DRAG** = Move pin  //  **ALT + LEFT MOUSE BUTTON DRAG** = Resize pin

<img width="714" alt="image" src="https://github.com/user-attachments/assets/47031bf9-d147-48ae-90a8-263f1aa1d5f1" />

"Reset Pin" is in the right-click menu.

## NEW FEATURE >> Sci-Fi Board Theme + Circuit Connections

Running a cyberpunk, sci-fi horror, or hacking-heavy game? Switch the whole board to the new **Sci-Fi (Holo)** theme in Game Settings — holographic note backgrounds, terminal/hologram/dataslate doc styles, and matching pins and stamps.

<img width="900" alt="image" src="https://github.com/user-attachments/assets/5d78e7f3-c9ca-4aba-8894-f42035a21a2c" />

Pairs with a new **Circuit** connection line style: each note gets 4 anchor points (top/right/bottom/left) instead of a single pin, and connections route as glowing PCB-style traces with clean 90° bends instead of yarn. Drag from any anchor to any anchor on another note, and shift+click a line to grab and rewire either end.

Also added two new fonts for the theme: Orbitron and Share Tech Mono.

## NEW FEATURE >> Batch Edit Connections

Now we have a button in the Investigation Board toolbar that displays a panel where you can batch edit pins and yarn connections.

<img width="900" alt="image" src="https://github.com/user-attachments/assets/3db14754-1884-48dd-87ac-6de9434c9c3f" />


## NEW FEATURE >> Stamps Overlays!

Wanna make your investigators feel they are in power? Let them stamp their notes! Right click >> Stamp >> Choose it. The stamp will appear below the cursor on the note.

Using the right click menu you can overlay some official looking stamp in Docs from Texts, Handout notes, Index Cards and even Photos. In game settings you can change the folder stamps so you can add your own. Use white .webp images with transparency so you can assign the colors in there too.  

<img width="900" alt="Image" src="https://github.com/user-attachments/assets/48162afa-0e73-424b-b49c-8140e9b27beb" />

## NEW FEATURE >> Video Notes >> [Check YouTube Video](https://youtu.be/Lvu1c6NTcsU)

Media notes now supports video too! There are some video effects available, and you can select the format of your video fr better immersion: Flat screen 16:9, CRT 4:3 and even Mobile portrait. There is even a timestamp tool so you can add the _when_ to the _who_ and _how_ of you mysteries!

[<img width="900" alt="VideoNotes mp4_snapshot_01 21 798" src="https://github.com/user-attachments/assets/0f636b1c-8eda-489a-8074-0becf0927e42" />](https://youtu.be/Lvu1c6NTcsU)

*My old high school principal, good times...*


## NEW FEATURE >> Doc Notes from Journal Texts
Now you can turn Journal Text pages in Doc Notes (A4 Format). Multiple pages are generated if the text is too long.

<img width="900" alt="image" src="https://github.com/user-attachments/assets/d16b91cd-e1f2-4067-9b33-93c56a9d2c83" />

## NEW FEATURE >> Inline Edit and Scale + Bounding Box settings

Double click the notes to see their closeup preview, you can edit their text directly on the panel.

In Game Settings >> Investigation Board you can check to display borders around selected notes (this makes the rotate gizmo appear) and activate the option to allow them to be scaled.

<img width="900" alt="Screenshot from 2026-05-09 16-49-41" src="https://github.com/user-attachments/assets/f5bec180-be0a-4b4f-828c-508eb1819c60" />



## FEATURE >> Investigation Office

Just added a new scene to IB! Whether it's your detective desk at the precinct or the missing professor's desk at the university, you can watch the creation process here: https://youtu.be/ApPb84eDF4I

<img width="900" alt="Office Scene" src="https://github.com/user-attachments/assets/950d06e0-926c-474e-b8f5-d7dca436359f" />

---

## FEATURE >> Hide/Reveal Notes

Added in the context menu of any note the option to hide/reveal the note for the players. Hidden notes appear with reduced opacity for GMs. This should help to prepare notes before hand. Players don't see the yarn going to a hidden note, and a pin tied only to hidden notes stays hidden until one of them is revealed.

<img width="900" alt="image" src="https://github.com/user-attachments/assets/e35dd203-aa54-4085-840f-141dcf2072ad" />

---

## FEATURE >> Extra Fonts: Typewriter & Special Elite

Added these two new fonts as options. Also fixed a bug that prevented fonts to load on systems that not have them installed locally.

<img width="900" alt="image" src="https://github.com/user-attachments/assets/ac32a62e-e4b0-4641-90cf-ff0d519d1941" />

---

## CHECK OUT THE VIDEO ↓

https://github.com/user-attachments/assets/9d578c0b-380e-4942-91fc-0a43d6c27296

<img width="900" alt="image" src="https://github.com/user-attachments/assets/329f44f1-0c5a-455e-b3d1-d585cc3ed665" />

## FEATURE >> Note Colors:

Sticky notes now have color options. You can also choose the ink color for any note. Included options in game settings to let each player set their own default color set.

---

## FEATURE >> Handout Notes from Images in Journals:

Journals, specially the ones containing adventures can be full of images. Now instead of just showing the pretty images to the players you can pass them around as handout notes: drag an image page onto the board (with the Investigation Board toolbar active), or drop it in Case Files and place it from there.

<img width="900" alt="image" src="https://github.com/user-attachments/assets/d752e887-e9be-4c37-b50a-1c6b6b7c4d1a" />

---

## FEATURE >> Handout Notes from Clipboard buffer:

If you Ctrl+C an area in your screen and Ctrl+V while the Investigation Board toolbar is active a note will appear. Even better, if you copy an image file in your file explorer and Control+V in canvas a note will be created with the correct transparency set if the image has transparency.

---

## FEATURE >> Automatic Scene Scale:

The module now automatically adapts to your map size. Whether you are on a small 1280px map or a massive 5000px scene, your notes, pins, and yarn connections will stay proportional. You can even set a global multiplier if you want them a bit larger or smaller on all maps.

---

## NEW FEATURE >> Rapid Connection Creation:

<img width="781" alt="image" src="https://github.com/user-attachments/assets/6709fe44-650e-4d25-8505-ed06c5b96726" />

Speed up your board building! While dragging a yarn connection (after clicking a pin):

- **Left-Click** anywhere on the background to instantly create a new Pin and connect it.
- **Right-Click** anywhere on the background to open a quick menu and create any note type (Sticky, Photo, Index, etc.) already connected to your path.
- Clicking on another's note pin will connect both, as usual.

---

## FEATURE >> Only Pins:

We reach the peak: we are now able to create only pins and connections. Its practically Zen at this point.

<img width="600" alt="image" src="https://github.com/user-attachments/assets/bba6ed56-ed40-41b8-84cc-dc2f76df178b" />

---

## FEATURE >> Create photo notes from Folder:

You can now create photo notes from all items on a folder. It ignores subfolders, if you want to import a subfolder right-click on it and import. it works for Scenes, Actors, Items and Playlits.

<img width="376" alt="image" src="https://github.com/user-attachments/assets/34f6229e-3619-4725-9f2e-0673633deafb" />

---

## FEATURE >> Notes From Items:

You can now create photo notes from items too: drag an item onto the board (with the Investigation Board toolbar active), or drop it in Case Files and place it from there. They will be automatically linked to them.

<img width="600" alt="image" src="https://github.com/user-attachments/assets/c6b6715c-0bbe-4706-8c07-91cfb2530d0e" />

---

## FEATURE >> Old Tape Sound Effects:

<img width="609" alt="image" src="https://github.com/user-attachments/assets/d8a8d34b-8ef8-41f7-9b83-ecb16241fee1" />

Now you can activate a sound effect filter to make the audio even more immersive. This option is on by default in all Media notes created. Remember to edit and uncheck if you want the original audio.

---

## FEATURE >> Connecting Notes:

Click on a pin, click on the other. That's it.

Connecting lines will always have the player's Foundry color initially. You can change it in the Edit menu.

**REMEMBER: THE INVESTIGATION BOARD TOOLBAR MUST BE ACTIVE TO DO ALL OF THIS**

---

## How to Use

Open the **Investigation Board** toolbar (magnifying glass) in the scene controls. You will find several buttons to populate your board:

<img width="349" alt="image" src="https://github.com/user-attachments/assets/62d48308-e44a-4f80-b7b3-047cf1663d64" />

### Note Types

- **Sticky Note**: Classic square notes for quick clues or short text.
- **Photo Note**: Polaroid-style frames. Perfect for suspects, locations, or evidence.
- **Index Card**: Larger lined cards for more detailed notes or descriptions.
- **Handout**: Image-only notes like maps, pictures, or documents.
- **Audio Note (Cassette)**: Visual representation for audio recordings.
- **Video Note (VHS)**: Opens the video in a player with a chosen format (CRT, CCTV, flat screen, film projector, cellphone) and effects.
- **Pin Only**: creates a single pin that can be connect to any note and be linked to an object. Access the link by right clicking on it (Open option, Edit to create the Linked Reference).

<img width="800" alt="image" src="https://github.com/user-attachments/assets/9862eaab-8747-4df5-8153-4a795d1ef19d" />

---

### Scene in Compendiums

Don't have a scene? Don't worry, you can use this corkboard scene for starters. Import it in your level and knock yourself out!

<img width="900" alt="image" src="https://github.com/user-attachments/assets/0ea03a2e-a5fc-4f4e-a0b2-8f9b2b690f66" />

### Interaction & Linking

- **Double Click**: Opens the **Note Previewer**, a high-resolution view of the note and its contents.
- **Edit & Drag**: Move notes around by selecting them. Note that the **Investigation Board** toolbar must be active to manipulate notes.
- **Linked Objects**: You can drag and drop Actors, Items, Journal Pages, or Scenes directly onto a note (or into its configuration sheet) to link them. This creates a clickable reference in the note's preview for quick access.
- **Context Menu (Right-Click)**: Right-clicking any note opens a custom menu allowing you to:
  - **Edit**: Open the configuration sheet.
  - **View**: Open the high-res preview.
  - **Play for Me/All**: (Media notes only) Local or global audio playback.
  - **Remove Connections**: Quickly clear all yarn lines attached to the note.
  - **Open Link**: Directly open the linked document if one exists.
  - **Show as Handout / Show as Photo**: (Photo and Handout notes) Swap the frame around the picture.
  - **Delete**: Remove the note from the board.

### Directory Integration

You can quickly create notes straight from your Foundry sidebars. With the Investigation Board toolbar active, **drag a document onto the board**:

- **Actors**: a Photo Note with the actor's portrait and name. Drop an actor onto an existing Photo Note to replace its photo and name (a note showing "???" keeps "???").
- **Items** and **Scenes**: a Photo Note with the thumbnail and name.
- **Journal pages**: an image page becomes a **Handout**, a text page an **Index Card**.
- **Alt + drop** for the other frame: Actors, Items and Scenes as Handouts, image pages as Photos.

All of them are linked to the original document. For anything you want to stage, track or reveal later, drop it in **Case Files** instead (see above).

Right-click menus:

- **Actors, Items, Scenes, Journals, journal pages** (GM): **Discovered by Players** / **Hide from Players**, and for Actors **Partially Discovered** / **Fully Discovered**. See Case Files.
- **Journal text pages**: **Text to Document Note**.
- **Playlists**: right-click a sound to create an **Audio Note** pre-linked to that audio file, or a whole playlist to import it as notes.
- **Folders** (GM): import every document in the folder as notes.

> **Note for Players:** you can drag Image Pages from journals you can see onto the board to create Handout notes and share evidence with the group!

#### **Permissions Note**: Only the GM can assign images to photo notes from the file system unless players are given browser file permissions.

---

### Module Settings

Game Settings → Investigation Board.

**Buttons**

- **Configure Appearance**: board theme (Classic or Sci-Fi), font and base font size, default note and ink colors (each player picks their own), pins (random or none) and the pin images folder, stamp color and folder, connection line width and style (yarn or circuit).
- **Configure Player Permissions** (GM): let players browse or upload files without opening World Permissions. Optional: the board itself needs no permissions.
- **Configure Note Defaults** (GM): default size and placeholder text for each note type.

**Scale & Layout**

- **Automatic Scale per Scene**: works out the best note size from the map's width.
- **Scene Scale / Multiplier**: a fixed size for notes (Automatic Scale off) or a multiplier on top of it (Automatic Scale on).

**Selection & Interaction**

- **Show Selection Controls**: a selected note shows a border and a rotate handle.
- **Allow Scaling**: with selection controls on, notes can also be resized by dragging.

**Journal Clues**

- **Drop Clues as Photos**: clues dropped into a journal page become photos instead of links. Hold Alt while dropping to get the other one.

**Advanced**

- **Character Name Key**: which field gives the name on photo notes made from actors (e.g. `prototypeToken.name`, or `system.alias` for Blades in the Dark).

---

## Installation

To install this module, in Foundry VTT go to the Add-on Modules tab:

Search in the top bar for "investigation board" and click Install

OR

Click Install Module

Paste the following manifest URL into the bottom Manifest URL field:

```
https://github.com/mordachai/investigation-board/releases/latest/download/module.json
```

After that go to your world and enable the module in your Game Settings under Manage Modules

---

## Compatibility

- **Foundry VTT v14**
- For Foundry v13.x, use the v13 version linked at the top of this page
- For Foundry v12.x, please use module version 1.3.2 (has a lot less features)
