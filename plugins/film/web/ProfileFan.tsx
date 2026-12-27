import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { t } from "@/core/i18n/strings.it";
import { ErrorBanner } from "@/core/ui";
import type { FilmProfileDto } from "./api";
import { ProfileIconGraphic, profileIconKey } from "./profileIcons";
import "./profileFan.css";

export const PROFILE_FAN_SETTLE_MS = 500;
const DRAG_THRESHOLD_PX = 4;
const DRAG_PX_PER_CARD = 92;
const VELOCITY_SNAP_THRESHOLD = 0.35;
const WHEEL_SNAP_DEBOUNCE_MS = 90;
const DEFAULT_STAGE_WIDTH = 420;

export interface ProfileFanProps {
  profiles: FilmProfileDto[];
  activeProfileId: string | null;
  switchingId?: string | null;
  pending?: boolean;
  error?: string | null;
  notice?: string | null;
  onSelect: (profileId: string) => void;
}

interface DragState {
  pointerId: number;
  startX: number;
  lastX: number;
  lastTime: number;
  vx: number;
  startRotation: number;
  moved: boolean;
  targetProfileId: string | null;
}

function normalizeRel(index: number, rot: number, n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return index - rot;
  let rel = (index - rot) % n;
  if (rel > n / 2) rel -= n;
  if (rel < -n / 2) rel += n;
  return rel;
}

function resolveActiveProfile(
  profiles: FilmProfileDto[],
  activeProfileId: string | null,
): FilmProfileDto | null {
  if (profiles.length === 0) return null;
  return (
    profiles.find((p) =>
      activeProfileId !== null ? p.id === activeProfileId : p.attivo,
    ) ??
    profiles[0] ??
    null
  );
}

