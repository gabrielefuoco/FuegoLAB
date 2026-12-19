import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { t } from "@/core/i18n/strings.it";
import { Chip } from "@/core/ui";
import {
  MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
  MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
  MEDIA_COLLECTION_ACTION_TYPE,
  MEDIA_LIKE_ACTION_TYPE,
  MEDIA_MUSIC_PROPOSAL_ACTION_TYPE,
  accountLibraryOperationHeader,
  accountPlaylistOperationHeader,
  artistsOf,
  collectionOperationHeader,
  likeOperationHeader,
  limitTitles,
  musicProposalHeader,
  musicProposalSummary,
  privacyLabel,
  trackArtistLine,
  tracksOf,
  type MediaAccountLibraryProposalPayloadView,
  type MediaAccountPlaylistProposalPayloadView,
  type MediaCollectionProposalPayloadView,
  type MediaLikeProposalPayloadView,
  type MediaMusicProposalPayloadView,
  type MediaProposalResultView,
  type MediaProposalTrackView,
} from "../proposalLabels";

/**
 * La nota arriva dal modello: a volte è JSON-escaped (con i backslash davanti alle
 * virgolette). Si mostra come l'ha pensata una persona (QA UI 2026-12-18).
 */
function testoNota(note: string | null | undefined): string {
  if (typeof note !== "string") return "";
  return note.trim().replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}

/**
 * Le card HITL di Media (ticket 200): `media.collection` e `media.like`.
 *
 * La proposta nasce nel motore (198) e vive in `pending_actions`; qui c'è solo la resa
 * grafica: **titoli, non id** (i brani sono già nel payload con titolo e artisti), cosa
 * cambia in chiaro, e la ricevuta di quello che è stato fatto davvero.
 */

function trackCountLabel(count: number): string {
  return count === 1
    ? t("media.receiptTrackOne")
    : t("media.receiptTracksCount", { count });
}

function artistCountLabel(count: number): string {
  return count === 1
    ? t("media.receiptArtistOne")
    : t("media.receiptArtistsCount", { count });
}

function TrackList({ tracks }: { tracks: MediaProposalTrackView[] }) {
  const { visible, hiddenCount } = limitTitles(tracks);
  if (tracks.length === 0) return null;
  return (
    <ul className="divide-y divide-subtle border-y border-subtle">
      {visible.map((track, index) => {
        const artists = trackArtistLine(track);
        return (
          <li
            key={`${track.videoId}-${index}`}
            className="flex min-w-0 items-baseline justify-between gap-2 py-1.5"
          >
            <span className="min-w-0 flex-1 truncate text-meta text-primary">
              {track.title}
            </span>
            {artists ? (
              <span className="shrink-0 truncate text-micro text-muted">
                {artists}
              </span>
            ) : null}
          </li>
        );
      })}
      {hiddenCount > 0 ? (
        <li className="py-1.5 text-micro text-muted">
          {t("media.tracksMore", { count: hiddenCount })}
        </li>
      ) : null}
    </ul>
  );
}

function CollectionProposalBody({
  draft,
}: HitlCardBodyProps<MediaCollectionProposalPayloadView>) {
  const operation = draft.operation ?? null;
  const tracks = tracksOf(draft);
  const privacy = privacyLabel(draft.privacy);
  const isUpdateOnly = operation === "update";
  const name = draft.name?.trim() || null;
  const title = name ?? t("media.collectionNameFallback");

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="truncate text-body font-semibold text-primary">
            {title}
          </span>
          {privacy ? <Chip size="sm">{privacy}</Chip> : null}
          {draft.remotePlaylistId ? (
            <Chip size="sm" tone="accent">
              {t("media.youtubeMusicLinked")}
            </Chip>
          ) : null}
        </div>
        {isUpdateOnly && !name ? (
          <p className="mt-1 text-meta text-secondary">
            {t("media.collectionNameUpdating")}
          </p>
        ) : null}
        {draft.description?.trim() ? (
          <p className="mt-1 whitespace-pre-line text-meta text-secondary">
            {draft.description.trim()}
          </p>
        ) : null}
        {draft.remotePlaylistId ? (
          <p className="mt-1 break-all text-micro text-muted">
            {t("media.collectionRemoteLink", { id: draft.remotePlaylistId })}
          </p>
        ) : null}
      </div>

      <TrackList tracks={tracks} />

      {testoNota(draft.note) ? (
        <p className="text-meta text-muted">{testoNota(draft.note)}</p>
      ) : null}
    </div>
  );
}

