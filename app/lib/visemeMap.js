// Grapheme → mouth-shape lookup. Used by lipsync.js to augment formant
// analysis with phoneme cues from the live transcript
// stream. The result blends with the formant-derived shape so the mouth
// lands on the right vowel even when F1/F2 is ambiguous.
//
// Output vocabulary matches lipsync.js classifyShape:
//   closed  silence / pause / lips-pressed consonants
//   half    mid-energy default (most coronal/velar consonants)
//   open    "ah" — low front-back vowel
//   round   "oh / oo" — rounded vowel
//   wide    "ee / iy" — high front vowel
//
// Spanish, Italian, Portuguese, English, and French share enough
// orthographic regularity that a rule-based lookup at the grapheme level
// gets ~70% of vowels right without a real g2p. The remaining error gets
// hidden by the formant component during blending.

const SHAPE_DEFAULTS = {
  // Open vowels — low, mouth dropped open
  'a': 'open',  'á': 'open',  'à': 'open',  'â': 'open',  'ä': 'open',  'ã': 'open',
  // Mid-front vowels — somewhere between half and wide depending on context.
  // Default to wide; the blend with formant rescues mid cases.
  'e': 'wide',  'é': 'wide',  'è': 'half',  'ê': 'wide',  'ë': 'wide',
  // High-front vowels — wide spread
  'i': 'wide',  'í': 'wide',  'ì': 'wide',  'î': 'wide',  'ï': 'wide',
  // Mid-back vowels — rounded
  'o': 'round', 'ó': 'round', 'ò': 'round', 'ô': 'round', 'ö': 'round', 'õ': 'round',
  // High-back vowels — heavy rounding (French 'u' included)
  'u': 'round', 'ú': 'round', 'ù': 'round', 'û': 'round', 'ü': 'round',
  // y as vowel — wide
  'y': 'wide',
  // Bilabials — lips pressed
  'b': 'closed', 'p': 'closed', 'm': 'closed',
  // Labiodentals — lower lip on upper teeth, reads as closed
  'f': 'closed', 'v': 'closed',
  // Coronal consonants — small mid opening
  't': 'half', 'd': 'half', 'n': 'half', 's': 'half', 'z': 'half',
  'l': 'half', 'r': 'half', 'ñ': 'half', 'ç': 'half',
  // Velar / glottal consonants
  'k': 'half', 'g': 'half', 'q': 'half', 'x': 'half', 'c': 'half',
  'h': 'half', 'j': 'half',
  // Approximant w — rounded lips
  'w': 'round',
  // Punctuation / whitespace → mouth closes
  ' ': 'closed', '\t': 'closed', '\n': 'closed',
  '.': 'closed', ',': 'closed', '!': 'closed', '?': 'closed',
  ';': 'closed', ':': 'closed', '"': 'closed', "'": 'closed',
  '(': 'closed', ')': 'closed', '—': 'closed', '–': 'closed', '-': 'closed',
  '¿': 'closed', '¡': 'closed', '«': 'closed', '»': 'closed',
};

/**
 * Map a single grapheme to a coarse mouth shape. `lang` is reserved for
 * future per-language overrides (e.g. French nasal vowels) — currently
 * the same table is used everywhere because the inter-language difference
 * is smaller than the formant-driven correction layered on top.
 *
 * Returns one of: 'closed' | 'half' | 'open' | 'round' | 'wide'.
 * Unknown characters fall back to 'half' (a neutral mid mouth).
 */
export function graphemeToShape(char, _lang = 'es') {
  if (!char) return 'half';
  const c = String(char).toLowerCase();
  return SHAPE_DEFAULTS[c] || 'half';
}

/**
 * Combine a transcript-derived shape with a formant-derived shape using
 * energy as the arbiter. The intent:
 *   - At true silence (energy < ~0.05), close the mouth regardless of
 *     transcript (the formant analyzer is the ground truth for
 *     "is sound actually playing right now").
 *   - During quick consonants, the transcript may indicate 'closed' even
 *     though the listener perceives a continuous voiced segment — defer
 *     to formant in that case so the mouth doesn't slam shut on every
 *     plosive in fast speech.
 *   - Otherwise the transcript shape is preferred (it knows the phoneme,
 *     formant only knows its rough vowel class).
 */
export function blendShapes(transcriptShape, formantShape, energy) {
  if (energy < 0.05) return 'closed';
  if (transcriptShape === 'closed' && formantShape && formantShape !== 'closed') {
    return formantShape;
  }
  return transcriptShape || formantShape || 'half';
}
