// Cinematic colour looks (⚙️ Settings → 🎬 Premium look). Pure numbers for post.ts's colour grade.
export type GradeLook = 'natural' | 'golden' | 'crisp' | 'film' | 'vivid' | 'pastel' | 'mono';

export interface Grade {
  /** saturation (1 = as is) */ sat: number;
  /** contrast around mid-grey */ con: number;
  /** tint of the dark parts, and of the bright parts (multiplied, 1 = none) */ shadow: [number, number, number]; light: [number, number, number];
  /** lift the blacks (a faded, filmic floor) */ lift: number;
  /** darken toward the corners */ vig: number;
}

export const GRADES: Record<GradeLook, Grade & { name: string; note: string }> = {
  natural: { name: '🌿 Natural', note: 'gentle', sat: 1.12, con: 1.06, shadow: [0.98, 0.99, 1.03], light: [1.025, 1.0, 0.975], lift: 0, vig: 0.22 },
  golden: { name: '🌅 Golden', note: 'warm sun', sat: 1.1, con: 1.05, shadow: [1.0, 0.97, 0.98], light: [1.08, 1.0, 0.88], lift: 0.01, vig: 0.26 },
  crisp: { name: '❄️ Crisp', note: 'cool, clear', sat: 1.04, con: 1.1, shadow: [0.95, 0.99, 1.07], light: [0.99, 1.01, 1.04], lift: 0, vig: 0.16 },
  film: { name: '🎞️ Film', note: 'faded, retro', sat: 0.86, con: 0.96, shadow: [0.96, 1.0, 1.02], light: [1.05, 1.01, 0.92], lift: 0.06, vig: 0.3 },
  vivid: { name: '🍭 Vivid', note: 'bold colour', sat: 1.32, con: 1.12, shadow: [1.0, 0.99, 1.02], light: [1.02, 1.0, 0.99], lift: 0, vig: 0.18 },
  pastel: { name: '🌸 Pastel', note: 'soft, dreamy', sat: 0.82, con: 0.9, shadow: [1.02, 0.98, 1.04], light: [1.02, 1.0, 1.0], lift: 0.08, vig: 0.1 },
  mono: { name: '🖤 Black & white', note: 'classic', sat: 0, con: 1.12, shadow: [1, 1, 1], light: [1.0, 1.0, 0.98], lift: 0.02, vig: 0.28 },
};
export const GRADE_LOOKS = Object.keys(GRADES) as GradeLook[];
export const gradeOf = (k: string | undefined): Grade => GRADES[(k as GradeLook)] ?? GRADES.natural;
