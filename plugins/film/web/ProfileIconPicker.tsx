import { useEffect, useRef, useState } from "react";
import { t } from "@/core/i18n/strings.it";
import { ErrorBanner, ResponsiveSheet } from "@/core/ui";
import type { FilmProfileDto } from "./api";
import {
  PROFILE_ICON_KEYS,
  PROFILE_ICON_LABELS,
  ProfileIconGraphic,
  profileIconKey,
  type ProfileIconKey,
} from "./profileIcons";
import "./profileFan.css";

const GRID_COLUMNS = 5;

export interface ProfileIconPickerGridProps {
  value: ProfileIconKey;
  disabled?: boolean;
  onChange: (icon: ProfileIconKey) => void;
  autoFocusSelected?: boolean;
}

/**
 * Griglia 5x4 delle 20 icone profilo (Fluent Emoji Flat in scala di grigi).
 * Target di ogni pulsante >= 44x44px, navigazione da tastiera con frecce e didascalia in italiano.
 */
export function ProfileIconPickerGrid({
  value,
  disabled = false,
  onChange,
  autoFocusSelected = false,
}: ProfileIconPickerGridProps) {
  const [captionKey, setCaptionKey] = useState<ProfileIconKey>(value);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    setCaptionKey(value);
  }, [value]);

  useEffect(() => {
    if (!autoFocusSelected) return;
    const idx = PROFILE_ICON_KEYS.indexOf(value);
    const target = buttonRefs.current[idx >= 0 ? idx : 0];
    target?.focus();
  }, [autoFocusSelected, value]);

  const handleKeyDown = (index: number, key: string) => {
    const total = PROFILE_ICON_KEYS.length;
    let next: number | null = null;
    if (key === "ArrowRight") next = (index + 1) % total;
    else if (key === "ArrowLeft") next = (index - 1 + total) % total;
    else if (key === "ArrowDown") next = (index + GRID_COLUMNS) % total;
    else if (key === "ArrowUp") next = (index - GRID_COLUMNS + total) % total;
    if (next !== null) {
      buttonRefs.current[next]?.focus();
      return true;
    }
    return false;
  };

  return (
    <div className="space-y-2">
      <div
        className="grid grid-cols-5 gap-1.5"
        role="group"
        aria-label={t("film.profileIconPickerAria")}
        data-testid="film-profile-icon-grid"
      >
        {PROFILE_ICON_KEYS.map((iconKey, idx) => {
          const selected = iconKey === value;
          const label = PROFILE_ICON_LABELS[iconKey];
          return (
            <button
              key={iconKey}
              ref={(el) => {
                buttonRefs.current[idx] = el;
              }}
              type="button"
              data-icon-key={iconKey}
              aria-label={label}
              aria-pressed={selected}
              disabled={disabled}
              onMouseEnter={() => setCaptionKey(iconKey)}
              onFocus={() => setCaptionKey(iconKey)}
              onClick={() => onChange(iconKey)}
              onKeyDown={(event) => {
                if (handleKeyDown(idx, event.key)) {
                  event.preventDefault();
                }
              }}
              className={
                selected
                  ? "profile-picker-btn tap-target flex h-11 min-h-[44px] w-full cursor-pointer items-center justify-center rounded-control border border-accent-border bg-accent-soft transition-colors disabled:cursor-wait disabled:opacity-50"
                  : "profile-picker-btn tap-target flex h-11 min-h-[44px] w-full cursor-pointer items-center justify-center rounded-control border border-transparent bg-transparent transition-colors hover:bg-elevated focus-visible:bg-elevated disabled:cursor-wait disabled:opacity-50"
              }
            >
              <ProfileIconGraphic icon={iconKey} className="profile-picker-icon" />
            </button>
          );
        })}
      </div>
      <p
        data-testid="film-profile-icon-caption"
        className="min-h-4 text-center text-data text-muted"
      >
        {PROFILE_ICON_LABELS[captionKey]}
      </p>
    </div>
  );
}

export interface ProfileIconPickerSheetProps {
  profile: FilmProfileDto | null;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSelect: (profileId: string, icon: ProfileIconKey) => Promise<boolean>;
}

/**
 * Foglio accessibile (ResponsiveSheet con focus trap, Esc e click fuori) per cambiare
 * l'icona di un profilo dalle Impostazioni.
 */
export function ProfileIconPickerSheet({
  profile,
  submitting,
  error,
  onClose,
  onSelect,
}: ProfileIconPickerSheetProps) {
  const currentIcon = profileIconKey(profile);

  return (
    <ResponsiveSheet
      open={profile !== null}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={
        profile
          ? t("film.profileIconPickerTitle", { nome: profile.name })
          : t("film.profileIconLabel")
      }
    >
      <div className="space-y-3" data-testid="film-icon-picker-sheet">
        <ProfileIconPickerGrid
          value={currentIcon}
          disabled={submitting}
          autoFocusSelected={profile !== null}
          onChange={(icon) => {
            if (!profile || submitting) return;
            void onSelect(profile.id, icon).then((ok) => {
              if (ok) onClose();
            });
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
      </div>
    </ResponsiveSheet>
  );
}
