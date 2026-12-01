let pending = null;

// Router and Talk share one request and one release identity per document.
export function loadAssetManifest() {
  if (!pending) {
    const request = fetch('/asset-manifest.json', { cache: 'no-cache' })
      .then((response) => {
        if (!response.ok) throw new Error(`asset_manifest_failed:${response.status}`);
        return response.json();
      }).catch((error) => {
        if (pending === request) pending = null;
        throw error;
      });
    pending = request;
  }
  return pending;
}
