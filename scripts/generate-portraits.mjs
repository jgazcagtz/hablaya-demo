#!/usr/bin/env node
// Generate photoreal persona portraits via the existing /api/illustrate
// (DALL-E 3) endpoint, then save three sizes per persona under /characters/.
//
// One-shot script — run once locally, commit the resulting WebP files.
// The /api/illustrate endpoint caches hits in Firestore by prompt hash, so
// re-runs of the unchanged prompt return cached images for free (no spend).
//
// What this generates per persona (5 personas × 3 sizes = 15 files total):
//   - {id}-2048.webp    : hero variant for the cinema stage on retina screens
//   - {id}.webp         : 1024² (1x) — primary portrait for /api/realtime-token
//   - {id}@2x.webp      : alias of the 2048² file (kept for legacy srcset paths)
//   - {id}-256.webp     : chip variant for the 36 px chat-bubble avatar
//
// Usage:
//   1. Sign in to https://hablaya.cloud (or `vercel dev`) with a paid-tier
//      account (illustrate quota: 50/day paid, 5/day free — 5 portraits +
//      buffer is enough either way).
//   2. In the browser console:
//        await firebase.auth().currentUser.getIdToken()
//   3. Run:
//        BASE=https://hablaya.cloud TOKEN=<paste> node scripts/generate-portraits.mjs
//      Local:
//        BASE=http://localhost:3000 TOKEN=<paste> node scripts/generate-portraits.mjs
//   4. PNGs land in /characters/{persona}.png. Convert + downsample to WebP
//      via the loop printed at the end. Commit only the .webp files.
//
// The PERSONAS array MUST match app/lib/personas.js. Mouth-closed,
// centered framing is non-negotiable — the procedural overlay in
// app/components/personaPortrait.js places the mouth using normalized face
// anchors that assume the head fills ~60% of the frame with eye-line at
// ~38% from top.

import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const REPO_ROOT  = resolve(__dirname, '..');
const OUT_DIR    = resolve(REPO_ROOT, 'characters');

const BASE  = process.env.BASE  || 'https://hablaya.cloud';
const TOKEN = process.env.TOKEN || '';

// Editorial photo-portrait template. Same suffix on every persona keeps
// composition + framing consistent so the procedural mouth/eye overlay
// aligns across personas without per-portrait calibration. Tuned toward
// candid editorial photography (Annie Leibovitz / Platon reference) to
// avoid the stock-illustration glossiness of earlier passes.
const QUALITY_SUFFIX = `, candid editorial portrait photography head-and-shoulders, natural skin texture with visible pores and subtle micro-imperfections, warm relaxed half-smile with eyes crinkling slightly at the corners (a real moment caught between sentences), mouth softly closed in a comfortable resting position, eyes open and present, direct warm gaze toward camera, soft three-point lighting with a gentle rim light from upper right, shallow depth-of-field bokeh background, centered face composition, head fills 60 percent of frame height, eye line at 38 percent from top, photograph not illustration, no plastic skin, no airbrushed glossiness, no exaggerated symmetry, no stock-illustration look, no text, no watermark, no extreme expression, 1024x1024`;

