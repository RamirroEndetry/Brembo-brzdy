// Graphics quality for weaker hardware.
//
// A tier is picked up front from the GPU name (and can be forced with ?q=low|medium|high),
// then a governor watches the real frame rate: first it lowers the render resolution,
// and if that is not enough it drops to the next tier. A downgrade is remembered in
// localStorage, so a weak machine starts straight in the tier that suited it last time.
const KEY = 'brzdy.quality';
export const TIERS = ['low', 'medium', 'high'];

export const SETTINGS = {
  high: { maxPixelRatio: 2, minPixelRatio: 1, antialias: true, shadowSize: 2048, workShadow: true, extraLights: true, clearcoat: true },
  medium: { maxPixelRatio: 1.25, minPixelRatio: 0.8, antialias: true, shadowSize: 1024, workShadow: true, extraLights: true, clearcoat: true },
  low: { maxPixelRatio: 1, minPixelRatio: 0.6, antialias: false, shadowSize: 1024, workShadow: false, extraLights: false, clearcoat: false },
};

function gpuName() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return String(name || '');
  } catch {
    return '';
  }
}

export function detectTier() {
  const forced = new URLSearchParams(location.search).get('q');
  if (forced === 'auto') rememberTier(null); // forget an earlier automatic downgrade
  if (TIERS.includes(forced)) return { tier: forced, forced: true, gpu: '' };
  const gpu = gpuName();
  const g = gpu.toLowerCase();
  let tier = 'high';
  if (/swiftshader|llvmpipe|softpipe|software|microsoft basic render/.test(g)) tier = 'low';
  else if (/intel|mali|adreno|powervr|videocore|apple gpu/.test(g) && !/arc\b|iris\(r\) xe max/.test(g)) tier = 'medium';
  else if (/mobi|android|iphone|ipad/i.test(navigator.userAgent)) tier = 'medium';
  if ((navigator.hardwareConcurrency || 8) <= 2 || (navigator.deviceMemory || 8) <= 2) tier = 'low';
  try {
    const saved = localStorage.getItem(KEY);
    if (TIERS.indexOf(saved) >= 0 && TIERS.indexOf(saved) < TIERS.indexOf(tier)) tier = saved;
  } catch {
    /* storage blocked */
  }
  return { tier, forced: false, gpu };
}

export function rememberTier(tier) {
  try {
    if (tier) localStorage.setItem(KEY, tier);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked */
  }
}

// Frame-rate governor. `sample(dt)` is fed every rendered frame; it calls
// setScale(k) with k in [0,1] (0 = minimum resolution of the tier) and
// downgrade() when even the minimum resolution cannot hold the target.
export function createGovernor({ setScale, downgrade, canDowngrade }) {
  const WINDOW = 1.5; // seconds per measurement
  const SLOW = 1 / 48; // average frame time above this = too slow
  const FAST = 1 / 57; // below this = headroom to sharpen again
  let scale = 1;
  let acc = 0;
  let frames = 0;
  let warmup = 2; // ignore shader compilation at the start and after changes
  let slowAtMin = 0;
  return {
    reset(newScale = 1) {
      scale = newScale;
      acc = frames = 0;
      warmup = 2;
      slowAtMin = 0;
      setScale(scale);
    },
    sample(dt) {
      if (dt <= 0 || dt > 0.25) return; // hidden tab or a hitch, not a trend
      if (warmup > 0) {
        warmup -= dt;
        return;
      }
      acc += dt;
      frames++;
      if (acc < WINDOW) return;
      const avg = acc / frames;
      acc = frames = 0;
      if (avg > SLOW) {
        if (scale > 0) {
          // big deficit -> big step
          scale = Math.max(0, scale - (avg > 1 / 30 ? 0.5 : 0.25));
          setScale(scale);
        } else if (canDowngrade() && ++slowAtMin >= 2) {
          downgrade();
        }
      } else {
        slowAtMin = 0;
        if (avg < FAST && scale < 1) {
          scale = Math.min(1, scale + 0.125);
          setScale(scale);
        }
      }
    },
  };
}
