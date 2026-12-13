import fs from "node:fs";
const p = "web/src/core/chat/ChatWorkspace.tsx";
let s = fs.readFileSync(p, "utf8");

// allegato
s = s.replace(
  `          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label={t("chat.attachmentAttach")}
            title={t("chat.attachmentAttach")}
            className="relative mb-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-secondary after:absolute after:-inset-1 after:content-[''] transition-colors hover:bg-elevated hover:text-primary"
          >
            <Paperclip className="h-4 w-4" />
          </button>`,
  `          <IconButton
            variant="ghost"
            onClick={() => fileInputRef.current?.click()}
            aria-label={t("chat.attachmentAttach")}
            title={t("chat.attachmentAttach")}
            className="mb-0.5"
          >
            <Paperclip className="h-4 w-4" />
          </IconButton>`,
);

// microfono (posto riservato)
s = s.replace(
  `          <button
            type="button"
            disabled
            aria-disabled="true"
            aria-label={t("chat.voiceAria")}
            title={t("chat.voiceSoon")}
            className="relative mb-0.5 inline-flex h-9 w-9 shrink-0 cursor-not-allowed items-center justify-center rounded-full bg-elevated text-muted opacity-60"
          >
            <Mic className="h-4 w-4" />
          </button>`,
  `          <IconButton
            variant="surface"
            disabled
            aria-disabled="true"
            aria-label={t("chat.voiceAria")}
            title={t("chat.voiceSoon")}
            className="mb-0.5 opacity-60"
          >
            <Mic className="h-4 w-4" />
          </IconButton>`,
);

// invio
s = s.replace(
  `            <button
              type="submit"
              disabled={(!input.trim() && pendingFiles.length === 0) || uploadingFiles > 0}
              aria-label={t("chat.sendAria")}
              title={
                isStreaming ? t("chat.sendSteerTitle") : t("chat.sendAria")
              }
              className="relative mb-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg after:absolute after:-inset-1 after:content-[''] shadow-soft transition-colors enabled:hover:opacity-90 disabled:cursor-not-allowed disabled:bg-elevated disabled:text-muted disabled:shadow-none"
            >
              <Send className="h-4 w-4" />
            </button>`,
  `            <IconButton
              type="submit"
              variant="accent"
              disabled={(!input.trim() && pendingFiles.length === 0) || uploadingFiles > 0}
              aria-label={t("chat.sendAria")}
              title={isStreaming ? t("chat.sendSteerTitle") : t("chat.sendAria")}
              className="mb-0.5"
            >
              <Send className="h-4 w-4" />
            </IconButton>`,
);
fs.writeFileSync(p, s);
console.log("composer: 3 icone → IconButton");
