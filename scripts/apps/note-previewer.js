import { MODULE_ID, SOCKET_NAME, DOC_BACKGROUNDS, fontBoostOf } from "../config.js";
import { listItems, listStyleOf, toggleListItem, setListItemVisibility, nextListVisibility } from "../utils/list-note.js";
import { socket, activeGlobalSounds, collaborativeUpdate } from "../utils/socket-handler.js";
import { applyTapeEffectToElement, applyTapeEffectToSound } from "../utils/audio-utils.js";
import { circleColor, circledHTML, drawRings, fromField } from "../utils/circled-words.js";
import { getActiveTheme, resolveInk, openDocument, mediaModeOf, handoutTextOf, isTextOnly } from "../utils/helpers.js";

// v13 namespaced imports
const ApplicationV2 = foundry.applications.api.ApplicationV2;
const HandlebarsApplicationMixin = foundry.applications.api.HandlebarsApplicationMixin;
const TextEditor = foundry.applications.ux.TextEditor.implementation;

/**
 * Application for viewing notes in a larger format.
 */
export class NotePreviewer extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(document, options = {}) {
    // Ensure singleton instance per document
    options.id = `note-preview-${document.id}`;
    super(options);
    this.document = document;
    this.localSound = null;
    this.globalSoundActive = false;
    this.audioPollInterval = null;
  }

  static DEFAULT_OPTIONS = {
    tag: "div",
    classes: ["ib-app", "note-preview-app"],
    window: {
      title: "Note Preview",
      resizable: true,
      minimizable: true,
      icon: "fas fa-search-plus"
    },
    position: {
      width: 600,
      height: "auto"
    }
  };

  static PARTS = {
    content: {
      template: "modules/investigation-board/templates/note-preview.html"
    }
  };

  async _prepareContext(options) {
    const noteData = this.document.flags[MODULE_ID];
    const noteType = noteData?.type || "sticky";
    
    // The note's font, or the world's like on the board
    const font = noteData?.font || game.settings.get(MODULE_ID, "font") || "Rock Salt";
    const fontClass = font.toLowerCase().replace(/\s+/g, '-');

    // Determine the frame path for photo notes or background for others
    let framePath = "";
    let backgroundPath = "";
    
    const themeBackgrounds = getActiveTheme().noteBackgrounds;
    if (noteType === "photo") {
      framePath = themeBackgrounds.photo;
    } else if (noteType === "sticky" || noteType === "index") {
      backgroundPath = noteType === "index" ? themeBackgrounds.index : themeBackgrounds.sticky;
    }

    // Determine if we should show a separate text container
    // We show it for sticky and index notes
    const showSeparateText = ["sticky", "index"].includes(noteType);

    const audioPath = noteData?.audioPath;
    const isGlobalActive = !!(audioPath && activeGlobalSounds.has(audioPath) && activeGlobalSounds.get(audioPath).playing);
    this.globalSoundActive = isGlobalActive;

    const fontBoost = 1 + (fontBoostOf(font) - 1) * 0.42;   // the preview needs less

    // Media label text — same mode detection as the canvas renderer
    const isVideoDisplay = mediaModeOf(noteData) === 'video';
    const mediaDefaultFontSize = isVideoDisplay ? 22 : 16;
    const mediaLabelFontSize = Math.round((noteData?.fontSize ?? mediaDefaultFontSize) * fontBoost);

    // List notes: items with their marker; clicking one ticks it off (see _onRender)
    const isList = noteType === "list";
    const listStyle = listStyleOf(noteData);
    // Timeline: the date in the marker column. GM: every item, hidden ones faded, with an
    // eye button that cycles shown → hidden → date only (timeline) → shown.
    const VIS = {
      shown:  { icon: "fa-eye",          tip: "Shown" },
      hidden: { icon: "fa-eye-slash",    tip: "Hidden" },
      date:   { icon: "fa-calendar-day", tip: "Date only" },
    };
    const listItemsCtx = isList ? listItems(noteData).map(item => {
      const next = nextListVisibility(item.vis, listStyle);
      return {
        ...item,
        html: circledHTML(item.text),
        marker: listStyle === "timeline" ? circledHTML(item.date)
          : listStyle === "numbered" ? (item.number ? `${item.number}.` : "")
          : listStyle === "bullets" ? "•" : "",
        visIcon: VIS[item.vis]?.icon ?? VIS.shown.icon,
        visTip: `${VIS[item.vis]?.tip ?? "Shown"} · click: ${VIS[next].tip.toLowerCase()}`,
        redactWidth: Math.min(40, Math.max(6, Math.round(item.redactLen * 0.6))),
      };
    }) : [];

    return {
      noteType: noteType,
      isList,
      listStyle,
      listItems: listItemsCtx,
      listTitle: isList ? circledHTML(noteData?.title) : "",
      listFont: noteData?.font || game.settings.get(MODULE_ID, "font"),
      listBackground: isList ? (getActiveTheme().docBackgrounds?.whitepaper ?? DOC_BACKGROUNDS.whitepaper).path : "",
      text: noteData?.text || "",
      textHTML: circledHTML(noteData?.text),
      handoutHTML: circledHTML(handoutTextOf(noteData)),
      handoutTextOnly: isTextOnly(noteData),
      circleColor: circleColor(noteData),
      image: noteData?.image || "modules/investigation-board/assets/placeholder.webp",
      audioPath: audioPath,
      framePath: framePath,
      backgroundPath: backgroundPath,
      fontClass: fontClass,
      previewFontSize: (noteData?.fontSize || game.settings.get(MODULE_ID, "baseFontSize")) * 2.5 * fontBoost,
      showSeparateText: showSeparateText,
      // Computed here, not with (or …) in the template: some systems (City of Mist)
      // replace the global `or` helper with one that reads only two arguments.
      showImagePreview: ["photo", "handout", "media"].includes(noteType),
      tint: noteData?.tint || "#ffffff",
      textColor: resolveInk(noteData?.textColor),
      isVideoDisplay: isVideoDisplay,
      mediaLabelFontSize: mediaLabelFontSize,
      isGM: game.user.isGM,
      isGlobalActive: isGlobalActive,
      linkedObject: noteData?.linkedObject || "",
      enrichedLinkedObject: noteData?.linkedObject ? await TextEditor.enrichHTML(noteData.linkedObject, { async: true }) : "",
      canViewSensitive: game.user.isGM || game.user.can("FILES_BROWSE")
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    
    const html = this.element;
    
    // Close button
    html.querySelector(".close-preview-btn")?.addEventListener("click", () => this.close());

    // Edit button
    html.querySelector(".edit-note-btn")?.addEventListener("click", (ev) => {
      ev.preventDefault();
      this.document.sheet.render(true);
    });

    // Local Audio Player Logic
    const localAudio = html.querySelector(".local-audio-player");
    const cassette = html.querySelector(".cassette-wrapper");
    
    if (localAudio && cassette) {
      // Apply tape effect if enabled
      const noteData = this.document.flags[MODULE_ID];
      if (noteData?.audioEffectEnabled !== false) {
        this.tapeEffect = applyTapeEffectToElement(localAudio);
      }

      localAudio.addEventListener("play", () => {
        cassette.classList.add("playing");
      });
      localAudio.addEventListener("pause", () => {
        if (!this.globalSoundActive) cassette.classList.remove("playing");
      });
      localAudio.addEventListener("ended", () => {
        if (!this.globalSoundActive) cassette.classList.remove("playing");
      });

      // Poll for external playback (e.g. from canvas context menu) to sync animation
      const audioPath = this.document.flags[MODULE_ID]?.audioPath;
      if (audioPath) {
        this.audioPollInterval = setInterval(() => {
          // Check if any sound with this source is currently playing
          const isPlaying = Array.from(game.audio.playing.values()).some(s => s.src === audioPath && s.playing);
          
          if (isPlaying) {
            if (!cassette.classList.contains("playing")) {
              cassette.classList.add("playing");
            }
          } else {
            // Only remove if not locally playing (checked via audio element) and not globally active state
            if (localAudio.paused && !this.globalSoundActive && cassette.classList.contains("playing")) {
              cassette.classList.remove("playing");
            }
          }
        }, 500);
      }
    }

    // Global Play Button (GM only)
    const playGlobalBtn = html.querySelector(".global-toggle");
    if (playGlobalBtn) {
      playGlobalBtn.addEventListener("click", async (ev) => {
        ev.preventDefault();
        const audioPath = this.document.flags[MODULE_ID]?.audioPath;
        if (!audioPath || !socket) return;

        const icon = playGlobalBtn.querySelector("i");
        const span = playGlobalBtn.querySelector("span");

        const noteData = this.document.flags[MODULE_ID];
        const audioEffectEnabled = noteData?.audioEffectEnabled !== false;

        // If currently active, stop it
        if (this.globalSoundActive) {
          socket.emit(SOCKET_NAME, { action: "stopAudio", audioPath: audioPath, senderId: game.user.id });
          const localGlobal = activeGlobalSounds.get(audioPath);
          if (localGlobal) {
            localGlobal.stop();
            activeGlobalSounds.delete(audioPath);
          }
          this.globalSoundActive = false;
          icon.className = "fas fa-broadcast-tower";
          span.innerText = "Play for All";
          playGlobalBtn.classList.remove("active");
          if (localAudio?.paused) cassette.classList.remove("playing");
          return;
        }

        // START NEW - Stop any existing first to be sure
        const existing = activeGlobalSounds.get(audioPath);
        if (existing) {
          existing.stop();
          activeGlobalSounds.delete(audioPath);
        }

        // Get offset from local audio if it's already playing
        const offset = (localAudio && !localAudio.paused) ? localAudio.currentTime : 0;

        // PAUSE local audio before starting global to prevent doubling/distortion
        if (localAudio && !localAudio.paused) {
          localAudio.pause();
        }

        socket.emit(SOCKET_NAME, {
            action: "playAudio",
            audioPath: audioPath,
            drawingId: this.document.id,
            applyEffect: audioEffectEnabled,
            offset: offset,
            senderId: game.user.id
        });
        
        const sound = await game.audio.play(audioPath, { 
          volume: 0.8,
          offset: offset
        });

        if (sound) {
          activeGlobalSounds.set(audioPath, sound);
          
          if (audioEffectEnabled) {
            applyTapeEffectToSound(sound);
          }

          this.globalSoundActive = true;
          icon.className = "fas fa-stop";
          span.innerText = "Stop for All";
          playGlobalBtn.classList.add("active");
          cassette.classList.add("playing");

          const onEnd = () => {
            this.globalSoundActive = false;
            icon.className = "fas fa-broadcast-tower";
            span.innerText = "Play for All";
            playGlobalBtn.classList.remove("active");
            const current = activeGlobalSounds.get(audioPath);
            if (current === sound) activeGlobalSounds.delete(audioPath);
            if (localAudio?.paused) cassette.classList.remove("playing");
          };
          sound.addEventListener("end", onEnd, { once: true });
          sound.addEventListener("stop", onEnd, { once: true });
        }
      });
    }

    // Handle clicking on enriched links in preview
    html.querySelectorAll(".preview-link a.content-link").forEach(link => {
      link.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation(); // Stop Foundry's global listener from also firing

        const uuid = link.dataset.uuid || 
                     link.getAttribute("data-uuid") || 
                     link.dataset.id || 
                     link.getAttribute("data-id");
        
        if (uuid) {
          try {
            const doc = await fromUuid(uuid);
            if (doc) {
              if (doc.testUserPermission(game.user, "LIMITED")) {
                openDocument(doc); // a page opens inside its journal; journal modules apply
              } else {
                ui.notifications.warn("You do not have permission to view this document.");
              }
            }
          } catch (err) {
            console.error("Investigation Board: Error opening linked document", err);
          }
        }
      });
    });

    // List items: a click ticks the item off for everyone (the preview re-renders on update)
    html.querySelectorAll(".ib-list-item[data-key]:not(.is-redacted)").forEach(li => {
      li.addEventListener("click", ev => {
        ev.preventDefault();
        toggleListItem(this.document, li.dataset.key);
      });
    });
    // GM: the eye button hides / reveals the item (doesn't tick it)
    html.querySelectorAll(".ib-list-item .ib-list-vis").forEach(btn => {
      btn.addEventListener("click", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        const li = btn.closest(".ib-list-item");
        const style = listStyleOf(this.document.flags[MODULE_ID]);
        setListItemVisibility(this.document, li.dataset.key, nextListVisibility(li.dataset.vis, style));
      });
    });

    // Circles around the ((words)), again when the window is resized
    const color = context.circleColor;
    this.ringObserver?.disconnect();
    this.ringObserver = new ResizeObserver(entries => entries.forEach(({ target }) => drawRings(target, color)));
    html.querySelectorAll(".ib-editable-text, .ib-handout-text .preview-text, .ib-list-title, .ib-list-marker, .ib-list-text")
      .forEach(el => {
        drawRings(el, color);
        this.ringObserver.observe(el);
      });

    // Inline text editing
    this._bindInlineEditing(html);

    // Handle auto-play options passed from Context Menu
    if (options.autoplay) {
      if (localAudio && localAudio.paused) {
        // Small delay to ensure DOM is ready and constraints are met
        setTimeout(() => {
          localAudio.play().catch(e => console.warn("Investigation Board: Auto-play blocked by browser policy", e));
        }, 100);
      }
    }

    if (options.autobroadcast && playGlobalBtn) {
      // Small delay to ensure logic is ready
      setTimeout(() => {
        if (!playGlobalBtn.classList.contains("active")) {
          playGlobalBtn.click();
        }
      }, 100);
    }
  }

  _bindInlineEditing(html) {
    const editables = html.querySelectorAll(".ib-editable-text");
    editables.forEach(el => {
      const color = circleColor(this.document.flags[MODULE_ID]);
      el.addEventListener("input", () => drawRings(el, color));
      el.addEventListener("keydown", (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === "s") {
          ev.preventDefault();
          this._saveInlineText(el);
        }
        const noteType = this.document.flags[MODULE_ID]?.type;
        if (ev.key === "Enter" && !ev.shiftKey && noteType !== "index") {
          ev.preventDefault();
          el.blur();
        }
      });
      el.addEventListener("blur", async () => {
        await this._saveInlineText(el);
        if (document.activeElement === el) return;
        el.innerHTML = circledHTML(this.document.flags[MODULE_ID]?.[el.dataset.field]);
        drawRings(el, color);
      });
      el.addEventListener("mousedown", (ev) => ev.stopPropagation());
    });
  }

  async _saveInlineText(el) {
    const newText = fromField(el.innerText);
    const field = el.dataset.field;
    const currentText = this.document.flags[MODULE_ID]?.[field] ?? "";
    if (newText === currentText) return;
    await collaborativeUpdate(this.document.id, {
      [`flags.${MODULE_ID}.${field}`]: newText
    });
    this._flashSaved(el);
  }

  _flashSaved(el) {
    el.classList.add("ib-saved-flash");
    setTimeout(() => el.classList.remove("ib-saved-flash"), 800);
  }

  async _onClose(options) {
    this.ringObserver?.disconnect();
    if (this.tapeEffect) {
      this.tapeEffect.disconnect();
      this.tapeEffect = null;
    }
    if (this.audioPollInterval) {
      clearInterval(this.audioPollInterval);
      this.audioPollInterval = null;
    }
    if (this.localSound) {
      this.localSound.stop();
      this.localSound = null;
    }
    return super._onClose?.(options);
  }
}