function computeFanTransform(
  rel: number,
  stageWidth: number,
  n: number,
): {
  transform: string;
  opacity: number;
  zIndex: number;
  pointerEvents: "auto" | "none";
  isFront: boolean;
  isLeft: boolean;
} {
  const absRel = Math.abs(rel);
  const radiusScale = stageWidth < 360 ? 0.78 : 1;
  const baseRadius = 292 * radiusScale;
  const maxVisible = n >= 4 ? 2.25 : 1.55;

  let angle: number;
  let x: number;
  let y: number;
  let scale: number;
  let opacity: number;

  if (absRel <= 1) {
    angle = rel * 16;
    const rad = (angle * Math.PI) / 180;
    x = Math.sin(rad) * baseRadius;
    y = (1 - Math.cos(rad)) * baseRadius;
    scale = 1 - absRel * 0.1;
    opacity = 1 - absRel * 0.3;
  } else {
    const extra = absRel - 1;
    const sign = Math.sign(rel);
    angle = sign * (16 + Math.min(extra, 1.2) * 8);
    const rad1 = (16 * Math.PI) / 180;
    const x1 = Math.sin(rad1) * baseRadius;
    const y1 = (1 - Math.cos(rad1)) * baseRadius;
    x = sign * (x1 + extra * 34 * radiusScale);
    y = y1 + extra * 14;
    scale = Math.max(0.76, 0.9 - extra * 0.1);
    opacity = absRel > maxVisible ? 0 : Math.max(0, 0.7 - extra * 0.44);
  }

  return {
    transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${angle.toFixed(2)}deg) scale(${scale.toFixed(3)})`,
    opacity,
    zIndex: 100 - Math.round(absRel * 22),
    pointerEvents: absRel > maxVisible ? "none" : "auto",
    isFront: absRel < 0.5,
    isLeft: rel < 0,
  };
}

/**
 * Selettore profili a ventaglio circolare approvato in Opzione D (Space Grotesk).
 * Sostituisce il vecchio `CompactProfileSelector` + foglio «Cambia profilo».
 */
export function ProfileFan({
  profiles,
  activeProfileId,
  switchingId = null,
  pending = false,
  error = null,
  notice = null,
  onSelect,
}: ProfileFanProps) {
  const activeProfile = resolveActiveProfile(profiles, activeProfileId);
  const resolvedActiveId = activeProfile?.id ?? null;
  const activeIndex = Math.max(
    0,
    profiles.findIndex((p) => p.id === resolvedActiveId),
  );
  const isBusy = pending || switchingId !== null;

  const [rotation, setRotation] = useState(activeIndex);
  const [animating, setAnimating] = useState(false);
  const [pendingProfileId, setPendingProfileId] = useState<string | null>(null);
  const [pendingNonce, setPendingNonce] = useState(0);
  const [stageWidth, setStageWidth] = useState(DEFAULT_STAGE_WIDTH);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const rotationRef = useRef(rotation);
  const profilesRef = useRef(profiles);
  const activeIdRef = useRef(resolvedActiveId);
  const pendingIdRef = useRef(pendingProfileId);
  const onSelectRef = useRef(onSelect);
  const activateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const pointerHandledClickRef = useRef(false);
  const prevBusyRef = useRef(isBusy);

  rotationRef.current = rotation;
  profilesRef.current = profiles;
  activeIdRef.current = resolvedActiveId;
  pendingIdRef.current = pendingProfileId;
  onSelectRef.current = onSelect;

  const clearActivateTimer = useCallback(() => {
    if (activateTimerRef.current !== null) {
      clearTimeout(activateTimerRef.current);
      activateTimerRef.current = null;
    }
  }, []);

  const clearWheelTimer = useCallback(() => {
    if (wheelTimerRef.current !== null) {
      clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
    }
  }, []);

  // Cleanup timer allo smontaggio.
  useEffect(() => {
    return () => {
      clearActivateTimer();
      clearWheelTimer();
    };
  }, [clearActivateTimer, clearWheelTimer]);

  // Osserva la larghezza reale della stage (es. 320px vs 420px vs 640px).
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const nextWidth = el.getBoundingClientRect().width;
      if (nextWidth > 0) setStageWidth(nextWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setStageWidth(entry.contentRect.width);
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Quando cambia il profilo attivo esterno (commit o aggiunta/rimozione), riallinea il mazzo.
  useEffect(() => {
    if (dragStateRef.current) return;
    clearActivateTimer();
    setPendingProfileId(null);
    setAnimating(false);
    setRotation(activeIndex);
  }, [activeIndex, clearActivateTimer, profiles.length, resolvedActiveId]);

  // Se la mutazione fallisce o termina senza aggiornare l'attivo, annulla lo stato pending.
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = isBusy;

    if (error) {
      clearActivateTimer();
      setPendingProfileId(null);
      setAnimating(true);
      setRotation(activeIndex);
      return;
    }
    if (wasBusy && !isBusy && pendingIdRef.current && pendingIdRef.current !== resolvedActiveId) {
      clearActivateTimer();
      setPendingProfileId(null);
      setAnimating(true);
      setRotation(activeIndex);
    }
  }, [activeIndex, clearActivateTimer, error, isBusy, resolvedActiveId]);

  const scheduleActivate = useCallback(
    (targetId: string) => {
      clearActivateTimer();
      if (targetId === activeIdRef.current) {
        setPendingProfileId(null);
        return;
      }
      setPendingProfileId(targetId);
      setPendingNonce((n) => n + 1);
      activateTimerRef.current = setTimeout(() => {
        activateTimerRef.current = null;
        if (targetId === activeIdRef.current) {
          setPendingProfileId(null);
          return;
        }
        onSelectRef.current(targetId);
      }, PROFILE_FAN_SETTLE_MS);
    },
    [clearActivateTimer],
  );

  const snapToNearest = useCallback(
    (velocityPxMs = 0) => {
      const list = profilesRef.current;
      const n = list.length;
      if (n <= 1) return;
      let target = Math.round(rotationRef.current);
      if (Math.abs(velocityPxMs) > VELOCITY_SNAP_THRESHOLD) {
        target =
          velocityPxMs < 0
            ? Math.ceil(rotationRef.current)
            : Math.floor(rotationRef.current);
      }
      const nextRot =
        n === 2
          ? Math.max(0, Math.min(1, target))
          : ((target % n) + n) % n;
      setAnimating(true);
      setRotation(nextRot);
      const targetProfile = list[nextRot];
      if (targetProfile) {
        scheduleActivate(targetProfile.id);
      }
    },
    [scheduleActivate],
  );

  const rotateStep = useCallback(
    (dir: -1 | 1) => {
      const list = profilesRef.current;
      const n = list.length;
      if (n <= 1 || isBusy) return;
      clearActivateTimer();
      const base = Math.round(rotationRef.current);
      const nextRot =
        n === 2
          ? Math.max(0, Math.min(1, base + dir))
          : (((base + dir) % n) + n) % n;
      setAnimating(true);
      setRotation(nextRot);
      const targetProfile = list[nextRot];
      if (targetProfile) {
        scheduleActivate(targetProfile.id);
      }
    },
    [clearActivateTimer, isBusy, scheduleActivate],
  );

  const rotateToProfile = useCallback(
    (profileId: string) => {
      const list = profilesRef.current;
      const n = list.length;
      if (n <= 1 || isBusy) return;
      const idx = list.findIndex((p) => p.id === profileId);
      if (idx < 0) return;
      clearActivateTimer();
      let nextRot: number;
      if (n === 2) {
        nextRot = idx;
      } else {
        const current = ((Math.round(rotationRef.current) % n) + n) % n;
        let delta = idx - current;
        if (delta > n / 2) delta -= n;
        if (delta < -n / 2) delta += n;
        nextRot = (((current + delta) % n) + n) % n;
      }
      setAnimating(true);
      setRotation(nextRot);
      scheduleActivate(profileId);
    },
    [clearActivateTimer, isBusy, scheduleActivate],
  );

  // Gestione wheel non-passive per impedire lo scroll orizzontale durante il gesto.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const handleWheel = (event: WheelEvent) => {
      const n = profilesRef.current.length;
      if (n <= 1 || isBusy) return;
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (!horizontal && !event.shiftKey) return;
      event.preventDefault();
      const delta = horizontal ? event.deltaX : event.deltaY;
      if (!delta) return;
      clearActivateTimer();
      setPendingProfileId(null);
      setAnimating(false);
      let nextRot = rotationRef.current + delta / 160;
      if (n === 2) nextRot = Math.max(-0.2, Math.min(1.2, nextRot));
      rotationRef.current = nextRot;
      setRotation(nextRot);
      clearWheelTimer();
      wheelTimerRef.current = setTimeout(() => {
        wheelTimerRef.current = null;
        snapToNearest(0);
      }, WHEEL_SNAP_DEBOUNCE_MS);
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [clearActivateTimer, clearWheelTimer, isBusy, snapToNearest]);

  // Drag orizzontale con pointer capture + resistenza ai bordi per n=2.
  const finishDrag = useCallback(
    (pointerId: number) => {
      const state = dragStateRef.current;
      if (!state || state.pointerId !== pointerId) return;
      dragStateRef.current = null;
      const stage = stageRef.current;
      if (stage) {
        try {
          stage.releasePointerCapture(pointerId);
        } catch {
          // Ignore se non catturato (es. eventi sintetici nei test).
        }
      }
      if (!state.moved) {
        if (state.targetProfileId) {
          pointerHandledClickRef.current = true;
          setTimeout(() => {
            pointerHandledClickRef.current = false;
          }, 0);
          rotateToProfile(state.targetProfileId);
        }
        return;
      }
      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      snapToNearest(state.vx);
    },
    [rotateToProfile, snapToNearest],
  );

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state || event.pointerId !== state.pointerId) return;
      const dx = event.clientX - state.startX;
      if (Math.abs(dx) > DRAG_THRESHOLD_PX) state.moved = true;
      if (!state.moved) return;

      const now = performance.now();
      const dt = Math.max(1, now - state.lastTime);
      state.vx = (event.clientX - state.lastX) / dt;
      state.lastX = event.clientX;
      state.lastTime = now;

      let nextRot = state.startRotation - dx / DRAG_PX_PER_CARD;
      if (profilesRef.current.length === 2) {
        if (nextRot < 0) nextRot = nextRot * 0.25;
        if (nextRot > 1) nextRot = 1 + (nextRot - 1) * 0.25;
      }
      rotationRef.current = nextRot;
      setRotation(nextRot);
    };

    const onUp = (event: PointerEvent) => finishDrag(event.pointerId);
    const onCancel = (event: PointerEvent) => finishDrag(event.pointerId);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [finishDrag]);

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || profiles.length <= 1 || isBusy) return;
    clearActivateTimer();
    setPendingProfileId(null);
    setAnimating(false);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore ambienti senza pointer capture.
    }
    const targetCard = (event.target as HTMLElement | null)?.closest?.(
      "[data-profile-id]",
    ) as HTMLElement | null;
    dragStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      lastX: event.clientX,
      lastTime: performance.now(),
      vx: 0,
      startRotation: rotationRef.current,
      moved: false,
      targetProfileId: targetCard?.dataset.profileId ?? null,
    };
  };

  const handleStageClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const handleStageKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (profiles.length <= 1 || isBusy) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      rotateStep(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      rotateStep(1);
    } else if (event.key === "Home") {
      event.preventDefault();
      const first = profiles[0];
      if (first) rotateToProfile(first.id);
    } else if (event.key === "End") {
      event.preventDefault();
      const last = profiles[profiles.length - 1];
      if (last) rotateToProfile(last.id);
    }
  };

  const liveText = isBusy
    ? t("film.profileSwitching")
    : activeProfile
      ? t("film.profileActiveAnnouncement", { nome: activeProfile.name })
      : "";

  if (profiles.length === 0) {
    return (
      <section className="space-y-2" data-testid="film-profile-fan-empty">
        <p className="py-2 text-meta text-secondary">{t("film.profilesEmpty")}</p>
        {error ? <ErrorBanner message={error} /> : null}
      </section>
    );
  }

  return (
    <section className="space-y-2" data-testid="film-profile-fan">
      <div className="profile-carousel">
        <div
          ref={stageRef}
          data-testid="film-profile-stage"
          className={`profile-stage${animating ? " is-animating" : ""}`}
          role="group"
          aria-label={t("film.profileFanAria")}
          aria-busy={isBusy || undefined}
          tabIndex={0}
          data-single={profiles.length <= 1 ? "true" : "false"}
          data-switching={isBusy ? "true" : "false"}
          onPointerDown={handleStagePointerDown}
          onClickCapture={handleStageClickCapture}
          onKeyDown={handleStageKeyDown}
        >
          {profiles.map((profile, index) => {
            const rel = normalizeRel(index, rotation, profiles.length);
            const fan = computeFanTransform(rel, stageWidth, profiles.length);
            const isActive = profile.id === resolvedActiveId;
            const isLong = profile.name.length > 12;
            const icon = profileIconKey(profile);
            const ariaLabel = isActive
              ? t("film.profileCardActiveAria", { nome: profile.name })
              : profile.name;

            return (
              <button
                key={profile.id}
                type="button"
                data-profile-id={profile.id}
                data-active={isActive ? "true" : "false"}
                aria-pressed={isActive}
                aria-label={ariaLabel}
                disabled={isBusy && switchingId !== profile.id}
                onClick={(event) => {
                  // Da tastiera (detail===0) attiva la rotazione; con mouse/touch ci pensa pointerup
                  // dopo aver verificato che non fosse un drag. In fallback per click sintetici
                  // (.click() nei test senza pointerdown), ruota comunque una sola volta.
                  if (suppressClickRef.current || pointerHandledClickRef.current) return;
                  if (event.detail === 0 || !dragStateRef.current) {
                    rotateToProfile(profile.id);
                  }
                }}
                className={[
                  "profile-card",
                  fan.isFront ? "is-front" : "",
                  fan.isLeft ? "is-left" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={{
                  transform: fan.transform,
                  opacity: fan.opacity,
                  zIndex: fan.zIndex,
                  pointerEvents: fan.pointerEvents,
                }}
              >
                <ProfileIconGraphic icon={icon} className="profile-art" />
                <span
                  className="profile-name"
                  data-long={isLong ? "true" : "false"}
                >
                  {profile.name}
                </span>
              </button>
            );
          })}
        </div>

        <div
          className="profile-dots"
          data-testid="film-profile-dots"
          role="group"
          aria-label={t("film.profileDotsAria")}
          hidden={profiles.length <= 1}
        >
          {profiles.map((profile) => {
            const isPending =
              pendingProfileId === profile.id &&
              profile.id !== resolvedActiveId;
            const isActive =
              profile.id === resolvedActiveId && pendingProfileId === null;
            return (
              <button
                key={profile.id}
                type="button"
                data-dot-profile-id={profile.id}
                data-active={isActive ? "true" : "false"}
                data-pending={isPending ? "true" : "false"}
                aria-current={isActive ? "true" : undefined}
                aria-label={t("film.profileDotAria", { nome: profile.name })}
                disabled={isBusy}
                onClick={() => rotateToProfile(profile.id)}
                className="profile-dot"
              >
                <span className="dot-pill">
                  <span
                    key={isPending ? `${profile.id}-${pendingNonce}` : profile.id}
                    className="dot-fill"
                  />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <span className="sr-only" role="status" aria-live="polite" data-testid="film-profile-live">
        {liveText}
      </span>

      {notice ? (
        <div
          role="status"
          className="border-l-2 border-accent py-0.5 pl-3 text-micro text-secondary"
        >
          {notice}
        </div>
      ) : null}

      {error ? <ErrorBanner message={error} /> : null}
    </section>
  );
}
