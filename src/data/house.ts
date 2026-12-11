// The farmhouse grows with the farm (M12, PRD §15): optional upgrades you buy into, never a gate.
export interface HouseTier { name: string; icon: string; cost: number; text: string }
export const HOUSE_START = { name: 'Cottage', icon: '🏠' };
export const HOUSE_TIERS: HouseTier[] = [
  { name: 'Farmhouse', icon: '🏡', cost: 40_000, text: 'A roofed porch with posts, flower boxes and a second chimney' },
  { name: 'Big House', icon: '🏘️', cost: 120_000, text: 'A whole new wing on the east side, with its own roof and windows' },
  { name: 'Manor', icon: '🏰', cost: 350_000, text: 'A round tower with a pointed roof and a golden weathervane' },
];
/** The bank counts half of what was spent on the house as the farm's worth. */
export const HOUSE_BANK_SHARE = 0.5;
export const houseSpent = (tier: number) => HOUSE_TIERS.slice(0, tier).reduce((n, t) => n + t.cost, 0);
