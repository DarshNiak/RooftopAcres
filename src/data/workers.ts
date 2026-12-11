// Hired hands (§14, M11): friendly workers you pay by the day. Each carries up to three routines — little
// "when X, do Y" cards — so the farm can largely run itself. All optional: a farm that never hires plays by hand.
import type { CropId } from './crops';
import type { GoodId } from './goods';

export const WORKER_NAMES = ['Sam', 'Maple', 'Ravi', 'Juniper', 'Otto', 'Pip', 'Nia', 'Bram', 'Tilly', 'Kofi', 'Wren', 'Hugo'];
export const WORKER_FACES = ['🧑‍🌾', '👩‍🌾', '👨‍🌾', '🧑‍🔧', '👷', '🧑‍🍳'];
/** coins per game day, charged each 06:00 with the upkeep (half while nobody plays) */
export const WORKER_WAGE = 90;
export const MAX_WORKERS = 6;
export const PER_WORKER = 3;
export const MAX_ROUTINES = 8;
/** how often (in ticks) hands look round for something to do */
export const CHECK_TICKS = 20;

export type RuleKind = 'field' | 'animals' | 'sell' | 'goods';
export interface RuleDef { kind: RuleKind; icon: string; name: string; text: string }
export const RULES: Record<RuleKind, RuleDef> = {
  field: { kind: 'field', icon: '🚜', name: 'Look after a field', text: 'Ploughs, sows your chosen crop and harvests it when ready — round and round' },
  animals: { kind: 'animals', icon: '🐾', name: 'Animal rounds', text: 'Every morning: feed the pens from the silo and collect what they made' },
  sell: { kind: 'sell', icon: '🪙', name: 'Sell grain at a good price', text: 'Every morning: sell a crop from the silo when its price is high enough' },
  goods: { kind: 'goods', icon: '🧺', name: 'Sell eggs, milk & made goods', text: 'Every morning: sell animal products and made goods from the stores' },
};
export const RULE_KINDS = Object.keys(RULES) as RuleKind[];
/** sell when today's price is at least this % of the normal price */
export const SELL_PCTS = [90, 100, 110, 120];
/** litres to leave in the silo (feed, mill, seed) */
export const KEEP_LITRES = [0, 2000, 5000, 10000];

export interface RuleSpec { kind: RuleKind; field?: number; crop?: CropId; good?: GoodId; pct?: number; keep?: number }
