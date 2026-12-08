import {
  ApiErrorBody,
  MEDIA_LIMITS,
  MEDIA_NAME_HEADER,
  type MediaDto,
  MediaUploadResponse,
  QuizMediaResponse,
  type RevealMode,
  RevealPreviewResponse,
  YoutubeInspectResponse,
} from '@quizzer/shared';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { ApiError, apiGet, apiPost } from './client';

/** The two kinds of media slot of a question side. */
export type MediaSlot = 'image' | 'clip';

/** Checks what the browser knows before uploading; the server checks the content anyway. */
export function precheckFile(file: File, slot: MediaSlot): 'MEDIA_TYPE' | 'MEDIA_TOO_LARGE' | null {
  const type = file.type;
  if (slot === 'image') {
    if (type !== '' && !type.startsWith('image/')) return 'MEDIA_TYPE';
    return file.size > MEDIA_LIMITS.imageBytes ? 'MEDIA_TOO_LARGE' : null;
  }
  const audio = type.startsWith('audio/');
  if (type !== '' && !audio && !type.startsWith('video/')) return 'MEDIA_TYPE';
  const limit = audio ? MEDIA_LIMITS.audioBytes : MEDIA_LIMITS.videoBytes;
  return file.size > limit ? 'MEDIA_TOO_LARGE' : null;
}

function errorOf(status: number, text: string): ApiError {
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON (e.g. a proxy's error page).
  }
  const parsed = ApiErrorBody.safeParse(body);
  return parsed.success
    ? new ApiError(status, parsed.data.code, parsed.data.message)
    : new ApiError(status, `HTTP_${status}`);
}

/**
 * Uploads a file as the raw request body (XHR rather than fetch: only XHR reports upload
 * progress). Resolves with the stored file, which may still be processing.
 */
export function uploadMedia(
  file: File,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<MediaDto> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/media');
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader(MEDIA_NAME_HEADER, encodeURIComponent(file.name));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0)
        options.onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status !== 200 && xhr.status !== 201) {
        reject(errorOf(xhr.status, xhr.responseText));
        return;
      }
      try {
        resolve(MediaUploadResponse.parse(JSON.parse(xhr.responseText)).media);
      } catch {
        reject(new ApiError(xhr.status, 'INVALID_RESPONSE'));
      }
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK'));
    xhr.onabort = () => reject(new DOMException('Upload aborted', 'AbortError'));
    options.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

/** The files a quiz uses (authors only); keyed by the IDs, so new files are fetched at once. */
export function quizMediaQuery(quizId: string, ids: readonly string[]) {
  return queryOptions({
    queryKey: ['quiz-media', quizId, ids.join(',')],
    queryFn: async ({ signal }) =>
      (await apiGet(`/api/quizzes/${quizId}/media`, QuizMediaResponse, { signal })).media,
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
  });
}

/** Signed links of an image's obscured stages, for the editor's preview (authors only). */
export function revealPreviewQuery(
  quizId: string,
  mediaId: string,
  mode: RevealMode,
  steps: number,
) {
  return queryOptions({
    queryKey: ['reveal-preview', quizId, mediaId, mode, steps],
    queryFn: async ({ signal }) =>
      (
        await apiGet(
          `/api/quizzes/${quizId}/media/${mediaId}/reveal?mode=${mode}&steps=${steps}`,
          RevealPreviewResponse,
          { signal },
        )
      ).stages,
    // The links are valid for hours.
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * Whether a YouTube video may be played in the game, with its title and channel (only authors
 * ask; players never learn them).
 */
export function youtubeInspectQuery(videoId: string) {
  return queryOptions({
    queryKey: ['youtube-inspect', videoId],
    queryFn: ({ signal }) =>
      apiPost('/api/media/youtube/inspect', { videoId }, YoutubeInspectResponse, { signal }),
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
}
