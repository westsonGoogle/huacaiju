import { AVATARS, NAME_MAX } from '../../../shared/constants';

const PROFILE_KEY = 'hcj_profile_v1';
const CRED_PREFIX = 'hcj_room_';

export interface Profile {
  name: string;
  avatar: string;
}

export interface RoomCred {
  playerId: string;
  token: string;
}

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 隐私模式忽略 */
  }
}

function storageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function randomAvatar(): string {
  return AVATARS[Math.floor(Math.random() * AVATARS.length)];
}

export function loadProfile(): Profile {
  const raw = storageGet(PROFILE_KEY);
  if (raw) {
    try {
      const p = JSON.parse(raw) as Partial<Profile>;
      return {
        name: typeof p.name === 'string' ? Array.from(p.name).slice(0, NAME_MAX).join('') : '',
        avatar: typeof p.avatar === 'string' && AVATARS.includes(p.avatar) ? p.avatar : randomAvatar(),
      };
    } catch {
      /* ignore */
    }
  }
  return { name: '', avatar: randomAvatar() };
}

export function saveProfile(p: Profile): void {
  storageSet(PROFILE_KEY, JSON.stringify(p));
}

export function getCred(code: string): RoomCred | null {
  const raw = storageGet(CRED_PREFIX + code);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as Partial<RoomCred>;
    if (typeof c.playerId === 'string' && typeof c.token === 'string') {
      return { playerId: c.playerId, token: c.token };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function setCred(code: string, cred: RoomCred): void {
  storageSet(CRED_PREFIX + code, JSON.stringify(cred));
}

export function clearCred(code: string): void {
  storageRemove(CRED_PREFIX + code);
}
