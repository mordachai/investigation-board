import {
  MODULE_ID,
  VIDEO_FORMATS,
  EFFECT_DEFAULTS,
  DEFAULT_CONNECTION_LINE_WIDTH,
  NOTE_TYPE_LABELS,
} from '../config.js';
import { getAvailablePinFiles, getActiveTheme, resolveInk } from '../utils/helpers.js';
import { collaborativeUpdate } from '../utils/socket-handler.js';
import { applyTapeEffectToSound } from '../utils/audio-utils.js';
import {
  getRandomCassetteImage,
  getRandomVideoImage,
} from '../utils/creation-utils.js';
import { VideoPlayer } from '../apps/video-player.js';
import {
  startConnectionAnimation,
  stopConnectionAnimation,
  showConnectionNumbers,
  clearConnectionNumbers,
  drawAllConnectionLines,
} from '../canvas/connection-manager.js';

// v13 namespaced imports
const DrawingConfig = foundry.applications.sheets.DrawingConfig;
const FilePicker = foundry.applications.apps.FilePicker.implementation;
const TextEditor = foundry.applications.ux.TextEditor.implementation;

// parseFloat/parseInt return NaN (never null/undefined) on bad input, so `?? fallback`
// never triggers. Use this instead wherever a numeric form field feeds flags/styles.
function num(v, fallback, parser = parseFloat) {
  const n = parser(v);
  return Number.isFinite(n) ? n : fallback;
}

export class CustomDrawingSheet extends DrawingConfig {
  constructor(...args) {
    super(...args);
    this.previewSound = null;
  }

