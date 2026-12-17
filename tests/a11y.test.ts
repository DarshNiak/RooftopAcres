import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { colourFor } from '../src/account/profiles';
import { FARMER_COLOURS, FARMER_COLOURS_CB, FARMER_PALETTE } from '../src/render/palette';

describe('accessibility settings', () => {
  it('colour-blind friendly farmer colours swap the set but keep each farmer in the same slot', () => {
    expect(FARMER_COLOURS_CB.length).toBe(FARMER_COLOURS.length);
    expect(new Set(FARMER_COLOURS_CB).size).toBe(FARMER_COLOURS_CB.length);
    const names = ['yumpri', 'dad', 'uncle', 'sam_1', 'mira'];
    const normal = names.map(colourFor);
    FARMER_PALETTE.cb = true;
    const safe = names.map(colourFor);
    FARMER_PALETTE.cb = false;
    names.forEach((_, i) => expect(FARMER_COLOURS_CB.indexOf(safe[i])).toBe(FARMER_COLOURS.indexOf(normal[i])));
    expect(names.map(colourFor)).toEqual(normal);
  });
  it('text size reaches every font size outside the fixed-size controls', () => {
    const css = readFileSync('src/style.css', 'utf8');
    const fixed = /\.(gbtn|speedo|pedal|wheel|gearbox|dtools|cruise|dkeys|dmini|wbtn|wstick|fps-meter|chatbadge|tabbar|navdial|navneedle|pttbtn|dlayout)\b/;
    const loose = css.split('\n').filter(l => /font-size: *\d/.test(l) && !fixed.test(l));
    expect(loose).toEqual([]);
  });
});
