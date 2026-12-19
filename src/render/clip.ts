// Let a hand-written shader be cut by the renderer's clipping planes (the headset table's edges, xr.ts).
// Built-in materials do this by themselves; with no planes set this costs nothing.
import type { ShaderMaterial } from 'three';

const MAIN = /void\s+main\s*\(\s*\)\s*\{/;
/** `view`: the shader's own view-space position expression, as it stands at the end of its main(). */
export function clippable<M extends ShaderMaterial>(m: M, view = 'mvPosition.xyz'): M {
  m.clipping = true;
  const v = m.vertexShader, end = v.lastIndexOf('}');
  m.vertexShader = '#include <clipping_planes_pars_vertex>\n' + v.slice(0, end) + `#if NUM_CLIPPING_PLANES > 0\n  vClipPosition = -(${view});\n#endif\n` + v.slice(end);
  m.fragmentShader = '#include <clipping_planes_pars_fragment>\n' + m.fragmentShader.replace(MAIN, 'void main() {\n#include <clipping_planes_fragment>\n');
  return m;
}
