// Commands (§28): the only way state changes. Invalid commands are ignored
// (apply returns an error string the UI can toast).
import type { FarmerId, GameState, Gear } from './state';
import type { CropId } from '../data/crops';
import type { OpKind } from '../data/machines';
import { cancelJob, fetchTool, startJob, stopErrand } from './jobs';
import { repair } from './wreck';
import { sell } from './market';
import type { GoodId } from '../data/goods';
import { claimChest, newDay } from './daily';
import { deliver, loadTrailer } from './deliveries';
import { refill, setPipe, tipTrailer } from './grain';
import { callTow, towToggle } from './mud';
import { buyField, buyMachine, loan, sellMachine } from './economy';
import { setGoal, type Goal } from './goals';
import { catchUp } from './catchup';
import { GROWTH_PACES } from './growth';
import type { MadeId, PlantId } from '../data/production';
import { addRoutine, fireWorker, hireWorker, removeRoutine } from './workers';
import type { RuleSpec } from '../data/workers';
import { buildPlant, buyDecor, buyFarmShop, upgradeHouse, buyRootStore, sellMade, setAuto, setRecipe, upgradePlant } from './production';
import type { AnimalId, ProductId } from '../data/animals';
import { buyAnimals, buyPen, collectPens, feedPen, nameAnimal, petAnimal, sellProduct, upgradePen } from './animals';
import { addNote, giveGift, hello, noteAction, openGift, seen, setKeepsake, thanks } from './presence';
import { emit } from './events';
import { setOnline, teamStore, teamVote } from './team';
import { autoDrive, driveInput, setGear, drivePose, enterDrive, enterRide, exitDrive, exitRide, hitchToggle, lowerTool, pickSeed, toolPower } from './manual';

