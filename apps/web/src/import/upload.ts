import { fitsPlacement, type LegacyAsset, type MediaDto } from '@quizzer/shared';
import { ApiError } from '../api/client';
import { uploadMedia } from '../api/media';

/** An image or MP3 of the old quiz as a file, decoded from its data URL. */
export function assetFile(asset: LegacyAsset): File {
  const base64 = asset.dataUrl.slice(asset.dataUrl.indexOf(',') + 1).replace(/\s+/g, '');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], asset.name, { type: asset.mime || 'application/octet-stream' });
}

const FAILURES = [
  'MEDIA_TYPE',
  'MEDIA_TOO_LARGE',
  'MEDIA_TOO_LONG',
  'MEDIA_QUOTA',
  'MEDIA_INVALID',
  'NETWORK',
] as const;

export type UploadFailureCode = (typeof FAILURES)[number] | 'FAILED';

export interface UploadFailure {
  asset: LegacyAsset;
  code: UploadFailureCode;
}

function failureCode(error: unknown): UploadFailureCode {
  // atob refuses a broken data URL (by name: the DOMException may come from another realm).
  if (error instanceof Error && error.name === 'InvalidCharacterError') return 'MEDIA_INVALID';
  if (!(error instanceof ApiError)) return 'FAILED';
  return FAILURES.find((code) => code === error.code) ?? 'FAILED';
}

export interface UploadProgress {
  /** Files finished, uploaded or failed. */
  done: number;
  total: number;
  /** 0…1, by size. */
  fraction: number;
}

export interface UploadResult {
  /** The stored file per asset. */
  uploaded: Map<string, MediaDto>;
  failed: UploadFailure[];
}

/**
 * Uploads the assets one after the other (the server processes them one at a time anyway). A
 * failed file does not stop the others; an abort rejects with the abort error.
 */
export async function uploadAssets(
  assets: readonly LegacyAsset[],
  { onProgress, signal }: { onProgress: (progress: UploadProgress) => void; signal: AbortSignal },
): Promise<UploadResult> {
  const totalBytes = assets.reduce((sum, asset) => sum + asset.bytes, 0) || 1;
  const uploaded = new Map<string, MediaDto>();
  const failed: UploadFailure[] = [];
  let doneBytes = 0;
  for (const [index, asset] of assets.entries()) {
    signal.throwIfAborted();
    const report = (part: number) =>
      onProgress({
        done: index,
        total: assets.length,
        fraction: (doneBytes + part * asset.bytes) / totalBytes,
      });
    report(0);
    try {
      const media = await uploadMedia(assetFile(asset), { signal, onProgress: report });
      // E.g. a picture in place of an MP3: it would not fit where the old quiz had it.
      if (fitsPlacement(media.kind, asset.kind === 'image' ? 'image' : 'clip')) {
        uploaded.set(asset.id, media);
      } else {
        failed.push({ asset, code: 'MEDIA_TYPE' });
      }
    } catch (error) {
      signal.throwIfAborted();
      failed.push({ asset, code: failureCode(error) });
    }
    doneBytes += asset.bytes;
  }
  onProgress({ done: assets.length, total: assets.length, fraction: 1 });
  return { uploaded, failed };
}
