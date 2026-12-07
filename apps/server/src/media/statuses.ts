import type { MediaInfo } from '@quizzer/engine';
import type { MediaStatus } from '@quizzer/shared';
import { inArray } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { media } from '../db/schema';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Media IDs are UUIDs; anything else in a quiz cannot be an upload (and would break a query). */
export function isMediaId(id: string): boolean {
  return UUID.test(id);
}

/** What the server knows about the given files; unknown IDs are left out. */
export async function mediaStatuses(
  db: Db | Tx,
  ids: Iterable<string>,
): Promise<Record<string, MediaStatus>> {
  const list = [...ids].filter(isMediaId);
  if (list.length === 0) return {};
  const rows = await db
    .select({
      id: media.id,
      kind: media.kind,
      status: media.status,
      durationMs: media.durationMs,
    })
    .from(media)
    .where(inArray(media.id, list));
  return Object.fromEntries(
    rows.map((row) => [row.id, { kind: row.kind, status: row.status, durationMs: row.durationMs }]),
  );
}

/** Durations for the game engine (clip ends). */
export function mediaInfo(statuses: Readonly<Record<string, MediaStatus>>): MediaInfo {
  return Object.fromEntries(
    Object.entries(statuses).map(([id, status]) => [id, { durationMs: status.durationMs }]),
  );
}