export type Command =
  | { type: 'addMember'; by: FarmerId; user: FarmerId }
  | { type: 'removeMember'; by: FarmerId; user: FarmerId }
  | { type: 'renameFarm'; by: FarmerId; name: string }
  | { type: 'setGrowth'; by: FarmerId; pace: number }
  | { type: 'buyRootStore'; by: FarmerId }
  | { type: 'buyFarmShop'; by: FarmerId }
  | { type: 'upgradeHouse'; by: FarmerId }
  | { type: 'buyDecor'; by: FarmerId; id: string }
  | { type: 'hireWorker'; by: FarmerId }
  | { type: 'fireWorker'; by: FarmerId; worker: number }
  | { type: 'addRoutine'; by: FarmerId; worker: number; rule: RuleSpec }
  | { type: 'removeRoutine'; by: FarmerId; worker: number; routine: number }
  | { type: 'buildPlant'; by: FarmerId; plant: PlantId }
  | { type: 'upgradePlant'; by: FarmerId; plant: PlantId }
  | { type: 'setRecipe'; by: FarmerId; plant: PlantId; recipe: string; on: boolean }
  | { type: 'setAuto'; by: FarmerId; plant: PlantId; auto: boolean }
  | { type: 'sellMade'; by: FarmerId; item: MadeId; amount?: number }
  | { type: 'buyPen'; by: FarmerId; animal: AnimalId }
  | { type: 'upgradePen'; by: FarmerId; animal: AnimalId }
  | { type: 'buyAnimals'; by: FarmerId; animal: AnimalId; n: number }
  | { type: 'feedPen'; by: FarmerId; animal: AnimalId }
  | { type: 'collectPens'; by: FarmerId; animal?: AnimalId }
  | { type: 'sellProduct'; by: FarmerId; product: ProductId; amount?: number }
  | { type: 'petAnimal'; by: FarmerId; animal: AnimalId; slot: number }
  | { type: 'nameAnimal'; by: FarmerId; animal: AnimalId; slot: number; name: string }
  | { type: 'startJob'; by: FarmerId; kind: OpKind; fieldId: number; crop?: CropId; tractor?: number; implement?: number }
  | { type: 'cancelJob'; by: FarmerId; jobId: number }
  | { type: 'hireContractor'; by: FarmerId; fieldId: number }
  | { type: 'sell'; by: FarmerId; good: GoodId; litres: number }
  // hand driving (§1a.2 / §7.4a)
  | { type: 'enterDrive'; by: FarmerId; vehicle: number }
  | { type: 'ride'; by: FarmerId; vehicle: number }
  | { type: 'autoDrive'; by: FarmerId; vehicle: number }
  | { type: 'fetchTool'; by: FarmerId; implement: number; tractor?: number }
  | { type: 'stopErrand'; by: FarmerId; vehicle: number }
  | { type: 'unride'; by: FarmerId; vehicle: number }
  | { type: 'exitDrive'; by: FarmerId; vehicle: number }
  /** put a crashed machine back together (sim/wreck.ts) */
  | { type: 'repair'; by: FarmerId; vehicle: number }
  | { type: 'drive'; by: FarmerId; vehicle: number; steer: number; throttle: number }
  /** gearbox: D / N / R / L (sim/engine.ts) */
  | { type: 'gear'; by: FarmerId; vehicle: number; gear: Gear }
  | { type: 'pose'; by: FarmerId; vehicle: number; p: number[] }
  | { type: 'hitch'; by: FarmerId; vehicle: number }
  | { type: 'lowerTool'; by: FarmerId; vehicle: number; down: boolean }
  | { type: 'toolPower'; by: FarmerId; vehicle: number; on: boolean }
  | { type: 'pickSeed'; by: FarmerId; vehicle: number; crop: CropId }
  // economy (§9)
  | { type: 'buyMachine'; by: FarmerId; model: string }
  | { type: 'sellMachine'; by: FarmerId; vehicle: number }
  | { type: 'buyField'; by: FarmerId; fieldId: number }
  | { type: 'loan'; by: FarmerId; amount: number }
  // goals (§1b): pin something to work toward, or clear it
  | { type: 'setGoal'; by: FarmerId; goal: Goal | null }
  // offline catch-up (§4.4): sent once when a saved farm is opened, with the real time it sat closed
  | { type: 'catchUp'; by: FarmerId; awayMs: number }
  // daily hooks (§1a.5): date = local day number, week = local week number
  | { type: 'newDay'; by: FarmerId; date: number; week: number }
  | { type: 'claimChest'; by: FarmerId }
  // delivery runs (§1a.5)
  | { type: 'loadTrailer'; by: FarmerId; vehicle: number; good: GoodId }
  | { type: 'deliver'; by: FarmerId; vehicle: number }
  | { type: 'pipe'; by: FarmerId; vehicle: number; on: boolean }
  | { type: 'tipTrailer'; by: FarmerId; vehicle: number }
  | { type: 'refill'; by: FarmerId; vehicle: number }
  | { type: 'tow'; by: FarmerId; vehicle: number; on: boolean }
  | { type: 'callTow'; by: FarmerId; vehicle: number }
  // presence (§17, M7)
  | { type: 'hello'; by: FarmerId; now: number; tz?: number }
  | { type: 'seen'; by: FarmerId; upTo: number }
  | { type: 'thanks'; by: FarmerId; ref: number }
  | { type: 'keepsake'; by: FarmerId; item: string }
  | { type: 'note'; by: FarmerId; text: string; field?: number }
  | { type: 'noteAct'; by: FarmerId; id: number; act: 'claim' | 'done' | 'remove' }
  | { type: 'gift'; by: FarmerId; to: FarmerId; good?: GoodId; litres?: number }
  | { type: 'openGift'; by: FarmerId; id: number }
  // live sessions and team jobs (§18, §1a.7, M8) — online / netKey come only from the host
  | { type: 'online'; by: FarmerId; users: FarmerId[] }
  | { type: 'netKey'; by: FarmerId; user: FarmerId; key: string }
  /** the phone running a live farm let in someone who joined with the farm's code: they're one of its farmers now (host only) */
  | { type: 'codeJoin'; by: FarmerId; user: FarmerId }
  | { type: 'netCode'; by: FarmerId; code: string | null }
  | { type: 'teamStore'; by: FarmerId; good: GoodId; litres: number }
  | { type: 'teamVote'; by: FarmerId; slot: number; on: boolean };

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
      emit({ k: 'member', by: c.by, user: u });
      return null;
    }
    case 'removeMember': {
      if (c.by !== s.owner) return 'Only the owner can remove farmers';
      const i = s.members.indexOf(c.user);
      if (i < 0) return 'Not a member';
      s.members.splice(i, 1);
      return null;
    }
    case 'buyRootStore': return buyRootStore(s, c.by);
    case 'buyFarmShop': return buyFarmShop(s, c.by);
    case 'upgradeHouse': return upgradeHouse(s, c.by);
    case 'buyDecor': return buyDecor(s, c.by, c.id);
    case 'hireWorker': return hireWorker(s, c.by);
    case 'fireWorker': return fireWorker(s, c.by, c.worker);
    case 'addRoutine': return addRoutine(s, c.by, c.worker, c.rule);
    case 'removeRoutine': return removeRoutine(s, c.by, c.worker, c.routine);
    case 'buildPlant': return buildPlant(s, c.by, c.plant);
    case 'upgradePlant': return upgradePlant(s, c.by, c.plant);
    case 'setRecipe': return setRecipe(s, c.by, c.plant, c.recipe, c.on);
    case 'setAuto': return setAuto(s, c.by, c.plant, c.auto);
    case 'sellMade': return sellMade(s, c.by, c.item, c.amount);
    case 'buyPen': return buyPen(s, c.by, c.animal);
    case 'upgradePen': return upgradePen(s, c.by, c.animal);
    case 'buyAnimals': return buyAnimals(s, c.by, c.animal, c.n);
    case 'feedPen': return feedPen(s, c.by, c.animal);
    case 'collectPens': return collectPens(s, c.by, c.animal);
    case 'sellProduct': return sellProduct(s, c.by, c.product, c.amount);
    case 'petAnimal': return petAnimal(s, c.by, c.animal, c.slot);
    case 'nameAnimal': return nameAnimal(s, c.by, c.animal, c.slot, c.name);
    case 'setGrowth': {
      if (c.by !== s.owner) return 'Only the owner can change how fast crops grow';
      if (!GROWTH_PACES.some(p => p.v === c.pace)) return 'Unknown growth pace';
      s.settings.growth = c.pace; // crops already growing keep their progress; only the speed changes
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
    case 'enterDrive': return enterDrive(s, c.by, c.vehicle);
    case 'ride': return enterRide(s, c.by, c.vehicle);
    case 'autoDrive': return autoDrive(s, c.by, c.vehicle);
    case 'fetchTool': return fetchTool(s, c.by, c.implement, c.tractor);
    case 'stopErrand': stopErrand(s, c.vehicle); return null;
    case 'unride': return exitRide(s, c.by, c.vehicle);
    case 'exitDrive': return exitDrive(s, c.by, c.vehicle);
    case 'repair': return repair(s, c.by, c.vehicle);
    case 'drive': return driveInput(s, c.by, c.vehicle, c.steer, c.throttle);
    case 'gear': return setGear(s, c.by, c.vehicle, c.gear);
    case 'pose': return drivePose(s, c.by, c.vehicle, c.p);
    case 'hitch': return hitchToggle(s, c.by, c.vehicle);
    case 'lowerTool': return lowerTool(s, c.by, c.vehicle, c.down);
    case 'toolPower': return toolPower(s, c.by, c.vehicle, c.on);
    case 'pickSeed': return pickSeed(s, c.by, c.vehicle, c.crop);
    case 'buyMachine': return buyMachine(s, c.by, c.model);
    case 'sellMachine': return sellMachine(s, c.by, c.vehicle);
    case 'buyField': return buyField(s, c.by, c.fieldId);
    case 'loan': return loan(s, c.by, c.amount);
    case 'setGoal': return setGoal(s, c.by, c.goal);
    case 'catchUp': return catchUp(s, c.by, c.awayMs);
    case 'newDay': return newDay(s, c.by, c.date, c.week);
    case 'claimChest': return claimChest(s, c.by);
    case 'loadTrailer': return loadTrailer(s, c.by, c.vehicle, c.good);
    case 'deliver': return deliver(s, c.by, c.vehicle);
    case 'pipe': return setPipe(s, c.by, c.vehicle, !!c.on);
    case 'tipTrailer': return tipTrailer(s, c.by, c.vehicle);
    case 'refill': return refill(s, c.by, c.vehicle);
    case 'tow': return towToggle(s, c.by, c.vehicle, !!c.on);
    case 'callTow': return callTow(s, c.by, c.vehicle);
    case 'hello': return hello(s, c.by, c.now, c.tz);
    case 'seen': return seen(s, c.by, c.upTo);
    case 'thanks': return thanks(s, c.by, c.ref);
    case 'keepsake': return setKeepsake(s, c.by, c.item);
    case 'note': return addNote(s, c.by, c.text, c.field);
    case 'noteAct': return noteAction(s, c.by, c.id, c.act);
    case 'gift': return giveGift(s, c.by, c.to, c.good, c.litres);
    case 'openGift': return openGift(s, c.by, c.id);
    case 'online': return setOnline(s, c.users);
    case 'codeJoin': {
      const u = c.user.trim().toLowerCase();
      if (!USER_RE.test(u)) return 'Username: 3–16 letters, numbers or _';
      if (u === s.owner || s.members.includes(u)) return null;
      if (s.members.length >= 15) return 'A farm can have up to 16 farmers';
      s.members.push(u);
      emit({ k: 'member', by: c.by, user: u });
      return null;
    }
    case 'netKey': {
      if (!s.netKeys) s.netKeys = {};
      if (typeof c.key !== 'string' || c.key.length > 128) return 'Bad key';
      if (!s.netKeys[c.user]) s.netKeys[c.user] = c.key;
      return null;
    }
    case 'netCode': {
      // any farmer can put the farm online; only the owner takes it offline again
      if (c.code === null) { if (c.by !== s.owner) return 'Only the owner can take the farm offline'; s.netCode = undefined; return null; }
      if (typeof c.code !== 'string' || !/^[A-Z2-9]{5}$/.test(c.code)) return 'Bad code';
      if (!s.netCode) s.netCode = c.code;
      return null;
    }
    case 'teamStore': return teamStore(s, c.by, c.good, c.litres);
    case 'teamVote': return teamVote(s, c.by, c.slot, c.on);
  }
}
