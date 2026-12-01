// Per-persona scene backdrops for the cinematic voice mode (#voice2).
//
// Each entry returns CSS-variable assignments applied to .voice2-shell.cinema:
//   --scene-grad-1, --scene-grad-2, --scene-grad-3 — three stops for the conic-gradient
//   --scene-tint                                    — secondary tint for the haze layer
//   --rim-listening, --rim-thinking, --rim-speaking — state-specific rim glow colors
//   --aura-color                                    — speaking-state aura ring color
//
// applyBackdrop(rootEl, persona) writes the variables on the element.
// The CSS in style.css consumes them — no runtime DOM mutation beyond setProperty.

const SCENES = {
  sophia: {
    grad1: '#fde68a', // amber haze
    grad2: '#fb923c', // terracotta
    grad3: '#9a3412', // deep brick
    tint:  '#fef3c7',
  },
  marco: {
    grad1: '#bfdbfe',
    grad2: '#60a5fa',
    grad3: '#1e293b',
    tint:  '#dbeafe',
  },
  yuki: {
    grad1: '#67e8f9',
    grad2: '#22d3ee',
    grad3: '#0f4c5c',
    tint:  '#cffafe',
  },
  lucas: {
    grad1: '#fde047',
    grad2: '#fb923c',
    grad3: '#9a3412',
    tint:  '#fef3c7',
  },
  nina: {
    grad1: '#f9a8d4',
    grad2: '#c084fc',
    grad3: '#5b21b6',
    tint:  '#fae8ff',
  },
};

export function getScene(personaId) {
  return SCENES[personaId] || SCENES.sophia;
}

export function applyBackdrop(rootEl, persona) {
  if (!rootEl || !persona) return;
  const scene = getScene(persona.id);
  const palette = persona.palette || { aura: '#f7a072', rim: '#4cc9f0', ambient: '#1e293b' };

  rootEl.style.setProperty('--scene-grad-1', scene.grad1);
  rootEl.style.setProperty('--scene-grad-2', scene.grad2);
  rootEl.style.setProperty('--scene-grad-3', scene.grad3);
  rootEl.style.setProperty('--scene-tint', scene.tint);

  rootEl.style.setProperty('--rim-listening', palette.rim);
  rootEl.style.setProperty('--rim-thinking',  '#7c3aed'); // shared violet across personas
  rootEl.style.setProperty('--rim-speaking',  palette.aura);
  rootEl.style.setProperty('--aura-color',    palette.aura);
}