  /**
   * Override _canRender to allow all users to open this sheet for investigation board notes.
   * This bypasses Foundry's default permission check.
   */
  _canRender(options) {
    // Check if this is an investigation board note
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      // Allow all users to render the sheet for investigation board notes
      return true;
    }
    // Fall back to default behavior
    return super._canRender(options);
  }

  /**
   * Reads the currently-typed (not yet saved) text/title field values out of the DOM.
   * Live-update controls (color swatches, image pickers, connection removal) trigger a
   * collaborativeUpdate before the user hits Save, which fires the updateDrawing hook
   * and causes Foundry's default document-update listener to re-render this sheet —
   * _prepareContext then reads text/title fresh from the document and repopulates the
   * form, silently discarding whatever the user had typed. Merging these captured
   * values into the same live update keeps the document in sync with the form so the
   * forced re-render doesn't wipe anything.
   */
  _captureUnsavedTextFields() {
    const noteType = this.document.flags[MODULE_ID]?.type;
    const updates = {};
    if (noteType !== 'handout' && noteType !== 'pin') {
      const textEl = this.element.querySelector("[name='text']");
      if (textEl) updates[`flags.${MODULE_ID}.text`] = textEl.value;
    }
    if (noteType === 'document') {
      const titleEl = this.element.querySelector("[name='title']");
      if (titleEl) updates[`flags.${MODULE_ID}.title`] = titleEl.value;
    }
    return updates;
  }

  static PARTS = {
    form: {
      template: 'modules/investigation-board/templates/drawing-sheet.html',
    },
  };

  // ApplicationV2 data preparation method
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const customData = this.getData(options);

    // Merge custom data into context
    context.noteType = customData.noteType;
    context.showTextFields = customData.showTextFields;
    context.text = customData.text;
    context.image = customData.image;
    context.audioPath = customData.audioPath;
    context.linkedObject = customData.linkedObject;
    context.connections = customData.connections;
    context.font = customData.font;
    context.fontSize = customData.fontSize;
    context.audioEffectEnabled = customData.audioEffectEnabled;
    context.tint = customData.tint;
    context.textColor = customData.textColor;
    context.stickyTints = customData.stickyTints;
    context.inkColors = customData.inkColors;
    // Video fields
    context.videoPath = customData.videoPath;
    context.videoFormat = customData.videoFormat;
    context.videoEffects = customData.videoEffects;
    context.mediaMode = customData.mediaMode;
    context.videoFormats = customData.videoFormats;
    // Document fields
    context.title = customData.title;
    context.docBackground = customData.docBackground;
    context.docBackgrounds = getActiveTheme().docBackgrounds;

    // Enrich the linked object for display
    context.enrichedLinkedObject = context.linkedObject
      ? await TextEditor.enrichHTML(context.linkedObject, { async: true })
      : '';

    // Gate sensitive fields (image paths, linked object) behind file-browse permission
    context.canViewSensitive = game.user.isGM || game.user.can('FILES_BROWSE');

    // Pin image choices — scan the configured folder, fall back to built-in list
    context.selectedPinColor = customData.selectedPinColor;
    context.showPinSelector =
      game.settings.get(MODULE_ID, 'pinColor') !== 'none';
    if (context.showPinSelector) {
      const files = await getAvailablePinFiles();
      context.pinImageChoices = files.map((f) => ({
        value: f,
        // "redPin.webp" → "Red Pin", "nail_gold.webp" → "Nail Gold"
        label: f
          .replace(/\.\w+$/, '')
          .replace(/[_-]/g, ' ')
          .replace(/([A-Z])/g, ' $1')
          .trim()
          .replace(/\b\w/g, (c) => c.toUpperCase()),
        selected: f === customData.selectedPinColor,
      }));
    }

    return context;
  }

  getData(options) {
    // In v13, super.getData() doesn't exist in ApplicationV2
    // Build the data object directly

    // Get connections and format them for display
    const connections = this.document.flags[MODULE_ID]?.connections || [];
    const formattedConnections = connections.map((conn, index) => {
      const targetDrawing = canvas.drawings.get(conn.targetId);
      let targetLabel = 'Unknown Note';
      if (targetDrawing) {
        const targetData = targetDrawing.document.flags[MODULE_ID];
        if (targetData) {
          const typeLabels = {
            sticky: 'Sticky Note',
            photo: 'Photo Note',
            index: 'Index Card',
            handout: 'Handout',
            media: 'Media Note',
            document: 'Document Note',
          };
          targetLabel = typeLabels[targetData.type] || 'Note';
        }
      } else {
        targetLabel = 'Deleted Note';
      }

      return {
        targetId: conn.targetId,
        targetLabel: targetLabel,
        displayNumber: index + 1,
        color: conn.color || '#FF0000',
        width: conn.width || DEFAULT_CONNECTION_LINE_WIDTH,
        index: index,
      };
    });

    const noteType = this.document.flags[MODULE_ID]?.type || 'sticky';
    const defaultFontSize =
      noteType === 'index' ? 9
      : noteType === 'media' ? 10   // compact default for tape labels
      : game.settings.get(MODULE_ID, 'baseFontSize');

    const ibFlags = this.document.flags[MODULE_ID] || {};
    const isVideoNote = !!ibFlags.videoPath;
    // mediaMode is stored explicitly in flags when the user toggles the radio button.
    // Fall back to deriving it from videoPath for notes created before this field existed.
    const mediaMode = ibFlags.mediaMode ?? (isVideoNote ? 'video' : 'audio');

    const data = {
      document: this.document,
      noteType: noteType,
      // Computed here, not with (or …) in the template: some systems (City of Mist)
      // replace the global `or` helper with one that reads only two arguments.
      showTextFields: ["sticky", "photo", "index"].includes(noteType),
      text: ibFlags.text ?? '',
      audioPath: ibFlags.audioPath || '',
      audioEffectEnabled: ibFlags.audioEffectEnabled !== false,
      linkedObject: ibFlags.linkedObject || '',
      image:
        ibFlags.image ||
        (noteType === 'handout'
          ? 'modules/investigation-board/assets/newhandout.webp'
          : 'modules/investigation-board/assets/placeholder.webp'),
      font: ibFlags.font || game.settings.get(MODULE_ID, 'font'),
      fontSize: ibFlags.fontSize || defaultFontSize,
      tint: ibFlags.tint || '#ffffff',
      textColor: resolveInk(ibFlags.textColor),
      stickyTints: getActiveTheme().stickyTints,
      inkColors: getActiveTheme().inkColors,
      connections: formattedConnections,
      // Video fields
      videoPath: ibFlags.videoPath || '',
      videoFormat: ibFlags.videoFormat || 'crt',
      videoEffects: (() => {
        // Hard defaults for every field (used as fallback for new or missing keys)
        const base = {
          rollingShutter: false,
          mechanicalSound: true,
          trackingGlitch: false,
          filmGrain: false,
          filmGrainIntensity: EFFECT_DEFAULTS.filmGrainIntensity,
          glitchIntervalMin: EFFECT_DEFAULTS.glitchIntervalMin,
          glitchIntervalMax: EFFECT_DEFAULTS.glitchIntervalMax,
          timestampEnabled: false,
          recordingStartISO: new Date().toISOString().slice(0, 19),
          recordingStartCenti: 0,
          timestampDateFormat: 'us',
          timestampX: 0.6,
          timestampY: -0.75,
          timestampFontSize: EFFECT_DEFAULTS.timestampFontSize,
          timestampColor: EFFECT_DEFAULTS.timestampColor,
        };
        // For new notes (no saved effects yet) apply the format's defaults
        const formatKey = ibFlags.videoFormat || 'crt';
        const formatDef = ibFlags.videoEffects
          ? {}
          : (VIDEO_FORMATS[formatKey]?.defaultEffects ?? {});
        return Object.assign(base, formatDef, ibFlags.videoEffects || {});
      })(),
      mediaMode,
      videoFormats: VIDEO_FORMATS,
      // Pin — bare filename stored in flags, or "" meaning "auto/random"
      selectedPinColor: ibFlags.pinColor || '',
      // Document fields
      title: ibFlags.title || '',
      docBackground: ibFlags.docBackground || 'parchment',
    };
    return data;
  }

  /**
   * Override _prepareSubmitData to prevent AppV2's DocumentSheetV2 from validating
   * IB-specific form fields (text, image, font, etc.) against the DrawingDocument
   * schema. IB handles all updates manually through the submit event handler in _onRender.
   */
  _prepareSubmitData(event, form, formData) {
    return {};
  }

  // ApplicationV2 lifecycle method
  _onRender(context, options) {
    super._onRender?.(context, options);

    // ---- Tab switching (media notes only) ----
    const tabBtns = this.element.querySelectorAll('.ib-tab-btn');
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        tabBtns.forEach((b) => b.classList.remove('active'));
        this.element
          .querySelectorAll('.ib-tab-panel')
          .forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        this.element
          .querySelector(`.ib-tab-panel[data-panel="${btn.dataset.tab}"]`)
          ?.classList.add('active');
      });
    });

    // ---- Film grain intensity — live label ----
    const grainRange = this.element.querySelector(
      "[name='videoEffects.filmGrainIntensity']",
    );
    const grainVal = this.element.querySelector('.ib-intensity-val');
    if (grainRange && grainVal) {
      const updateLabel = () => {
        grainVal.textContent = `${Math.round(parseFloat(grainRange.value) * 100)}%`;
      };
      grainRange.addEventListener('input', updateLabel);
      updateLabel();
    }

    // ---- Preview Video button ----
    const previewVideoBtn = this.element.querySelector('.ib-preview-video-btn');
    if (previewVideoBtn) {
      previewVideoBtn.addEventListener('click', () => {
        new VideoPlayer(this.document).render(true);
      });
    }

    // ---- Reset effects to format defaults ----
    const resetBtn = this.element.querySelector('.ib-reset-effects-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        const formatKey =
          this.element.querySelector("[name='videoFormat']")?.value ?? 'crt';
        const defs = VIDEO_FORMATS[formatKey]?.defaultEffects ?? {};
        const boolKeys = [
          'rollingShutter',
          'mechanicalSound',
          'trackingGlitch',
          'filmGrain',
          'timestampEnabled',
        ];
        boolKeys.forEach((k) => {
          const cb = this.element.querySelector(`[name="videoEffects.${k}"]`);
          if (cb) cb.checked = !!defs[k];
        });
      });
    }

    // ---- Timestamp position/style — live update the open VideoPlayer ----
    const getPlayer = () =>
      foundry.applications.instances?.get(`video-player-${this.document.id}`);

    const tsX = this.element.querySelector("[name='videoEffects.timestampX']");
    const tsY = this.element.querySelector("[name='videoEffects.timestampY']");
    const tsSize = this.element.querySelector(
      "[name='videoEffects.timestampFontSize']",
    );
    const tsClr = this.element.querySelector(
      "[name='videoEffects.timestampColor']",
    );
    const xVal = this.element.querySelector('.ib-ts-x-val');
    const yVal = this.element.querySelector('.ib-ts-y-val');
    const szVal = this.element.querySelector('.ib-ts-size-val');

    const initLabel = (el, valEl, fmt) => {
      if (el && valEl) valEl.textContent = fmt(el.value);
    };
    initLabel(tsX, xVal, (v) => parseFloat(v).toFixed(2));
    initLabel(tsY, yVal, (v) => parseFloat(v).toFixed(2));
    initLabel(tsSize, szVal, (v) => `${v}px`);

    if (tsX)
      tsX.addEventListener('input', () => {
        if (xVal) xVal.textContent = parseFloat(tsX.value).toFixed(2);
        getPlayer()?.updateTimestampStyle({ x: parseFloat(tsX.value) });
      });
    if (tsY)
      tsY.addEventListener('input', () => {
        if (yVal) yVal.textContent = parseFloat(tsY.value).toFixed(2);
        getPlayer()?.updateTimestampStyle({ y: parseFloat(tsY.value) });
      });
    if (tsSize)
      tsSize.addEventListener('input', () => {
        if (szVal) szVal.textContent = `${tsSize.value}px`;
        getPlayer()?.updateTimestampStyle({ fontSize: parseInt(tsSize.value) });
      });
    if (tsClr)
      tsClr.addEventListener('input', () => {
        getPlayer()?.updateTimestampStyle({ color: tsClr.value });
      });

    // ---- Debounced full-effects preview (any change in effects tab → applyEffects) ----
    const effectsPanel = this.element.querySelector(
      ".ib-tab-panel[data-panel='effects']",
    );
    if (effectsPanel) {
      let effectsDebounce = null;
      const scheduleApply = () => {
        clearTimeout(effectsDebounce);
        effectsDebounce = setTimeout(() => {
          getPlayer()?.applyEffects(this._readEffectsFromForm());
        }, 500);
      };
      // Sliders/number/text inputs bubble `input` events normally
      effectsPanel.addEventListener('input', scheduleApply);
      // Foundry AppV2 intercepts bubbled `change` events in capture phase on the form,
      // so attach directly to checkboxes/radios (target-phase listeners always fire)
      effectsPanel
        .querySelectorAll("input[type='checkbox'], input[type='radio']")
        .forEach((el) => {
          el.addEventListener('change', scheduleApply);
        });
    }

    // Start animating connections from this note
    startConnectionAnimation(this.document.id);

    // Show connection numbers on connected notes
    showConnectionNumbers(this.document.id);

    // Drop zone handling
    const dropZone = this.element.querySelector('.ib-drop-zone');
    if (dropZone) {
      dropZone.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        dropZone.classList.add('drag-over');
      });

      dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('drag-over');
      });

      dropZone.addEventListener('drop', async (ev) => {
        ev.preventDefault();
        dropZone.classList.remove('drag-over');

        try {
          const data = JSON.parse(ev.dataTransfer.getData('text/plain'));
          if (data.uuid) {
            const doc = await fromUuid(data.uuid);
            const link = doc
              ? `@UUID[${doc.uuid}]{${doc.name}}`
              : `@UUID[${data.uuid}]`;

            // Update immediately and re-render for enrichment
            await collaborativeUpdate(this.document.id, {
              ...this._captureUnsavedTextFields(),
              [`flags.${MODULE_ID}.linkedObject`]: link,
            });
            this.render(true);
          }
        } catch (err) {
          console.error(
            'Investigation Board: Failed to process drop in sheet',
            err,
          );
        }
      });
    }

    // Handle remove link button
    const removeLinkBtn = this.element.querySelector('.remove-link-btn');
    if (removeLinkBtn) {
      removeLinkBtn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        await collaborativeUpdate(this.document.id, {
          ...this._captureUnsavedTextFields(),
          [`flags.${MODULE_ID}.linkedObject`]: '',
        });
        this.render(true);
      });
    }

    // Audio picker handling
    const audioPickerButton = this.element.querySelector(
      '.audio-picker-button',
    );
    if (audioPickerButton) {
      audioPickerButton.addEventListener('click', (ev) => {
        ev.preventDefault();
        const input = this.element.querySelector("input[name='audioPath']");
        new FilePicker({
          type: 'audio',
          current: '',
          callback: async (path) => {
            input.value = path;
            // Enable preview button if a path is selected
            const previewBtn = this.element.querySelector('.preview-audio-btn');
            if (previewBtn) previewBtn.disabled = !path;
          },
        }).browse();
      });
    }

    // Audio preview handling
    const previewAudioBtn = this.element.querySelector('.preview-audio-btn');
    if (previewAudioBtn) {
      previewAudioBtn.addEventListener('click', async (ev) => {
        ev.preventDefault();

        // If already playing, stop it
        if (this.previewSound && this.previewSound.playing) {
          this.previewSound.stop();
          this.previewSound = null;
          previewAudioBtn.innerHTML = '<i class="fas fa-play"></i>';
          previewAudioBtn.title = 'Preview Audio';
          return;
        }

        const audioPath = this.element.querySelector(
          "input[name='audioPath']",
        )?.value;
        if (audioPath) {
          this.previewSound = await game.audio.play(audioPath, { volume: 0.8 });

          // Apply tape effect if enabled in the form
          const effectEnabled = this.element.querySelector(
            "input[name='audioEffectEnabled']",
          )?.checked;
          if (effectEnabled && this.previewSound) {
            applyTapeEffectToSound(this.previewSound);
          }

          previewAudioBtn.innerHTML = '<i class="fas fa-stop"></i>';
          previewAudioBtn.title = 'Stop Preview';

          // Reset the button when the sound actually ends/stops, via Foundry's Sound
          // events instead of polling sound.playing on a timer.
          const sound = this.previewSound;
          const onEnd = () => {
            if (this.previewSound === sound) {
              previewAudioBtn.innerHTML = '<i class="fas fa-play"></i>';
              previewAudioBtn.title = 'Preview Audio';
              this.previewSound = null;
            }
          };
          sound.addEventListener('end', onEnd, { once: true });
          sound.addEventListener('stop', onEnd, { once: true });
        }
      });
    }

    // Media type toggle (audio ↔ video)
    const mediaRadios = this.element.querySelectorAll(
      "input[name='mediaMode']",
    );
    const audioFields = this.element.querySelector('.ib-audio-fields');
    const videoFields = this.element.querySelector('.ib-video-fields');
    // Label text placeholder — update when mode changes
    const labelTextarea = this.element.querySelector("textarea[name='text'][data-placeholder-audio]");
    mediaRadios.forEach((radio) => {
      radio.addEventListener('change', async () => {
        const isVideo = radio.value === 'video';
        if (audioFields) audioFields.style.display = isVideo ? 'none' : '';
        if (videoFields) videoFields.style.display = isVideo ? '' : 'none';
        if (labelTextarea) {
          labelTextarea.placeholder = isVideo
            ? labelTextarea.dataset.placeholderVideo
            : labelTextarea.dataset.placeholderAudio;
        }

        // Persist mediaMode explicitly in flags so the sheet re-render (triggered by
        // ApplicationV2's auto-render-on-document-update) reads the correct value and
        // doesn't snap the radio back to its previous state.
        const w = this.document.shape.width || 400;
        await collaborativeUpdate(this.document.id, {
          ...this._captureUnsavedTextFields(),
          [`flags.${MODULE_ID}.mediaMode`]: radio.value,
          [`flags.${MODULE_ID}.image`]: isVideo
            ? getRandomVideoImage()
            : getRandomCassetteImage(),
          [`flags.${MODULE_ID}.pinColor`]: isVideo ? 'none' : '',
          'shape.height': Math.round(w * (isVideo ? 0.571 : 0.74)),
        });

        // Foundry doesn't await async hook handlers, so the updateDrawing hook's
        // placeable.refresh() races with the frame render cycle and the sprite
        // texture update loses. Force a synchronous sprite redraw here, same as
        // the submit handler does after its collaborativeUpdate.
        const placeable = canvas.drawings.get(this.document.id);
        if (placeable) await placeable.refresh();
      });
    });

    // Video file picker
    const videoPickerButton = this.element.querySelector(
      '.video-picker-button',
    );
    if (videoPickerButton) {
      videoPickerButton.addEventListener('click', (ev) => {
        ev.preventDefault();
        const input = this.element.querySelector("input[name='videoPath']");
        new FilePicker({
          type: 'video',
          current: input?.value || '',
          callback: (path) => {
            if (input) input.value = path;
          },
        }).browse();
      });
    }

    // Hook up file picker button
    const filePickerButton = this.element.querySelector('.file-picker-button');
    if (filePickerButton) {
      filePickerButton.addEventListener('click', (ev) => {
        ev.preventDefault();
        const input = this.element.querySelector("input[name='image']");

        new FilePicker({
          type: 'image',
          current: '',
          callback: async (path) => {
            input.value = path;

            // Update image immediately for all note types
            const noteType = this.document.flags[MODULE_ID]?.type;
            if (noteType === 'handout') {
              // Auto-resize handout notes when image is selected
              try {
                // Load the texture to get natural dimensions
                const texture = await PIXI.Assets.load(path);
                if (texture) {
                  let targetWidth = texture.width;
                  let targetHeight = texture.height;

                  // Apply 500px height cap
                  if (targetHeight > 500) {
                    const scale = 500 / targetHeight;
                    targetWidth = Math.round(targetWidth * scale);
                    targetHeight = 500;
                  }

                  // Apply 500px width cap
                  if (targetWidth > 500) {
                    const scale = 500 / targetWidth;
                    targetHeight = Math.round(targetHeight * scale);
                    targetWidth = 500;
                  }

                  // Update the drawing document dimensions AND image path (collaborative)
                  await collaborativeUpdate(this.document.id, {
                    ...this._captureUnsavedTextFields(),
                    'shape.width': targetWidth,
                    'shape.height': targetHeight,
                    [`flags.${MODULE_ID}.image`]: path,
                  });

                  // Refresh the drawing on canvas
                  const drawing = canvas.drawings.get(this.document.id);
                  if (drawing) {
                    await drawing.refresh();
                  }
                }
              } catch (err) {
                console.error('Failed to auto-resize handout:', err);
              }
            } else if (noteType === 'photo') {
              // Update photo note image immediately (no resize) - collaborative
              await collaborativeUpdate(this.document.id, {
                ...this._captureUnsavedTextFields(),
                [`flags.${MODULE_ID}.image`]: path,
              });

              // Refresh the drawing on canvas
              const drawing = canvas.drawings.get(this.document.id);
              if (drawing) {
                await drawing.refresh();
              }
            }
          },
        }).render(true);
      });
    }

    // Handle color selection
    this.element.querySelectorAll('.color-option').forEach((opt) => {
      opt.addEventListener('click', async (ev) => {
        ev.preventDefault();
        const color = opt.dataset.color;
        const type = opt.dataset.type; // 'tint' or 'textColor'
        const hiddenInput = this.element.querySelector(`input[name='${type}']`);

        if (hiddenInput) {
          hiddenInput.value = color;

          // Update UI
          opt.parentElement
            .querySelectorAll('.color-option')
            .forEach((o) => o.classList.remove('active'));
          opt.classList.add('active');

          // Real-time update (collaborative)
          await collaborativeUpdate(this.document.id, {
            ...this._captureUnsavedTextFields(),
            [`flags.${MODULE_ID}.${type}`]: color,
          });

          // Refresh the drawing on canvas
          const drawing = canvas.drawings.get(this.document.id);
          if (drawing) {
            await drawing.refresh();
          }
        }
      });
    });

    const form = this.element.querySelector('form');
    if (form) {
      // Handle cancel button
      const cancelButton = this.element.querySelector('.cancel-button');
      if (cancelButton) {
        cancelButton.addEventListener('click', (ev) => {
          ev.preventDefault();
          this.close();
        });
      }

      // Handle remove connection buttons
      const removeButtons = this.element.querySelectorAll(
        '.remove-connection-btn',
      );
      removeButtons.forEach((btn) => {
        btn.addEventListener('click', async (ev) => {
          ev.preventDefault();
          const index = parseInt(btn.dataset.index);
          const connections = this.document.flags[MODULE_ID]?.connections || [];
          connections.splice(index, 1);

          // Use collaborative update to remove connections (works for all users)
          await collaborativeUpdate(this.document.id, {
            ...this._captureUnsavedTextFields(),
            [`flags.${MODULE_ID}.connections`]: connections,
          });

          // Redraw connection lines
          drawAllConnectionLines();

          // Re-render the sheet to update the UI
          this.render(true);
        });
      });

      form.addEventListener(
        'submit',
        async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();

          const formData = new FormData(form);
          const data = Object.fromEntries(formData.entries());

          // Update the document flags
          const noteType = this.document.flags[MODULE_ID]?.type;
          const updates = {};

          // Only save text for notes that have text fields
          if (noteType !== 'handout' && noteType !== 'pin') {
            updates[`flags.${MODULE_ID}.text`] = data.text || '';
          }

          // Save image for photo and handout notes.
          // The image field is hidden from users without FILES_BROWSE
          // (canViewSensitive) — data.image is undefined then, and writing the
          // placeholder would wipe an image set by the GM.
          if (
            (noteType === 'photo' || noteType === 'handout') &&
            data.image !== undefined
          ) {
            updates[`flags.${MODULE_ID}.image`] =
              data.image ||
              (noteType === 'handout'
                ? 'modules/investigation-board/assets/newhandout.webp'
                : 'modules/investigation-board/assets/placeholder.webp');
          }

          if (noteType === 'media') {
            const prevMode =
              this.document.flags[MODULE_ID]?.mediaMode ??
              (!!this.document.flags[MODULE_ID]?.videoPath ? 'video' : 'audio');
            // Radio is hidden without FILES_BROWSE — fall back to the stored
            // mode so a player save doesn't silently flip the note to audio
            const newMode = data.mediaMode || prevMode;
            const modeChanged = prevMode !== newMode;

            updates[`flags.${MODULE_ID}.mediaMode`] = newMode;

            if (newMode === 'video') {
              // videoPath field is hidden without FILES_BROWSE — only write it
              // when present in the form, so player saves don't wipe GM paths.
              if (data.videoPath !== undefined) {
                updates[`flags.${MODULE_ID}.videoPath`] = data.videoPath;
              }
              // Clear the opposite path only on an actual mode switch
              if (modeChanged) {
                updates[`flags.${MODULE_ID}.audioPath`] = '';
              }
              updates[`flags.${MODULE_ID}.videoFormat`] =
                data.videoFormat || 'crt';
              updates[`flags.${MODULE_ID}.videoEffects`] = {
                rollingShutter: !!data['videoEffects.rollingShutter'],
                mechanicalSound: !!data['videoEffects.mechanicalSound'],
                trackingGlitch: !!data['videoEffects.trackingGlitch'],
                filmGrain: !!data['videoEffects.filmGrain'],
                filmGrainIntensity: num(
                  data['videoEffects.filmGrainIntensity'],
                  EFFECT_DEFAULTS.filmGrainIntensity,
                ),
                glitchIntervalMin: Math.max(
                  1,
                  num(data['videoEffects.glitchIntervalMin'], EFFECT_DEFAULTS.glitchIntervalMin, parseInt),
                ),
                glitchIntervalMax: Math.max(
                  1,
                  num(data['videoEffects.glitchIntervalMax'], EFFECT_DEFAULTS.glitchIntervalMax, parseInt),
                ),
                timestampEnabled: !!data['videoEffects.timestampEnabled'],
                recordingStartISO: data['videoEffects.recordingStartISO'] || '',
                recordingStartCenti: Math.min(
                  99,
                  Math.max(0, num(data['videoEffects.recordingStartCenti'], 0, parseInt)),
                ),
                timestampDateFormat:
                  data['videoEffects.timestampDateFormat'] || 'us',
                timestampX: num(data['videoEffects.timestampX'], 0),
                timestampY: num(data['videoEffects.timestampY'], -1),
                timestampFontSize: num(
                  data['videoEffects.timestampFontSize'],
                  EFFECT_DEFAULTS.timestampFontSize,
                  parseInt,
                ),
                timestampColor:
                  data['videoEffects.timestampColor'] || EFFECT_DEFAULTS.timestampColor,
              };
              // Only swap canvas sprite on mode change — the radio change handler
              // already handles immediate updates, but this covers Save-without-toggle.
              if (modeChanged) {
                const w = this.document.shape.width || 400;
                updates[`flags.${MODULE_ID}.image`] = getRandomVideoImage();
                updates['shape.height'] = Math.round(w * 0.571);
              }
            } else {
              // audioPath field is hidden without FILES_BROWSE — same guard
              if (data.audioPath !== undefined) {
                updates[`flags.${MODULE_ID}.audioPath`] = data.audioPath;
              }
              if (modeChanged) {
                updates[`flags.${MODULE_ID}.videoPath`] = '';
              }
              updates[`flags.${MODULE_ID}.audioEffectEnabled`] =
                !!data.audioEffectEnabled;
              if (modeChanged) {
                const w = this.document.shape.width || 400;
                updates[`flags.${MODULE_ID}.image`] = getRandomCassetteImage();
                updates['shape.height'] = Math.round(w * 0.74);
              }
            }
          }

          if (noteType === 'document') {
            updates[`flags.${MODULE_ID}.title`] = data.title || '';
            updates[`flags.${MODULE_ID}.docBackground`] = data.docBackground || 'parchment';
          }

          // Mirror text (or title, for document notes) into the top-level `name` field
          // so notes are identifiable by content in Foundry's Drawings sidebar list
          // instead of showing raw IDs. Handout/pin have no text field, so fall back
          // to the type label.
          if (noteType === 'document') {
            updates.name = (data.title || '').trim() || NOTE_TYPE_LABELS.document;
          } else if (noteType === 'handout' || noteType === 'pin') {
            updates.name = NOTE_TYPE_LABELS[noteType];
          } else {
            updates.name = (data.text || '').trim() || NOTE_TYPE_LABELS[noteType] || '';
          }

          if (data.linkedObject !== undefined) {
            updates[`flags.${MODULE_ID}.linkedObject`] = data.linkedObject;
          }

          // Save font and fontSize to note flags (skip for handouts and pins)
          if (noteType !== 'handout' && noteType !== 'pin') {
            if (data.font !== undefined) {
              updates[`flags.${MODULE_ID}.font`] = data.font;
            }

            if (data.fontSize !== undefined) {
              updates[`flags.${MODULE_ID}.fontSize`] = parseInt(data.fontSize);
            }
          }

          if (data.tint !== undefined) {
            updates[`flags.${MODULE_ID}.tint`] = data.tint;
          }

          if (data.textColor !== undefined) {
            updates[`flags.${MODULE_ID}.textColor`] = data.textColor;
          }

          // Save per-note pin image choice (all note types)
          // "" means "auto" — cleared flag triggers a new random pick on next render
          if (data.pinColor !== undefined) {
            updates[`flags.${MODULE_ID}.pinColor`] = data.pinColor;
          }

          // Process connection color changes. Re-read the live document at submit time
          // (not the array captured when the dialog opened) and only write the array
          // back if a color input actually changed — otherwise another user's connection
          // added/removed while this dialog was open gets clobbered by a stale copy.
          const liveConnections = this.document.flags[MODULE_ID]?.connections || [];
          let connectionsChanged = false;
          const connections = liveConnections.map((conn, index) => {
            const newColor = data[`connection-color-${index}`];
            if (newColor && newColor !== conn.color) {
              connectionsChanged = true;
              return { ...conn, color: newColor };
            }
            return conn;
          });

          if (connectionsChanged) {
            updates[`flags.${MODULE_ID}.connections`] = connections;
          }

          // Use collaborative update to save all changes (works for all users)
          await collaborativeUpdate(this.document.id, updates);

          // Refresh the drawing on canvas
          const drawing = canvas.drawings.get(this.document.id);
          if (drawing) {
            await drawing.refresh();
          }

          // Redraw connection lines with new colors
          drawAllConnectionLines();

          // Close the sheet
          await this.close();
        },
        true,
      );
    }
  }

  /** Read all current videoEffects values from the open form. */
  _readEffectsFromForm() {
    const g = (name) =>
      this.element.querySelector(`[name="videoEffects.${name}"]`);
    return {
      rollingShutter: g('rollingShutter')?.checked ?? false,
      mechanicalSound: g('mechanicalSound')?.checked ?? false,
      trackingGlitch: g('trackingGlitch')?.checked ?? false,
      filmGrain: g('filmGrain')?.checked ?? false,
      filmGrainIntensity: num(g('filmGrainIntensity')?.value, EFFECT_DEFAULTS.filmGrainIntensity),
      glitchIntervalMin: num(g('glitchIntervalMin')?.value, EFFECT_DEFAULTS.glitchIntervalMin, parseInt),
      glitchIntervalMax: num(g('glitchIntervalMax')?.value, EFFECT_DEFAULTS.glitchIntervalMax, parseInt),
      timestampEnabled: g('timestampEnabled')?.checked ?? false,
      recordingStartISO: g('recordingStartISO')?.value ?? '',
      recordingStartCenti: num(g('recordingStartCenti')?.value, 0, parseInt),
      timestampDateFormat:
        this.element.querySelector(
          "[name='videoEffects.timestampDateFormat']:checked",
        )?.value ?? 'us',
      timestampX: num(g('timestampX')?.value, 0),
      timestampY: num(g('timestampY')?.value, -1),
      timestampFontSize: num(g('timestampFontSize')?.value, EFFECT_DEFAULTS.timestampFontSize, parseInt),
      timestampColor: g('timestampColor')?.value || EFFECT_DEFAULTS.timestampColor,
    };
  }

  // Stop animation when dialog closes
  async _onClose(options) {
    if (this.previewSound) {
      this.previewSound.stop();
      this.previewSound = null;
    }
    stopConnectionAnimation();
    clearConnectionNumbers();
    return super._onClose?.(options);
  }

}
