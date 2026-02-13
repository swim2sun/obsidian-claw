import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { App } from "obsidian";
import type { ClawSettings } from "@/types";
import type { Skill } from "@/skills/types";
import { PROVIDER_MODELS } from "@/constants";
import {
  getVaultFiles,
  getActiveNote,
  searchVaultFiles,
  type VaultFileInfo,
} from "@/utils/vaultFiles";

export interface ImageAttachment {
  id: string;
  data: string; // base64 encoded
  mimeType: string;
  name: string;
  previewUrl: string; // data URI for <img> preview
}

// ─── Icons ────────────────────────────────────────────────────────────────

const SendIcon: React.FC = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m5 12 7-7 7 7" />
    <path d="M12 19V5" />
  </svg>
);

const StopIcon: React.FC = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
  >
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </svg>
);

const NoteIcon: React.FC = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
  </svg>
);

const ImageIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
    <circle cx="9" cy="9" r="2" />
    <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
  </svg>
);

const ChevronDownIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="m6 9 6 6 6-6" />
  </svg>
);

const CloseSmallIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 6 6 18" /><path d="m6 6 12 12" />
  </svg>
);

// ─── Types ────────────────────────────────────────────────────────────────

/** Unified hint item for the autocomplete dropdown */
interface HintItem {
  id: string;
  type: "skill" | "file" | "active-note";
  label: string;
  description: string;
  /** Data needed for insertion */
  insertText: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────

/** Shorten model name for compact display in footer */
function getShortModelName(modelId: string): string {
  // Map common long names to shorter versions
  const shortNames: Record<string, string> = {
    "gemini-2.5-pro": "Gemini 2.5 Pro",
    "gemini-2.5-flash": "Gemini 2.5 Flash",
    "gemini-2.0-flash": "Gemini 2.0 Flash",
    "gemini-2.0-flash-lite": "Gemini 2.0 Flash Lite",
    "gemini-3-flash": "Gemini 3 Flash",
    "gemini-3-pro": "Gemini 3 Pro",
    "claude-sonnet-4": "Claude Sonnet 4",
    "claude-opus-4": "Claude Opus 4",
    "claude-sonnet-4-5": "Claude 4.5 Sonnet",
    "claude-opus-4-5": "Claude 4.5 Opus",
    "claude-3-5-sonnet": "Claude 3.5 Sonnet",
    "claude-3-5-haiku": "Claude 3.5 Haiku",
    "claude-haiku-4-5": "Claude 4.5 Haiku",
    "gpt-4o": "GPT-4o",
    "gpt-4-turbo": "GPT-4 Turbo",
    "gpt-4.1": "GPT-4.1",
    "gpt-4.1-mini": "GPT-4.1 Mini",
    "o3": "o3",
    "o3-mini": "o3-mini",
    // DeepSeek
    "deepseek-chat": "DeepSeek V3",
    "deepseek-reasoner": "DeepSeek R1",
    // xAI / Grok
    "grok-3": "Grok 3",
    "grok-3-mini": "Grok 3 Mini",
    "grok-2": "Grok 2",
    // Groq
    "llama-3.3-70b-versatile": "Llama 3.3 70B",
    "llama-3.1-8b-instant": "Llama 3.1 8B",
    "mixtral-8x7b-32768": "Mixtral 8x7B",
    "gemma2-9b-it": "Gemma 2 9B",
    "qwen-qwq-32b": "QwQ 32B",
    // Mistral
    "mistral-large-latest": "Mistral Large",
    "mistral-medium-latest": "Mistral Medium",
    "mistral-small-latest": "Mistral Small",
    "codestral-latest": "Codestral",
    "devstral-small-latest": "Devstral",
  };

  // Check exact match first
  if (shortNames[modelId]) return shortNames[modelId];

  // For OpenRouter format (provider/model), show just the model part
  if (modelId.includes("/")) {
    const parts = modelId.split("/");
    const model = parts[parts.length - 1];
    return shortNames[model] || model;
  }

  // For Google Gemini preview models, strip the date suffix
  if (modelId.startsWith("gemini-")) {
    const cleaned = modelId.replace(/-preview.*$/, "");
    return shortNames[cleaned] || cleaned;
  }

  return modelId;
}

// ─── Component ────────────────────────────────────────────────────────────

interface ChatInputProps {
  onSend: (message: string, images?: ImageAttachment[]) => void;
  onStop: () => void;
  isLoading: boolean;
  settings: ClawSettings;
  app: App;
  skills?: Skill[];
  onModelChange?: (modelId: string) => void;
  contextPercent?: number;
}

export const ChatInput: React.FC<ChatInputProps> = ({
  onSend,
  onStop,
  isLoading,
  settings,
  app,
  skills = [],
  onModelChange,
  contextPercent = 0,
}) => {
  const [input, setInput] = useState("");
  const [showHints, setShowHints] = useState(false);
  const [selectedHintIndex, setSelectedHintIndex] = useState(0);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [attachedImages, setAttachedImages] = useState<ImageAttachment[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modelPickerRef = useRef<HTMLDivElement>(null);

  // Track active note for auto-include indicator
  const [activeNoteName, setActiveNoteName] = useState<string | null>(() => {
    const note = getActiveNote(app);
    return note ? note.name : null;
  });
  const [autoContextDismissed, setAutoContextDismissed] = useState(false);

  useEffect(() => {
    const updateActiveNote = () => {
      const note = getActiveNote(app);
      setActiveNoteName(note ? note.name : null);
      setAutoContextDismissed(false); // Reset dismiss when note changes
    };
    const ref = app.workspace.on("active-leaf-change", updateActiveNote);
    return () => { app.workspace.offref(ref); };
  }, [app]);

  // Cache vault files (refreshed when input changes to @)
  const [vaultFiles, setVaultFiles] = useState<VaultFileInfo[]>([]);
  const vaultFilesLoadedRef = useRef(false);

  // Load vault files lazily when user types @
  const loadVaultFiles = useCallback(() => {
    if (!vaultFilesLoadedRef.current) {
      setVaultFiles(getVaultFiles(app));
      vaultFilesLoadedRef.current = true;
    }
  }, [app]);

  // Detect which autocomplete mode we're in based on the cursor position
  const autocompleteContext = useMemo(() => {
    // Find the last trigger character before cursor or end of input
    // We check for @ trigger anywhere in the text (not just start)
    // But / skill trigger only at the start

    // Check for / skill trigger (must be at start of input)
    if (input.startsWith("/") && !input.includes(" ")) {
      return { mode: "skill" as const, query: input };
    }

    // Check for @ trigger — find the last @ that isn't inside @[[...]]
    const lastAtIndex = input.lastIndexOf("@");
    if (lastAtIndex >= 0) {
      const afterAt = input.slice(lastAtIndex + 1);
      // Don't trigger if the @ is part of a completed @[[...]] reference
      if (afterAt.includes("]]")) return null;
      // Don't trigger if there's a [ but no matching ]]
      // Allow: @, @q, @query, @[[partial
      const query = afterAt.replace(/^\[\[/, ""); // Strip leading [[
      return { mode: "file" as const, query, atIndex: lastAtIndex };
    }

    return null;
  }, [input]);

  // Generate hints based on context
  const hints: HintItem[] = useMemo(() => {
    if (!autocompleteContext) return [];

    if (autocompleteContext.mode === "skill") {
      const typed = autocompleteContext.query.toLowerCase();
      return skills
        .filter((s) => `/skill:${s.name}`.toLowerCase().startsWith(typed))
        .map((s) => ({
          id: `skill:${s.name}`,
          type: "skill" as const,
          label: `/skill:${s.name}`,
          description: s.description,
          insertText: `/skill:${s.name} `,
        }));
    }

    if (autocompleteContext.mode === "file") {
      loadVaultFiles();
      const query = autocompleteContext.query;
      const items: HintItem[] = [];

      // Add "Active Note" option at the top
      const activeNote = getActiveNote(app);
      if (activeNote && (!query || "active".startsWith(query.toLowerCase()) || activeNote.name.toLowerCase().includes(query.toLowerCase()))) {
        items.push({
          id: "active-note",
          type: "active-note",
          label: `Active: ${activeNote.name}`,
          description: activeNote.path,
          insertText: "@active ",
        });
      }

      // Search vault files
      const results = searchVaultFiles(vaultFiles, query, 8);
      for (const file of results) {
        // Use full path (without .md) for files in subdirectories to avoid ambiguity.
        // Root-level files (path === "name.md") use just the name.
        const isRootLevel = !file.path.includes("/");
        const refName = isRootLevel
          ? file.name
          : file.path.replace(/\.md$/, "");

        items.push({
          id: `file:${file.path}`,
          type: "file",
          label: file.name,
          description: file.path.includes("/") ? file.path : "",
          insertText: `@[[${refName}]] `,
        });
      }

      return items;
    }

    return [];
  }, [autocompleteContext, skills, vaultFiles, app, loadVaultFiles]);

  // Show/hide hints
  useEffect(() => {
    setShowHints(hints.length > 0);
    setSelectedHintIndex(0);
  }, [hints]);

  // Listen for focus-input event from command palette
  useEffect(() => {
    const handleFocus = () => {
      textareaRef.current?.focus();
    };
    const handleInsert = (text: string) => {
      if (text) {
        setInput((prev) => {
          const prefix = prev && !prev.endsWith(" ") && !prev.endsWith("\n") ? prev + " " : prev;
          return prefix + text;
        });
        textareaRef.current?.focus();
        // Auto-resize after inserting
        setTimeout(() => {
          if (textareaRef.current) {
            textareaRef.current.style.height = "auto";
            textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 200) + "px";
          }
        }, 50);
      }
    };

    const ref1 = (app.workspace as any).on("claw:focus-input", handleFocus);
    const ref2 = (app.workspace as any).on("claw:insert-text", handleInsert);
    return () => {
      app.workspace.offref(ref1);
      app.workspace.offref(ref2);
    };
  }, [app]);

  // Invalidate vault files cache periodically
  useEffect(() => {
    const interval = setInterval(() => {
      vaultFilesLoadedRef.current = false;
    }, 10000); // Refresh every 10s
    return () => clearInterval(interval);
  }, []);

  // ── Model picker ────────────────────────────────────────────────────

  const availableModels = useMemo(() => {
    return PROVIDER_MODELS[settings.provider] || [];
  }, [settings.provider]);

  useEffect(() => {
    if (!showModelPicker) return;
    const handler = (e: MouseEvent) => {
      if (modelPickerRef.current && !modelPickerRef.current.contains(e.target as Node)) {
        setShowModelPicker(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showModelPicker]);

  // ── Image handling ─────────────────────────────────────────────────

  const addImageFromFile = useCallback((file: File) => {
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      // Extract base64 data (remove "data:image/png;base64," prefix)
      const base64 = dataUrl.split(",")[1];
      const attachment: ImageAttachment = {
        id: crypto.randomUUID ? crypto.randomUUID() : `img-${Date.now()}-${Math.random()}`,
        data: base64,
        mimeType: file.type,
        name: file.name,
        previewUrl: dataUrl,
      };
      setAttachedImages((prev) => [...prev, attachment]);
    };
    reader.readAsDataURL(file);
  }, []);

  const removeImage = useCallback((id: string) => {
    setAttachedImages((prev) => prev.filter((img) => img.id !== id));
  }, []);

  // Handle paste events for images
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          e.preventDefault();
          const file = items[i].getAsFile();
          if (file) addImageFromFile(file);
        }
      }
    };
    textarea.addEventListener("paste", handlePaste);
    return () => textarea.removeEventListener("paste", handlePaste);
  }, [addImageFromFile]);

