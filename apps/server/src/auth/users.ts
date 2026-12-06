import type { UserDto } from '@quizzer/shared';
import type { Db } from '../db/client';
import { users } from '../db/schema';
import type { SessionUser } from './sessions';

export interface UserProfile {
  discordId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isAdmin: boolean;
}

/** Creates the user on first login and refreshes name, avatar and admin flag on every login. */
export async function upsertUser(db: Db, profile: UserProfile, now: Date) {
  const [row] = await db
    .insert(users)
    .values({ ...profile, createdAt: now, lastLoginAt: now })
    .onConflictDoUpdate({
      target: users.discordId,
      set: {
        username: profile.username,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
        isAdmin: profile.isAdmin,
        lastLoginAt: now,
      },
    })
    .returning();
  if (!row) throw new Error('upsert returned no row');
  return row;
}

export function toUserDto(user: SessionUser): UserDto {
  return {
    id: user.id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    isAdmin: user.isAdmin,
  };
}