function CollectionProposalReceipt({
  action,
}: {
  action: PendingAction<MediaCollectionProposalPayloadView>;
}) {
  const payload = action.payload ?? {};
  const result = (action.result ?? null) as MediaProposalResultView | null;
  const operation = result?.operation ?? payload.operation ?? null;
  const name =
    result?.name?.trim() ||
    payload.name?.trim() ||
    t("media.collectionNameFallback");
  const count =
    result?.tracks?.count ??
    (Array.isArray(payload.tracks) ? payload.tracks.length : 0);
  const remoteApplied = Boolean(result?.remoteApplied);
  const summaryParts = [trackCountLabel(count)];
  if (remoteApplied) summaryParts.push(t("media.receiptCollectionRemote"));

  return (
    <HitlReceiptRow
      status={action.status}
      title={name}
      rejectedTitle={`${collectionOperationHeader(operation).label}: ${name}`}
      summary={summaryParts.join(" · ")}
    />
  );
}

function LikeProposalBody({
  draft,
}: HitlCardBodyProps<MediaLikeProposalPayloadView>) {
  const tracks = tracksOf(draft);
  const count = tracks.length;
  const unlike = draft.operation === "unlike";
  const sentence = unlike
    ? count === 1
      ? t("media.unlikeChangeOne")
      : t("media.unlikeChanges", { count })
    : count === 1
      ? t("media.likeChangeOne")
      : t("media.likeChanges", { count });

  return (
    <div className="space-y-3">
      <p className="text-meta font-medium text-primary">{sentence}</p>
      <TrackList tracks={tracks} />
      {testoNota(draft.note) ? (
        <p className="text-meta text-muted">{testoNota(draft.note)}</p>
      ) : null}
    </div>
  );
}

function LikeProposalReceipt({
  action,
}: {
  action: PendingAction<MediaLikeProposalPayloadView>;
}) {
  const payload = action.payload ?? {};
  const result = (action.result ?? null) as MediaProposalResultView | null;
  const operation = result?.operation ?? payload.operation ?? "like";
  const count =
    result?.count ?? (Array.isArray(payload.tracks) ? payload.tracks.length : 0);
  const header = likeOperationHeader(operation);

  return (
    <HitlReceiptRow
      status={action.status}
      title={header.label}
      summary={`${trackCountLabel(count)} · ${t("media.receiptLikeDone")}`}
    />
  );
}

const collectionRenderer: HitlRendererEntry<MediaCollectionProposalPayloadView> = {
  getHeader: (draft) => collectionOperationHeader(draft.operation),
  CardBody: CollectionProposalBody,
  ReceiptRow: CollectionProposalReceipt,
};

const likeRenderer: HitlRendererEntry<MediaLikeProposalPayloadView> = {
  getHeader: (draft) => likeOperationHeader(draft.operation),
  CardBody: LikeProposalBody,
  ReceiptRow: LikeProposalReceipt,
};

/**
 * Lo spunto che il `video` lascia al `musica` (`media.music_proposal`): la card che mancava
 * — senza, l'utente leggeva «Azione non supportata» e la proposta restava irrisolvibile
 * (QA giro 3, D1).
 */