  // ── Drag and Drop ────────────────────────────────────────────────────
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);

      // Try to extract file references from the drop data
      const refs: string[] = [];

      // Check for Obsidian internal drag (text/plain contains the file path)
      const plainText = e.dataTransfer.getData("text/plain");

      // Check for obsidian:// URIs
      const uriList = e.dataTransfer.getData("text/uri-list") || plainText || "";

      for (const line of uriList.split("\n")) {
        const trimmed = line.trim();

        // Handle obsidian:// URIs
        if (trimmed.startsWith("obsidian://open")) {
          try {
            const url = new URL(trimmed);
            const filePath = url.searchParams.get("file");
            if (filePath) {
              const decoded = decodeURIComponent(filePath);
              const refName = decoded.replace(/\.md$/, "");
              refs.push(`@[[${refName}]]`);
            }
          } catch {
            // Ignore malformed URIs
          }
          continue;
        }

        // Handle plain vault-relative paths (e.g. "notes/my-note.md")
        if (trimmed.endsWith(".md") && !trimmed.startsWith("http")) {
          const refName = trimmed.replace(/\.md$/, "");
          refs.push(`@[[${refName}]]`);
          continue;
        }

        // Handle bare note names dragged from sidebar
        if (trimmed && !trimmed.includes("://")) {
          // Check if this is a valid vault file
          const file =
            app.vault.getAbstractFileByPath(trimmed) ||
            app.vault.getAbstractFileByPath(trimmed + ".md");
          if (file) {
            const refName = trimmed.replace(/\.md$/, "");
            refs.push(`@[[${refName}]]`);
          }
        }
      }

      // Check for dropped image files
      if (e.dataTransfer.files) {
        for (let i = 0; i < e.dataTransfer.files.length; i++) {
          const file = e.dataTransfer.files[i];
          if (file.type.startsWith("image/")) {
            addImageFromFile(file);
          }
        }
      }

      if (refs.length > 0) {
        setInput((prev) => {
          const prefix = prev && !prev.endsWith(" ") ? prev + " " : prev;
          return prefix + refs.join(" ") + " ";
        });
        textareaRef.current?.focus();
      }
    },
    [app, addImageFromFile]
  );

  const handleSend = useCallback(() => {
    if ((input.trim() || attachedImages.length > 0) && !isLoading) {
      onSend(input, attachedImages.length > 0 ? attachedImages : undefined);
      setInput("");
      setAttachedImages([]);
      setShowHints(false);
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    }
  }, [input, attachedImages, isLoading, onSend]);

  const selectHint = useCallback(
    (hint: HintItem) => {
      if (autocompleteContext?.mode === "skill") {
        // Replace entire input with the skill command
        setInput(hint.insertText);
      } else if (autocompleteContext?.mode === "file") {
        // Replace from the @ position to end with the file reference
        const before = input.slice(0, autocompleteContext.atIndex);
        setInput(before + hint.insertText);
      }
      setShowHints(false);
      textareaRef.current?.focus();
    },
    [autocompleteContext, input]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // Handle hint navigation
      if (showHints && hints.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedHintIndex((prev) =>
            prev < hints.length - 1 ? prev + 1 : 0
          );
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedHintIndex((prev) =>
            prev > 0 ? prev - 1 : hints.length - 1
          );
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          selectHint(hints[selectedHintIndex]);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setShowHints(false);
          return;
        }
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend, showHints, hints, selectedHintIndex, selectHint]
  );

  const handleInput = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setInput(e.target.value);
      const textarea = e.target;
      textarea.style.height = "auto";
      textarea.style.height = Math.min(textarea.scrollHeight, 200) + "px";
    },
    []
  );

  return (
    <div className="claw-input">
      {/* Hidden file input for image picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files) {
            for (let i = 0; i < e.target.files.length; i++) {
              addImageFromFile(e.target.files[i]);
            }
          }
          e.target.value = ""; // Reset so same file can be re-selected
        }}
      />

      {/* Model picker dropdown — rendered outside input-container to avoid clipping */}
      {showModelPicker && availableModels.length > 0 && (
        <div className="claw-model-picker-overlay" ref={modelPickerRef}>
          {availableModels.map((model) => (
            <button
              key={model.id}
              className={`claw-model-option ${model.id === settings.modelId ? "active" : ""}`}
              onClick={() => {
                if (onModelChange) onModelChange(model.id);
                setShowModelPicker(false);
              }}
            >
              <span className="claw-model-option-name">{model.name}</span>
              {model.id === settings.modelId && (
                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Unified autocomplete hints */}
      {showHints && (
        <div className="claw-hints-dropdown">
          {hints.map((hint, index) => (
            <div
              key={hint.id}
              className={`claw-hint-item ${
                index === selectedHintIndex ? "selected" : ""
              }`}
              onClick={() => selectHint(hint)}
              onMouseEnter={() => setSelectedHintIndex(index)}
            >
              {hint.type === "skill" ? (
                <span className="claw-hint-icon">⚡</span>
              ) : hint.type === "active-note" ? (
                <span className="claw-hint-icon claw-hint-icon-active">★</span>
              ) : (
                <span className="claw-hint-icon"><NoteIcon /></span>
              )}
              <div className="claw-hint-content">
                <span className="claw-hint-label">{hint.label}</span>
                {hint.description && (
                  <span className="claw-hint-desc">{hint.description}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Input container with border */}
      <div
        className={`claw-input-container ${isDragOver ? "drag-over" : ""}`}
        onDragOver={handleDragOver}
        onDragEnter={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isDragOver && (
          <div className="claw-drop-overlay">
            Drop to reference note or image
          </div>
        )}
        {/* Auto-include active note indicator */}
        {settings.autoIncludeActiveNote && activeNoteName && !autoContextDismissed && (
          <div className="claw-auto-context-tag">
            <NoteIcon />
            <span className="claw-auto-context-name">{activeNoteName}</span>
            <span className="claw-auto-context-badge">auto</span>
            <button
              className="claw-auto-context-close"
              onClick={() => setAutoContextDismissed(true)}
              title="Dismiss auto-context for this message"
              aria-label="Dismiss"
            >
              <CloseSmallIcon />
            </button>
          </div>
        )}

        {/* Image thumbnails */}
        {attachedImages.length > 0 && (
          <div className="claw-image-thumbnails">
            {attachedImages.map((img) => (
              <div key={img.id} className="claw-image-thumb">
                <img src={img.previewUrl} alt={img.name} />
                <button
                  className="claw-image-thumb-remove"
                  onClick={() => removeImage(img.id)}
                  title="Remove image"
                  aria-label="Remove image"
                >
                  <CloseSmallIcon />
                </button>
              </div>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          value={input}
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          placeholder="Ask anything... (@ notes, / skills, paste images)"
          className="claw-textarea"
          rows={1}
          disabled={isLoading}
        />

        {/* Bottom bar: model selector + context + actions + send */}
        <div className="claw-input-footer">
          {/* Left side: model selector + image button + context */}
          <div className="claw-input-footer-left">
            {/* Model selector — pill button style */}
            {onModelChange && (
              <div className="claw-footer-model-wrap" ref={modelPickerRef}>
                <button
                  className="claw-footer-model-btn"
                  onClick={() => setShowModelPicker(!showModelPicker)}
                  title={`${settings.modelId} — Click to switch`}
                >
                  <span className="claw-model-name">{getShortModelName(settings.modelId)}</span>
                  <ChevronDownIcon />
                </button>
              </div>
            )}

            {/* Context percentage indicator */}
            {contextPercent > 0 && (
              <div
                className={`claw-context-indicator ${
                  contextPercent >= 80 ? "warning" : contextPercent >= 60 ? "moderate" : ""
                }`}
                title={`Context window usage: ${contextPercent}%`}
              >
                <div className="claw-context-bar">
                  <div
                    className="claw-context-bar-fill"
                    style={{ width: `${contextPercent}%` }}
                  />
                </div>
                <span className="claw-context-text">{contextPercent}%</span>
              </div>
            )}
          </div>

          {/* Right side: image + send/stop */}
          <div className="claw-input-footer-right">
            {/* Image attach button */}
            <button
              className="claw-footer-action-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Attach image (or paste Ctrl+V)"
              aria-label="Attach image"
            >
              <ImageIcon />
            </button>
            {isLoading ? (
              <button
                onClick={onStop}
                className="claw-send-btn stop"
                title="Stop generation"
                aria-label="Stop generation"
              >
                <StopIcon />
              </button>
            ) : (
              <button
                onClick={handleSend}
                disabled={!input.trim() && attachedImages.length === 0}
                className="claw-send-btn"
                title="Send message (Enter)"
                aria-label="Send message"
              >
                <SendIcon />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
