import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync('app/views/talk.js', 'utf8');

describe('Talk async mount lifecycle', () => {
  it('invalidates stale CSS work before it can select the active mode asset', () => {
    const loader = source.slice(
      source.indexOf('async function ensureTalkModeCss'),
      source.indexOf('function disableTalkModeCss'),
    );
    const ready = loader.indexOf('await record.ready;');
    const guard = loader.indexOf('if (!isCurrentMount(generation)) return false;', ready);
    const selectAsset = loader.indexOf('for (const candidate of _modeCssLinks.values())', ready);

    expect(loader).toContain('async function ensureTalkModeCss(mode, generation)');
    expect(ready).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(ready);
    expect(selectAsset).toBeGreaterThan(guard);
  });

  it('guards every awaited mount phase and publishes delegates for teardown', () => {
    const mount = source.slice(
      source.indexOf('export async function mount'),
      source.indexOf('export function unmount'),
    );
    const resourcesAwait = mount.indexOf('await Promise.all([ensureTalkModeCss(mode, generation), loadModeModule(mode)])');
    const publish = mount.indexOf('_active = nextMod;');
    const delegateAwait = mount.indexOf('await nextMod.mount(');

    expect(mount).toContain('const generation = ++_mountGeneration;');
    expect(resourcesAwait).toBeGreaterThan(-1);
    expect(mount.indexOf('if (!cssReady || !isCurrentMount(generation)) return;', resourcesAwait)).toBeGreaterThan(resourcesAwait);
    expect(publish).toBeGreaterThan(resourcesAwait);
    expect(delegateAwait).toBeGreaterThan(publish);
    expect(mount.indexOf('if (!isCurrentMount(generation)) return;', delegateAwait)).toBeGreaterThan(delegateAwait);
  });

  it('invalidates pending mounts before delegated teardown on route exit', () => {
    const unmount = source.slice(source.indexOf('export function unmount'));

    expect(unmount).toMatch(/_mountGeneration \+= 1;[\s\S]*?_active\.unmount\(\)/);
    expect(unmount).toMatch(/removeAttribute\('data-talk-mode'\)[\s\S]*?disableTalkModeCss\(\)/);
  });
});
