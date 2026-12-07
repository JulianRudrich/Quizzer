import {
  docMediaIds,
  type MediaDto,
  type MediaStatus,
  type QuizClip,
  type QuizSide,
} from '@quizzer/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { ApiError } from '../api/client';
import { type MediaSlot, precheckFile, quizMediaQuery, uploadMedia } from '../api/media';
import { locateQuestion } from './actions';
import { useEditor, useEditorState } from './context';
import type { QuizEditorSession } from './session';

export type Side = 'prompt' | 'answer';

/** How often the file list is fetched while something is being processed. */
export const MEDIA_POLL_MS = 2000;

interface Upload {
  name: string;
  /** 0…1 */
  progress: number;
}

/**
 * Uploads of this editor: running uploads and their errors per slot, and the files uploaded
 * here (until the server's file list has them).
 */
export interface MediaUiState {
  uploads: Record<string, Upload>;
  errors: Record<string, string>;
  uploaded: Record<string, MediaDto>;
}

export type MediaUiStore = StoreApi<MediaUiState>;

export function createMediaStore(): MediaUiStore {
  return createStore<MediaUiState>(() => ({ uploads: {}, errors: {}, uploaded: {} }));
}

const slotKey = (questionId: string, side: Side, slot: MediaSlot) =>
  `${questionId}:${side}:${slot}`;

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _removed, ...rest } = record;
  return rest;
}

export interface QuizMedia {
  /** The quiz's files that the server (or this editor) knows. */
  byId: Readonly<Record<string, MediaDto>>;
  /** For the play check. */
  statuses: Readonly<Record<string, MediaStatus>>;
  /** The first list is still loading. */
  loading: boolean;
}

/** The files the quiz uses, polled while any of them is being processed. */
export function useQuizMedia(): QuizMedia {
  const { session, media } = useEditor();
  const doc = useEditorState((state) => state.quiz?.doc);
  const uploaded = useStore(media, (state) => state.uploaded);
  const ids = useMemo(() => (doc ? [...docMediaIds(doc)].sort() : []), [doc]);
  const query = useQuery({
    ...quizMediaQuery(session.quizId, ids),
    refetchInterval: (current) => {
      const listed = new Map(current.state.data?.map((file) => [file.id, file]));
      const waiting = ids.some((id) => {
        const file = listed.get(id);
        // Uploaded here but not listed yet: the edit may not have reached the server.
        return file ? file.status === 'processing' : uploaded[id] !== undefined;
      });
      return waiting ? MEDIA_POLL_MS : false;
    },
  });
  const data = query.data;

  return useMemo(() => {
    const listed = new Map(data?.map((file) => [file.id, file]));
    const byId: Record<string, MediaDto> = {};
    const statuses: Record<string, MediaStatus> = {};
    for (const id of ids) {
      const file = listed.get(id) ?? uploaded[id];
      if (!file) continue;
      byId[id] = file;
      statuses[id] = { kind: file.kind, status: file.status, durationMs: file.durationMs };
    }
    return { byId, statuses, loading: ids.length > 0 && data === undefined };
  }, [data, ids, uploaded]);
}

function sideOf(session: QuizEditorSession, questionId: string, side: Side): QuizSide | null {
  const doc = session.store.getState().quiz?.doc;
  const location = doc && locateQuestion(doc, questionId);
  if (!location) return null;
  return location.round.categories[location.categoryIndex]!.questions[location.row]![side];
}

/** The new image or clip for an uploaded file, or null if it does not fit the slot. */
function slotValue(file: MediaDto, slot: MediaSlot, current: QuizSide | null) {
  if (slot === 'image') {
    if (file.kind !== 'image') return null;
    // A replaced image keeps its reveal settings.
    const { reveal = 'none', steps = 4 } = current?.image ?? {};
    return { image: { mediaId: file.id, reveal, steps } };
  }
  if (file.kind === 'image') return null;
  const clip: QuizClip =
    file.kind === 'audio'
      ? { kind: 'audio', mediaId: file.id }
      : { kind: 'video', mediaId: file.id, hideVideo: false };
  return { clip };
}

async function upload(
  session: QuizEditorSession,
  media: MediaUiStore,
  questionId: string,
  side: Side,
  slot: MediaSlot,
  file: File,
): Promise<void> {
  const key = slotKey(questionId, side, slot);
  const { uploads, errors } = media.getState();
  if (uploads[key]) return;
  const problem = precheckFile(file, slot);
  if (problem) {
    media.setState({ errors: { ...errors, [key]: problem } });
    return;
  }
  media.setState({
    uploads: { ...uploads, [key]: { name: file.name, progress: 0 } },
    errors: without(errors, key),
  });

  let error: string | null = null;
  try {
    const stored = await uploadMedia(file, {
      onProgress: (progress) => {
        const current = media.getState().uploads[key];
        if (current)
          media.setState({
            uploads: { ...media.getState().uploads, [key]: { ...current, progress } },
          });
      },
    });
    media.setState({ uploaded: { ...media.getState().uploaded, [stored.id]: stored } });
    const value = slotValue(stored, slot, sideOf(session, questionId, side));
    if (!value) error = 'MEDIA_TYPE';
    else if (
      !session.edit({ type: 'setQuestion', questionId, [side]: value }, { immediate: true })
    ) {
      error = 'FAILED';
    }
  } catch (err) {
    error = err instanceof ApiError ? err.code : 'FAILED';
  }
  const state = media.getState();
  media.setState({
    uploads: without(state.uploads, key),
    errors: error ? { ...state.errors, [key]: error } : state.errors,
  });
}

/** Upload state of one slot and a function to upload into it. */
export function useSlotUpload(questionId: string, side: Side, slot: MediaSlot) {
  const { session, media } = useEditor();
  const key = slotKey(questionId, side, slot);
  const progress = useStore(media, (state) => state.uploads[key] ?? null);
  const error = useStore(media, (state) => state.errors[key] ?? null);
  return {
    progress,
    error,
    start: (file: File) => void upload(session, media, questionId, side, slot, file),
    dismiss: () => media.setState({ errors: without(media.getState().errors, key) }),
  };
}