function MusicProposalBody({
  draft,
}: HitlCardBodyProps<MediaMusicProposalPayloadView>) {
  const riepilogo = musicProposalSummary(draft);
  const videoTitle = draft.videoTitle?.trim() ?? "";
  const artists = (draft.artists ?? []).filter(
    (name): name is string => typeof name === "string" && name.trim() !== "",
  );
  const brani = Array.isArray(draft.tracks) ? draft.tracks : [];
  const nota = testoNota(draft.note);
  return (
    <div className="space-y-3">
      {riepilogo ? (
        <p className="text-meta font-medium text-primary">{riepilogo}</p>
      ) : null}
      {videoTitle ? (
        <p className="text-micro text-muted">
          {t("media.musicProposalFromVideo", { title: videoTitle })}
        </p>
      ) : null}
      {artists.length > 0 && !videoTitle ? (
        <p className="text-meta text-secondary">{artists.join(", ")}</p>
      ) : null}
      {brani.length > 0 ? (
        <ul className="divide-y divide-subtle border-y border-subtle">
          {brani.slice(0, 8).map((brano, index) => (
            <li key={index} className="py-1.5 text-meta">
              <span className="font-medium text-primary">
                {brano?.title?.trim() || "—"}
              </span>
              {brano?.artist?.trim() ? (
                <span className="text-muted"> · {brano.artist.trim()}</span>
              ) : null}
              {brano?.note?.trim() ? (
                <span className="block text-micro text-muted">
                  {testoNota(brano.note)}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {nota ? <p className="text-meta text-muted">{nota}</p> : null}
    </div>
  );
}

function MusicProposalReceipt({
  action,
}: {
  action: PendingAction<MediaMusicProposalPayloadView>;
}) {
  const payload = action.payload ?? ({} as MediaMusicProposalPayloadView);
  const result = (action.result ?? null) as { trackCount?: number } | null;
  const count =
    typeof result?.trackCount === "number"
      ? result.trackCount
      : Array.isArray(payload.tracks)
        ? payload.tracks.length
        : 0;
  const header = musicProposalHeader();
  return (
    <HitlReceiptRow
      status={action.status}
      title={header.label}
      summary={`${trackCountLabel(count)} · ${t("media.musicProposalReceipt")}`}
    />
  );
}

const musicProposalRenderer: HitlRendererEntry<MediaMusicProposalPayloadView> =
  {
    getHeader: () => musicProposalHeader(),
    CardBody: MusicProposalBody,
    ReceiptRow: MusicProposalReceipt,
  };

function accountPlaylistTitle(
  operation: string | null | undefined,
  name: string | null,
  trackCount: number,
): string {
  switch (operation) {
    case "create":
      return name
        ? t("media.accountPlaylistTitleCreate", { name })
        : t("media.accountPlaylistTitleCreateUnnamed");
    case "update":
      return name
        ? t("media.accountPlaylistTitleUpdate", { name })
        : t("media.accountPlaylistTitleUpdateUnnamed");
    case "delete":
      return name
        ? t("media.accountPlaylistTitleDelete", { name })
        : t("media.accountPlaylistTitleDeleteUnnamed");
    case "add_items":
      if (name) {
        return trackCount === 1
          ? t("media.accountPlaylistTitleAddOne", { name })
          : t("media.accountPlaylistTitleAddMany", { count: trackCount, name });
      }
      return trackCount === 1
        ? t("media.accountPlaylistTitleAddOneUnnamed")
        : t("media.accountPlaylistTitleAddManyUnnamed", { count: trackCount });
    case "remove_items":
      if (name) {
        return trackCount === 1
          ? t("media.accountPlaylistTitleRemoveOne", { name })
          : t("media.accountPlaylistTitleRemoveMany", {
              count: trackCount,
              name,
            });
      }
      return trackCount === 1
        ? t("media.accountPlaylistTitleRemoveOneUnnamed")
        : t("media.accountPlaylistTitleRemoveManyUnnamed", {
            count: trackCount,
          });
    default:
      return name ?? t("media.accountPlaylistFallback");
  }
}

function AccountPlaylistProposalBody({
  draft,
}: HitlCardBodyProps<MediaAccountPlaylistProposalPayloadView>) {
  const safeDraft = draft ?? {};
  const operation = safeDraft.operation ?? null;
  const tracks = tracksOf(safeDraft);
  const privacy = privacyLabel(safeDraft.privacy);
  const name = safeDraft.name?.trim() || null;
  const description =
    typeof safeDraft.description === "string" ? safeDraft.description.trim() : "";
  const descriptionCleared = safeDraft.description === null;
  const showNewName =
    operation === "update" && safeDraft.rename !== false && Boolean(name);

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-body font-semibold text-primary">
            {accountPlaylistTitle(operation, name, tracks.length)}
          </span>
          {privacy ? <Chip size="sm">{privacy}</Chip> : null}
          <Chip size="sm" tone="accent">
            {t("media.youtubeMusicLinked")}
          </Chip>
        </div>
        {showNewName && name ? (
          <p className="mt-1 text-meta text-secondary">
            {t("media.accountPlaylistNewName", { name })}
          </p>
        ) : null}
        {description ? (
          <p className="mt-1 whitespace-pre-line text-meta text-secondary">
            {description}
          </p>
        ) : descriptionCleared ? (
          <p className="mt-1 text-meta text-secondary">
            {t("media.accountPlaylistDescriptionCleared")}
          </p>
        ) : null}
      </div>

      <TrackList tracks={tracks} />

      {testoNota(safeDraft.note) ? (
        <p className="text-meta text-muted">{testoNota(safeDraft.note)}</p>
      ) : null}
    </div>
  );
}

function AccountPlaylistProposalReceipt({
  action,
}: {
  action: PendingAction<MediaAccountPlaylistProposalPayloadView>;
}) {
  const payload = action.payload ?? {};
  const result = (action.result ?? null) as MediaProposalResultView | null;
  const operation = result?.operation ?? payload.operation ?? null;
  const name =
    result?.name?.trim() ||
    payload.name?.trim() ||
    t("media.accountPlaylistFallback");
  const count =
    result?.tracks?.count ??
    (Array.isArray(payload.tracks) ? payload.tracks.length : 0);
  const header = accountPlaylistOperationHeader(operation);

  let summary: string;
  switch (operation) {
    case "create":
      summary = `${t("media.receiptAccountCreated")} · ${trackCountLabel(count)} · ${t("media.receiptCollectionRemote")}`;
      break;
    case "update":
      summary = `${t("media.receiptAccountUpdated")} · ${t("media.receiptCollectionRemote")}`;
      break;
    case "delete":
      summary = `${t("media.receiptAccountDeleted")} · ${trackCountLabel(count)}`;
      break;
    case "add_items":
      summary = `${t("media.receiptAccountAdded")} ${trackCountLabel(count)} · ${t("media.receiptCollectionRemote")}`;
      break;
    case "remove_items":
      summary = `${t("media.receiptAccountRemoved")} ${trackCountLabel(count)} · ${t("media.receiptCollectionRemote")}`;
      break;
    default:
      summary = result?.message?.trim() || t("media.receiptCollectionRemote");
      break;
  }

  return (
    <HitlReceiptRow
      status={action.status}
      title={name}
      rejectedTitle={`${header.label}: ${name}`}
      summary={summary}
      tone={header.tone === "danger" ? "danger" : "accent"}
    />
  );
}

function ArtistList({
  artists,
}: {
  artists: Array<{ key: string; name: string }>;
}) {
  const { visible, hiddenCount } = limitTitles(artists);
  if (artists.length === 0) return null;
  return (
    <ul className="divide-y divide-subtle border-y border-subtle">
      {visible.map((artist) => (
        <li key={artist.key} className="py-1.5 text-meta text-primary">
          <span className="block truncate">{artist.name}</span>
        </li>
      ))}
      {hiddenCount > 0 ? (
        <li className="py-1.5 text-micro text-muted">
          {t("media.tracksMore", { count: hiddenCount })}
        </li>
      ) : null}
    </ul>
  );
}

function accountLibrarySentence(
  operation: string | null | undefined,
  trackCount: number,
  artistCount: number,
): string {
  switch (operation) {
    case "add":
      return trackCount === 1
        ? t("media.accountLibraryAddOne")
        : t("media.accountLibraryAddMany", { count: trackCount });
    case "remove":
      return trackCount === 1
        ? t("media.accountLibraryRemoveOne")
        : t("media.accountLibraryRemoveMany", { count: trackCount });
    case "subscribe":
      return artistCount === 1
        ? t("media.accountLibrarySubscribeOne")
        : t("media.accountLibrarySubscribeMany", { count: artistCount });
    case "unsubscribe":
      return artistCount === 1
        ? t("media.accountLibraryUnsubscribeOne")
        : t("media.accountLibraryUnsubscribeMany", { count: artistCount });
    default:
      return t("media.operationUnknown");
  }
}

function AccountLibraryProposalBody({
  draft,
}: HitlCardBodyProps<MediaAccountLibraryProposalPayloadView>) {
  const safeDraft = draft ?? {};
  const operation = safeDraft.operation ?? null;
  const tracks = tracksOf(safeDraft);
  const artists = artistsOf(safeDraft);
  const sentence = accountLibrarySentence(
    operation,
    tracks.length,
    artists.length,
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <p className="text-meta font-medium text-primary">{sentence}</p>
        <Chip size="sm" tone="accent">
          {t("media.youtubeMusicLinked")}
        </Chip>
      </div>
      <TrackList tracks={tracks} />
      <ArtistList artists={artists} />
      {testoNota(safeDraft.note) ? (
        <p className="text-meta text-muted">{testoNota(safeDraft.note)}</p>
      ) : null}
    </div>
  );
}

function AccountLibraryProposalReceipt({
  action,
}: {
  action: PendingAction<MediaAccountLibraryProposalPayloadView>;
}) {
  const payload = action.payload ?? {};
  const result = (action.result ?? null) as MediaProposalResultView | null;
  const operation = result?.operation ?? payload.operation ?? "add";
  const header = accountLibraryOperationHeader(operation);
  const isArtistOp = operation === "subscribe" || operation === "unsubscribe";

  let summary: string;
  if (isArtistOp) {
    const artistCount =
      result?.artists?.count ??
      (Array.isArray(payload.artists) ? payload.artists.length : 0);
    summary = `${artistCountLabel(artistCount)} · ${t("media.receiptCollectionRemote")}`;
  } else {
    const trackCount =
      result?.tracks?.count ??
      (Array.isArray(payload.tracks) ? payload.tracks.length : 0);
    const doneLabel =
      operation === "remove"
        ? t("media.receiptAccountLibraryRemoved")
        : t("media.receiptAccountLibraryAdded");
    summary = `${trackCountLabel(trackCount)} · ${doneLabel}`;
  }

  return (
    <HitlReceiptRow
      status={action.status}
      title={header.label}
      summary={summary}
      tone={header.tone === "danger" ? "danger" : "accent"}
    />
  );
}

const accountPlaylistRenderer: HitlRendererEntry<MediaAccountPlaylistProposalPayloadView> =
  {
    getHeader: (draft) => accountPlaylistOperationHeader(draft?.operation),
    CardBody: AccountPlaylistProposalBody,
    ReceiptRow: AccountPlaylistProposalReceipt,
  };

const accountLibraryRenderer: HitlRendererEntry<MediaAccountLibraryProposalPayloadView> =
  {
    getHeader: (draft) => accountLibraryOperationHeader(draft?.operation),
    CardBody: AccountLibraryProposalBody,
    ReceiptRow: AccountLibraryProposalReceipt,
  };

export const mediaHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  [MEDIA_COLLECTION_ACTION_TYPE]: collectionRenderer,
  [MEDIA_LIKE_ACTION_TYPE]: likeRenderer,
  [MEDIA_MUSIC_PROPOSAL_ACTION_TYPE]: musicProposalRenderer,
  [MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE]: accountPlaylistRenderer,
  [MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE]: accountLibraryRenderer,
};
