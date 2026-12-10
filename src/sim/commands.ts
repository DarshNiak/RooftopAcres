// Commands (§28): the only way state changes. Invalid commands are ignored
// (apply returns an error string the UI can toast).
import type { FarmerId, GameState } from './state';
import type { CropId } from '../data/crops';
import type { OpKind } from '../data/machines';
import { cancelJob, startJob } from './jobs';
import { sell } from './market';
import type { GoodId } from '../data/goods';

export type Command =
  | { type: 'addMember'; by: FarmerId; user: FarmerId }
  | { type: 'removeMember'; by: FarmerId; user: FarmerId }
  | { type: 'renameFarm'; by: FarmerId; name: string }
  | { type: 'startJob'; by: FarmerId; kind: OpKind; fieldId: number; crop?: CropId; tractor?: number; implement?: number }
  | { type: 'cancelJob'; by: FarmerId; jobId: number }
  | { type: 'hireContractor'; by: FarmerId; fieldId: number }
  | { type: 'sell'; by: FarmerId; good: GoodId; litres: number };

export const USER_RE = /^[a-z0-9_]{3,16}$/;

export function apply(s: GameState, c: Command): string | null {
  switch (c.type) {
    case 'addMember': {
      if (c.by !== s.owner) return 'Only the owner can add farmers';
      const u = c.user.trim().toLowerCase();
      if (!USER_RE.test(u)) return 'Username: 3–16 letters, numbers or _';
      if (u === s.owner || s.members.includes(u)) return `${u} is already on this farm`;
      if (s.members.length >= 15) return 'A farm can have up to 16 farmers';
      s.members.push(u);
      return null;
    }
    case 'removeMember': {
      if (c.by !== s.owner) return 'Only the owner can remove farmers';
      const i = s.members.indexOf(c.user);
      if (i < 0) return 'Not a member';
      s.members.splice(i, 1);
      return null;
    }
    case 'renameFarm': {
      if (c.by !== s.owner) return 'Only the owner can rename the farm';
      const n = c.name.trim();
      if (n.length < 1 || n.length > 24) return 'Farm name: 1–24 characters';
      s.name = n;
      return null;
    }
    case 'startJob':
      return startJob(s, c.by, c.kind, c.fieldId, c.crop, { tractor: c.tractor, implement: c.implement });
    case 'cancelJob':
      return cancelJob(s, c.by, c.jobId);
    case 'hireContractor':
      return startJob(s, c.by, 'harvest', c.fieldId, undefined, undefined, true);
    case 'sell':
      return sell(s, c.by, c.good, c.litres);
  }
}