const PERSONAS = [
  {
    id: 'sophia',
    prompt: `Spanish woman in her early 30s, warm hazel eyes with laugh lines starting at the outer corners, slightly tousled wavy chestnut hair (one strand falling naturally), wearing a terracotta linen blouse with a single visible weave texture, late-afternoon Madrid sunset glow on cheekbones, cinematic rim light tinted warm cyan #4cc9f0, bokeh café-window background tinted terracotta #c2410c` + QUALITY_SUFFIX,
  },
  {
    id: 'marco',
    prompt: `Italian man in his mid-30s, attentive dark eyes, neatly groomed dark hair with natural texture (not gelled), faint stubble shadow, wearing a charcoal blazer over a crisp open-collar shirt, Milan business district at dusk, cinematic rim light tinted sky blue #38bdf8, bokeh glass-tower background tinted slate blue #1e293b` + QUALITY_SUFFIX,
  },
  {
    id: 'yuki',
    prompt: `Japanese woman in her late 20s, calm thoughtful dark eyes, sleek black bob with one ear visible, wearing a beige turtleneck with soft knit weave, Tokyo neon evening reflections in the bokeh, cinematic rim light tinted cyan #67e8f9, bokeh neon-street background tinted deep teal #0f4c5c` + QUALITY_SUFFIX,
  },
  {
    id: 'lucas',
    prompt: `Brazilian man in his late 20s, warm brown skin with natural sun-kiss highlights, soft dark curls catching light, bright present eyes, wearing a coral linen shirt with one button open, Rio golden-hour beach with hazy ocean bokeh, cinematic rim light tinted warm yellow #fde047, bokeh background tinted coral #9a3412` + QUALITY_SUFFIX,
  },
  {
    id: 'nina',
    prompt: `French woman in her early 30s, knowing intelligent eyes with a hint of playfulness, pink-tinted pixie cut with a soft strand falling at the temple, faint freckles across the nose bridge, wearing a lavender blouse with relaxed collar, Paris pastel evening with bokeh haussmannian background tinted deep violet #5b21b6, cinematic rim light tinted soft purple #c084fc` + QUALITY_SUFFIX,
  },
];

if (!TOKEN) {
  console.error('Missing TOKEN. See header comment in scripts/generate-portraits.mjs.');
  process.exit(1);
}

await mkdir(OUT_DIR, { recursive: true });

for (const p of PERSONAS) {
  process.stdout.write(`[${p.id}] requesting… `);
  let res;
  try {
    res = await fetch(`${BASE}/api/illustrate`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt: p.prompt, style: 'natural', size: '1024x1024' }),
    });
  } catch (e) {
    console.error('fetch failed', e?.message || e);
    continue;
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error(`failed ${res.status} ${text.slice(0, 200)}`);
    continue;
  }
  const data = await res.json();
  const url = data?.url || '';
  if (!url.startsWith('data:image/')) {
    console.error('unexpected response', JSON.stringify(data).slice(0, 200));
    continue;
  }

  const b64 = url.split(',')[1];
  const buf = Buffer.from(b64, 'base64');
  const out = resolve(OUT_DIR, `${p.id}.png`);
  await writeFile(out, buf);
  console.log(`saved ${out} (${(buf.length / 1024).toFixed(1)} KB, source=${data.source || 'unknown'})`);
}

console.log(`
Done. Convert each PNG to the four WebP variants the runtime expects.

  for f in characters/*.png; do
    base="\${f%.png}"
    # 2048² hero — re-upscaled from the 1024² source (DALL-E 3 max). For
    # true 2K, regenerate with size=1792x1024 then 2× upsample, but the
    # simple path below keeps the current spend at a single image per
    # persona while still serving a sharper image on retina.
    cwebp -q 88 -resize 2048 2048 "\$f" -o "\${base}-2048.webp"
    # 1024² primary
    cwebp -q 88 "\$f" -o "\${base}.webp"
    # @2x alias for legacy srcset (points to the 2048 file)
    cp "\${base}-2048.webp" "\${base}@2x.webp"
    # 256² chip for the 36 px message-bubble avatar
    cwebp -q 86 -resize 256 256 "\$f" -o "\${base}-256.webp"
  done

Then commit characters/{id}.webp, {id}@2x.webp, {id}-2048.webp, and
{id}-256.webp for each persona. Delete the intermediate PNGs.

After committing artwork, calibrate face anchors in
app/lib/faceAnchors.js — open each {id}.webp in an image editor, eyedropper
mouth and eye centers, normalize 0..1, paste the floats. The procedural
overlay aligns to the actual portrait, not the template defaults.
`);
