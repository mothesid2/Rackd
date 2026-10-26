// Per-app web manifest builder. Written to <out>/manifest.webmanifest by scripts/write-manifest.mjs.
export interface ManifestInput {
  name: string; shortName: string; description: string; themeColor: string; backgroundColor: string;
  startUrl: string; scope: string; orientation?: 'any' | 'portrait' | 'landscape';
  shortcuts?: { name: string; shortName?: string; url: string; description?: string }[];
  iconBase?: string;
}

export function buildManifest(i: ManifestInput) {
  const base = i.iconBase ?? '/icons';
  return {
    name: i.name, short_name: i.shortName, description: i.description, lang: 'en-US', dir: 'ltr',
    start_url: i.startUrl, scope: i.scope, id: i.startUrl, display: 'standalone', display_override: ['standalone', 'minimal-ui'],
    orientation: i.orientation ?? 'any', theme_color: i.themeColor, background_color: i.backgroundColor,
    icons: [
      { src: `${base}/icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${base}/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `${base}/icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    ...(i.shortcuts?.length ? { shortcuts: i.shortcuts.map((s) => ({ name: s.name, short_name: s.shortName ?? s.name, description: s.description, url: s.url, icons: [{ src: `${base}/icon-192.png`, sizes: '192x192', type: 'image/png' }] })) } : {}),
  };
}
