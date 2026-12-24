import { useEffect, useState } from 'react';
import { ACCENT_SWATCH, C, FONT, TYPE, display, kicker, mono } from '../theme';
import { ALL_FUELS, type DataSourceId, type VehicleId } from '../data/types';
import { useApp, MAPS_SITE_IDS, mapsSiteLabel, VEHICLE_PRESETS } from '../state/store';
import {
  cacheStats,
  clearStationsCache,
  stationsCacheDebug,
  type StationsCacheDebug,
  type StationsCacheStats,
} from '../data/stationsCache';
import { setDebugEnabled, useDebugMode } from '../lib/debugMode';
import { setForcedOffline, useForcedOffline } from '../lib/connectivity';
import {
  SW_ASSET_CACHE,
  SW_BASEMAP_CACHE,
  SW_DATA_CACHE,
  SW_SHELL_CACHE,
  SW_TILE_CACHE,
} from '../lib/swCaches';
import {
  cacheTier,
  collectSwCaches,
  fmtAgeMs,
  roundCoord,
  type DebugSnapshot,
} from '../lib/debugSnapshot';
import { clearFavoritePrices } from '../data/favoritePrices';
import { clearTileCache, tileCacheStats, type TileCacheStats } from '../lib/tileCache';
import { agoLabelFrom, fmtDecimal, sizeLabel } from '../lib/format';
import {
  accentLabel,
  fuelLabel,
  sourceSublabel,
  countriesLabel,
  countryName,
  sourceTitle,
  themeLabel,
  vehicleLabel,
} from '../lib/labels';
import { ACCENTS, THEMES } from '../lib/colorScheme';
import { CONTENT_MAX_WIDTH, useIsDesktop } from '../lib/layout';
import { LOCALES, type Locale } from '../lib/locale';
import Discounts from '../components/Discounts';
import type { BrandDiscounts } from '../lib/brandDiscounts';
import { m } from '../paraglide/messages.js';
import { HAS_NATIVE_MAPS } from '../lib/env';
import FoldSection, { FOLD_ROW, RowChevron, RowTitle } from '../components/FoldSection';
import ActionPill, { actionPillInk } from '../components/ActionPill';
import CrossIcon from '../components/CrossIcon';
import { showToast } from '../lib/toast';
import { askToInstall, useInstallReady } from '../state/installOffer';
import { LogoLockup } from '../components/Logo';
import LocateIcon from '../components/LocateIcon';
import { APP_VERSION, REPO_URL } from '../lib/appUpdate';
import { bugReportUrl, environmentLines } from '../lib/issueReport';

const SECTION_LABEL: React.CSSProperties = { ...kicker(), margin: '0 0 10px' };

/** The mark at the end of a line that opens something. The size is stated: inside
    a button the browser would set its own. */
const CHEVRON: React.CSSProperties = { color: C.faint, fontSize: TYPE.lead };
/** Credits links — as dim as the text around them, under the price sources */
/** The first two brands, and how many more */
function discountsValue(discounts: BrandDiscounts): string {
  const brands = Object.keys(discounts);
  if (!brands.length) return m.settings_discounts_none();
  const shown = brands.slice(0, 2).join(', ');
  return brands.length > 2 ? `${shown} ${m.filters_brands_more({ count: brands.length - 2 })}` : shown;
}

const CREDIT_LINK: React.CSSProperties = { color: C.mut, textDecoration: 'underline' };

const SOURCES: DataSourceId[] = ['auto', 'fr', 'es', 'ad', 'pt', 'lu', 'demo'];

const FEEDBACK_EMAIL = 'plein@zadkiel.fr';

const VEHICLES: VehicleId[] = ['car', 'motorcycle'];

function geoStatusLabel(
  status: 'granted' | 'denied' | 'unavailable' | 'pending' | 'failed',
): string {
  switch (status) {
    case 'granted':
      return m.settings_geo_granted();
    case 'denied':
      return m.settings_geo_denied();
    case 'unavailable':
      return m.settings_geo_unavailable();
    case 'pending':
      return m.settings_geo_pending();
    case 'failed':
      return m.settings_geo_failed();
  }
}

/** The same status in a word or two, for the closed row */
function geoValue(status: 'granted' | 'denied' | 'unavailable' | 'pending' | 'failed'): string {
  switch (status) {
    case 'granted':
      return m.settings_geo_value_on();
    case 'denied':
      return m.settings_geo_value_denied();
    case 'pending':
      return m.settings_geo_pending();
    default:
      return m.settings_geo_value_none();
  }
}

/** A country goes by its name alone in the closed row, without its domain */
function sourceValue(id: DataSourceId): string {
  return id === 'auto' || id === 'demo' ? sourceTitle(id) : countryName(id);
}

function offlineValue(
  stats: StationsCacheStats | null,
  forced: boolean,
  debugOn: boolean,
): string | undefined {
  if (forced) return m.settings_offline_value_forced();
  if (debugOn) return m.settings_debug_overlay_title();
  if (stats == null) return undefined;
  if (stats.areas === 0) return m.settings_offline_value_empty();
  return m.settings_offline_value({ count: stats.areas, size: sizeLabel(stats.bytes) });
}

/**
 * Each language names itself in its own words — someone who lands on a locale
 * they can't read has to be able to find their way back out.
 */
function localeName(locale: Locale): string {
  switch (locale) {
    case 'en':
      return m.locale_name_en({}, { locale: 'en' });
    case 'es':
      return m.locale_name_es({}, { locale: 'es' });
    case 'ca':
      return m.locale_name_ca({}, { locale: 'ca' });
    case 'pt':
      return m.locale_name_pt({}, { locale: 'pt' });
    default:
      return m.locale_name_fr({}, { locale: 'fr' });
  }
}

/**
 * What the app is holding for offline use, and the way to drop it. The same
 * numbers the acceptance criteria talk about (areas, footprint, oldest fetch,
 * whether any of it survives a reload) — there is nothing else to look at,
 * since instrumentation here has to be data rather than console logs.
 */
/** Friendly names for the sw.js cache buckets (debug chrome, English-only) */
const SW_CACHE_NAMES: Record<string, string> = {
  [SW_ASSET_CACHE]: 'App assets',
  [SW_SHELL_CACHE]: 'App shell',
  [SW_TILE_CACHE]: 'Basemap tiles',
  [SW_BASEMAP_CACHE]: 'Basemap style & fonts',
  [SW_DATA_CACHE]: 'Brand data',
};

/** Chrome's non-standard estimate() breakdown, when it offers one */
interface EstimateDetails {
  usage: number | null;
  quota: number | null;
  caches: number | null;
  indexedDB: number | null;
}

/**
 * Extended diagnostics under the cache summary: per-area rows, the
 * service-worker cache counts against their sw.js caps, the origin storage
 * estimate, and a JSON copy button. English on purpose — data for a bug
 * report, under the debug-chrome exemption (CLAUDE.md, Language) — but laid
 * out as proper rows, not a raw dump. Coordinates ride the ~1 km grid so a
 * screenshot cannot leak the tester's exact position.
 */
function CacheDetails() {
  const [cache, setCache] = useState<StationsCacheDebug | null>(null);
  const [swCaches, setSwCaches] = useState<DebugSnapshot['storage']['swCaches']>([]);
  const [estimate, setEstimate] = useState<EstimateDetails>({
    usage: null,
    quota: null,
    caches: null,
    indexedDB: null,
  });
  const [copied, setCopied] = useState(false);

  // Fresh on open, and kept fresh while open — a background revalidation or
  // an eviction landing under the reader's eyes must show up.
  useEffect(() => {
    let live = true;
    const load = () => {
      setCache(stationsCacheDebug());
      void collectSwCaches().then((next) => {
        if (live) setSwCaches(next);
      });
      void navigator.storage
        ?.estimate?.()
        .then((est) => {
          if (!live) return;
          const details = (est as { usageDetails?: Record<string, number> }).usageDetails;
          setEstimate({
            usage: est?.usage ?? null,
            quota: est?.quota ?? null,
            caches: details?.caches ?? null,
            indexedDB: details?.indexedDB ?? null,
          });
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  const copy = async () => {
    const payload = { areaCache: cache, swCaches, storageEstimate: estimate };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard denied — the numbers stay readable on screen */
    }
  };

  const caption: React.CSSProperties = {
    fontSize: TYPE.caps,
    fontWeight: 700,
    letterSpacing: '.08em',
    textTransform: 'uppercase',
    color: C.mut,
    margin: '12px 0 4px',
  };
  const row: React.CSSProperties = {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
    padding: '5px 0',
  };
  const tierColor = (tier: string) => (tier === 'fresh' ? C.mut : tier === 'revalidate' ? C.body : C.warn);

  return (
    <div
      data-testid="cache-details"
      style={{ padding: '2px 16px 12px', borderBottom: `1px solid ${C.divider}`, fontSize: TYPE.fact }}
    >
      <div style={caption}>Cached areas</div>
      {cache != null && cache.areas.length === 0 && (
        <div style={{ color: C.mut, padding: '4px 0' }}>None</div>
      )}
      {cache?.areas.map((a) => (
        <div key={a.key} style={row}>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: C.ink, fontWeight: 600 }}>
              {a.source} · {roundCoord(a.center.lat)}, {roundCoord(a.center.lng)}
            </div>
            <div style={{ color: C.mut, fontSize: TYPE.fact, marginTop: 1 }}>
              {a.stationCount} stations · {a.fetchRadiusKm} km radius
              {a.payloadInMemory ? ' · in memory' : ''}
            </div>
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div style={{ font: mono(600, TYPE.fact), color: C.body }}>{sizeLabel(a.bytes)}</div>
            <div style={{ fontSize: TYPE.fact, marginTop: 1, color: tierColor(cacheTier(a.fetchedAt)) }}>
              {fmtAgeMs(Date.now() - a.fetchedAt)} ago · {cacheTier(a.fetchedAt)}
            </div>
          </div>
        </div>
      ))}
      {cache != null && (
        <div style={{ color: C.mut, fontSize: TYPE.fact, padding: '2px 0' }}>
          {cache.durable ? 'Durable (IndexedDB)' : 'In-memory only'} ·{' '}
          {cache.hydrated ? 'hydrated' : 'hydrating'}
          {cache.pendingPuts + cache.pendingDeletes > 0
            ? ` · ${cache.pendingPuts + cache.pendingDeletes} pending writes`
            : ''}
        </div>
      )}

      {swCaches.length > 0 && (
        <>
          <div style={caption}>Service worker caches</div>
          {swCaches.map((c) => (
            <div key={c.name} style={row}>
              <span style={{ color: C.body }}>{SW_CACHE_NAMES[c.name] ?? c.name}</span>
              <span style={{ font: mono(600, TYPE.fact), color: C.body }}>
                {c.entries}
                {c.cap != null && <span style={{ color: C.mut }}> / {c.cap}</span>}
              </span>
            </div>
          ))}
        </>
      )}

      {estimate.usage != null && (
        <>
          <div style={caption}>Origin storage (browser estimate)</div>
          <div style={row}>
            <span style={{ color: C.body }}>Used</span>
            <span style={{ font: mono(600, TYPE.fact), color: C.body }}>{sizeLabel(estimate.usage)}</span>
          </div>
          {estimate.quota != null && (
            <div style={row}>
              <span style={{ color: C.body }}>Quota</span>
              <span style={{ font: mono(600, TYPE.fact), color: C.body }}>
                {sizeLabel(estimate.quota)}
              </span>
            </div>
          )}
          {(estimate.caches != null || estimate.indexedDB != null) && (
            <div style={{ color: C.mut, fontSize: TYPE.fact, padding: '2px 0' }}>
              {estimate.caches != null ? `Cache Storage ${sizeLabel(estimate.caches)}` : ''}
              {estimate.caches != null && estimate.indexedDB != null ? ' · ' : ''}
              {estimate.indexedDB != null ? `IndexedDB ${sizeLabel(estimate.indexedDB)}` : ''}
            </div>
          )}
          {/* Opaque padding: tiles used to be cached as no-cors (opaque)
              responses, and Chromium charges each of those ~7 MB against
              the quota to keep cross-origin sizes unguessable — the « used »
              figure balloons by gigabytes while the disk barely notices.
              Tiles are CORS responses now, so this only describes a tile
              cache generation an older service worker left behind. */}
          <div style={{ color: C.mut, fontSize: TYPE.fact, lineHeight: 1.5, padding: '2px 0' }}>
            May include ~7 MB of browser padding per map tile cached by an older version (opaque
            responses) — actual disk use is far smaller.
          </div>
        </>
      )}

      <button
        onClick={() => void copy()}
        style={{
          marginTop: 10,
          font: mono(600, TYPE.caps),
          color: C.body,
          background: C.surface2,
          border: `1px solid ${C.border12}`,
          borderRadius: 10,
          padding: '6px 12px',
          cursor: 'pointer',
        }}
      >
        {copied ? 'Copied ✓' : 'Copy JSON'}
      </button>
    </div>
  );
}

/** One switch row of the Offline data card — title, hint, sliding knob */
function SwitchRow({
  title,
  sub,
  checked,
  onToggle,
  testId,
}: {
  title: string;
  sub: string;
  checked: boolean;
  onToggle: () => void;
  testId: string;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      data-testid={testId}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '14px 16px',
        borderTop: `1px solid ${C.divider}`,
        cursor: 'pointer',
        width: '100%',
        textAlign: 'left',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: TYPE.name, fontWeight: 600, color: C.ink }}>{title}</div>
        <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 2 }}>{sub}</div>
      </div>
      <span
        aria-hidden="true"
        style={{
          width: 40,
          height: 24,
          borderRadius: 12,
          background: checked ? C.accent : C.toggleOff,
          position: 'relative',
          flexShrink: 0,
          transition: 'background .2s var(--ease-snap)',
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 3,
            left: 3,
            width: 18,
            height: 18,
            borderRadius: '50%',
            background: C.surface,
            boxShadow: `0 1px 3px ${C.shadow40}`,
            // The knob travels on transform, never on `left`: a layout
            // property re-lays-out on every animation frame where the
            // compositor moves a transform for free
            transform: checked ? 'translateX(16px)' : 'none',
            transition: 'transform .2s var(--ease-snap)',
          }}
        />
      </span>
    </button>
  );
}

interface CacheReadout {
  stats: StationsCacheStats | null;
  tiles: TileCacheStats | null;
  /** Counts the clears: a new round reads everything again */
  round: number;
  refresh: () => void;
}

/** Loaded on every open (the screen remounts) and refreshed while the reader
    stays: the readout must follow a clear or a background fetch. */
function useCacheReadout(): CacheReadout {
  const [stats, setStats] = useState<StationsCacheStats | null>(null);
  const [tiles, setTiles] = useState<TileCacheStats | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () => {
      void cacheStats().then((next) => {
        if (live) setStats(next);
      });
      void tileCacheStats().then((next) => {
        if (live) setTiles(next);
      });
    };
    load();
    const timer = setInterval(load, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [round]);
  return { stats, tiles, round, refresh: () => setRound((n) => n + 1) };
}

function CachedData({ cache, onCleared }: { cache: CacheReadout; onCleared: () => void }) {
  const { stats, tiles, round, refresh } = cache;
  const [busy, setBusy] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const tileCount = tiles?.tiles ?? 0;
  const hasAnything = (stats?.areas ?? 0) > 0 || tileCount > 0;

  const clear = async () => {
    setBusy(true);
    // Favorite prices and the basemap tiles are cache-class data too —
    // « Clear offline data » drops all three
    await Promise.all([clearStationsCache(), clearFavoritePrices(), clearTileCache()]);
    setBusy(false);
    refresh();
    onCleared();
  };

  return (
    <>
      {/* The summary row expands into the raw diagnostics on tap */}
      <button
        onClick={() => setDetailsOpen((v) => !v)}
        aria-expanded={detailsOpen}
        aria-label={m.settings_cache_details_toggle()}
        title={m.settings_cache_details_toggle()}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '12px 16px',
          borderBottom: `1px solid ${C.divider}`,
          fontSize: TYPE.fact,
          lineHeight: 1.55,
          color: C.mut,
          cursor: 'pointer',
          width: '100%',
          textAlign: 'left',
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <div data-testid="cache-stats">
            {stats == null || stats.areas === 0
              ? m.settings_cache_empty()
              : m.settings_cache_summary({
                  count: stats.areas,
                  size: sizeLabel(stats.bytes),
                  age: stats.oldestFetchedAt != null ? agoLabelFrom(stats.oldestFetchedAt) : '',
                })}
            {tiles != null && tiles.tiles > 0 && (
              <div>
                {m.settings_cache_tiles_summary({
                  count: tiles.tiles,
                  size: sizeLabel(tiles.bytes),
                })}
              </div>
            )}
          </div>
          {stats != null && !stats.durable && (
            <div style={{ color: C.warn, marginTop: 2 }}>{m.settings_cache_volatile()}</div>
          )}
        </div>
        <span
          aria-hidden="true"
          style={{
            ...CHEVRON,
            transform: detailsOpen ? 'rotate(90deg)' : 'none',
            transition: 'transform .25s var(--ease-snap)',
            flexShrink: 0,
          }}
        >
          ›
        </span>
      </button>
      {detailsOpen && <CacheDetails key={round} />}
      <button
        onClick={() => void clear()}
        disabled={busy || stats == null || !hasAnything}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '14px 16px',
          cursor: hasAnything ? 'pointer' : 'default',
          width: '100%',
          textAlign: 'left',
          opacity: hasAnything ? 1 : 0.5,
        }}
      >
        <span style={{ flex: 1, fontSize: TYPE.name, fontWeight: 600, color: C.ink }}>
          {m.settings_cache_clear()}
        </span>
        <span style={CHEVRON}>›</span>
      </button>
    </>
  );
}

/**
 * The settings: the open sections first, then the ones rarely needed, folded
 * into rows. A page on the phone; in a window, what the panel over the map
 * holds (MapScreen owns the slot), under a header that stays put.
 */
export default function Settings() {
  const app = useApp();
  const desktop = useIsDesktop();
  const canInstall = useInstallReady();
  const debugOn = useDebugMode();
  const forcedOffline = useForcedOffline();
  const cache = useCacheReadout();
  const { fuel, vehicle, tank, consumption, sourceId, geoStatus, geoLocating, mapsSite } = app;
  // Slider ranges follow the profile (a motorcycle tank is far smaller than a car's)
  const tankRange =
    vehicle === 'motorcycle' ? { min: 5, max: 30, step: 1 } : { min: 30, max: 80, step: 5 };
  const otherVehicle: VehicleId = vehicle === 'car' ? 'motorcycle' : 'car';
  const otherPreset = VEHICLE_PRESETS[otherVehicle];

  const geoOff =
    !geoLocating &&
    (geoStatus === 'denied' || geoStatus === 'unavailable' || geoStatus === 'failed');
  const sourceDown = app.stations.lastError != null;

  // Diagnostic block the mail and the GitHub issue both arrive with — data,
  // not copy, so it is assembled in English rather than through the catalog
  const environment = environmentLines();
  const diagnostics = `--\n${environment}`;
  // The message functions re-run on every render, so the prefilled mail
  // follows a locale switch without any extra wiring
  const feedbackHref = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(
    m.feedback_mail_subject(),
  )}&body=${encodeURIComponent(m.feedback_mail_body({ details: diagnostics }))}`;
  const contactRows: {
    title: string;
    sub: string;
    href: string;
    external?: boolean;
    mono?: boolean;
    titleAttr?: string;
  }[] = [
    { title: m.settings_feedback_email_title(), sub: FEEDBACK_EMAIL, href: feedbackHref },
    {
      title: m.settings_feedback_github_title(),
      sub: m.settings_feedback_github_sub(),
      // The bug form rather than a blank issue: it is what asks for the debug
      // overlay snapshot, and it arrives with the environment already filled in
      href: bugReportUrl(environment),
      external: true,
    },
    {
      title: m.settings_feedback_version_title(),
      sub: APP_VERSION,
      href: `${REPO_URL}/commit/${APP_VERSION.split('+')[0]}`,
      external: true,
      mono: true,
      titleAttr: m.settings_credits_commit_title(),
    },
  ];

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {desktop && (
        <div
          style={{
            height: 58,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 14px 0 20px',
            borderBottom: `1px solid ${C.border08}`,
          }}
        >
          <h1 style={{ ...display(TYPE.title), margin: 0 }}>{m.settings_title()}</h1>
          <ActionPill
            tone="neutral"
            onClick={() => app.back()}
            aria-label={m.settings_close_aria()}
            icon={<CrossIcon color={actionPillInk('neutral')} />}
          />
        </div>
      )}
      {/* The scroll container spans the whole width; only the column inside is
          capped. Merged into one div, the wheel would go dead over the side
          margins of a wide phone screen. */}
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <div
          style={{
            maxWidth: CONTENT_MAX_WIDTH,
            width: '100%',
            margin: '0 auto',
            padding: desktop ? '0 16px 20px' : 'calc(16px + var(--safe-top)) 20px 20px',
            boxSizing: 'border-box',
          }}
        >
          {/* Brand header, on a phone: a window has the logo in its side menu */}
          {!desktop && (
            <>
              <div style={{ marginBottom: 22 }}>
                <LogoLockup tile={52} glyph={34} fontSize={26} tagline={m.settings_brand_tagline()} glow />
              </div>
              <h1 style={{ ...display(TYPE.title), margin: 0 }}>{m.settings_title()}</h1>
            </>
          )}

          {/* Vehicle */}
          <div style={{ marginTop: 18 }}>
            <h2 style={SECTION_LABEL}>{m.settings_vehicle_section()}</h2>
            <div
              style={{
                background: C.surface,
                border: `1px solid ${C.border}`,
                borderRadius: 16,
                padding: 16,
              }}
            >
              <div style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink, marginBottom: 10 }}>
                {m.settings_profile()}
              </div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
                {VEHICLES.map((v) => {
                  const active = vehicle === v;
                  return (
                    <button
                      key={v}
                      className="press"
                      onClick={() => app.setVehicle(v)}
                      aria-pressed={active}
                      style={{
                        flex: 1,
                        background: active ? C.accent : 'transparent',
                        color: active ? C.onAccent : C.body,
                        fontSize: TYPE.text,
                        fontWeight: 700,
                        padding: '10px 0',
                        borderRadius: 16,
                        border: active ? `1px solid ${C.accent}` : `1px solid ${C.border12}`,
                        cursor: 'pointer',
                        textAlign: 'center',
                        transition:
                          'background .25s var(--ease-snap), border-color .25s var(--ease-snap), color .25s var(--ease-snap), transform .16s var(--ease-snap)',
                      }}
                    >
                      {vehicleLabel(v)}
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: -10, marginBottom: 14 }}>
                {m.settings_profile_hint({
                  fuel: fuelLabel(otherPreset.fuel),
                  tank: otherPreset.tank,
                  consumption: fmtDecimal(otherPreset.consumption, 1),
                })}
              </div>
              <div style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink, marginBottom: 10 }}>
                {m.settings_default_fuel()}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {ALL_FUELS.map((f) => {
                  const active = f === fuel;
                  return (
                    <button
                      key={f}
                      className="press"
                      onClick={() => app.setFuel(f)}
                      aria-pressed={active}
                      style={{
                        background: active ? C.accent : 'transparent',
                        color: active ? C.onAccent : C.body,
                        fontSize: TYPE.text,
                        fontWeight: 700,
                        padding: '8px 14px',
                        borderRadius: 16,
                        border: active ? `1px solid ${C.accent}` : `1px solid ${C.border12}`,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        transition:
                          'background .25s var(--ease-snap), border-color .25s var(--ease-snap), color .25s var(--ease-snap), transform .16s var(--ease-snap)',
                      }}
                    >
                      {fuelLabel(f)}
                    </button>
                  );
                })}
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginTop: 18, marginBottom: 6 }}>
                <span style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink, flex: 1 }}>
                  {m.settings_tank()}
                </span>
                <span style={{ font: mono(700, TYPE.name), color: C.accent }}>{m.unit_litres({ litres: tank })}</span>
              </div>
              <input
                type="range"
                min={tankRange.min}
                max={tankRange.max}
                step={tankRange.step}
                value={tank}
                onChange={(e) => app.setTank(+e.target.value)}
                aria-label={m.settings_tank()}
                aria-valuetext={m.unit_litres({ litres: tank })}
                style={{ width: '100%', cursor: 'pointer' }}
              />
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginTop: 18, marginBottom: 6 }}>
                <span style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink, flex: 1 }}>
                  {m.settings_consumption()}
                </span>
                <span style={{ font: mono(700, TYPE.name), color: C.accent }}>
                  {m.unit_litres_per_100_km({ litres: fmtDecimal(consumption, 1) })}
                </span>
              </div>
              <input
                type="range"
                min={3}
                max={12}
                step={0.5}
                value={consumption}
                onChange={(e) => app.setConsumption(+e.target.value)}
                aria-label={m.settings_consumption()}
                aria-valuetext={m.unit_litres_per_100_km({ litres: fmtDecimal(consumption, 1) })}
                style={{ width: '100%', cursor: 'pointer' }}
              />
            </div>
          </div>

          {/* Appearance */}
          <div style={{ marginTop: 18 }}>
            <h2 style={SECTION_LABEL}>{m.settings_appearance_section()}</h2>
            <div
              style={{
                background: C.surface,
                border: `1px solid ${C.border}`,
                borderRadius: 16,
                padding: 16,
              }}
            >
              <div style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink, marginBottom: 10 }}>
                {m.settings_theme_title()}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {/* « Browser theme » is the absence of a choice, not a
                    theme: picking it drops the override so the browser's light or
                    dark preference applies again — live, dusk included. */}
                {[null, ...THEMES].map((t) => {
                  const active = t == null ? !app.themeIsExplicit : app.themeIsExplicit && app.theme === t;
                  return (
                    <button
                      key={t ?? 'auto'}
                      className="press"
                      onClick={() => app.setTheme(t)}
                      aria-pressed={active}
                      style={{
                        background: active ? C.accent : 'transparent',
                        color: active ? C.onAccent : C.body,
                        fontSize: TYPE.text,
                        fontWeight: 700,
                        padding: '8px 14px',
                        borderRadius: 16,
                        border: active ? `1px solid ${C.accent}` : `1px solid ${C.border12}`,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        transition:
                          'background .25s var(--ease-snap), border-color .25s var(--ease-snap), color .25s var(--ease-snap), transform .16s var(--ease-snap)',
                      }}
                    >
                      {t == null ? m.settings_theme_auto() : themeLabel(t)}
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink, marginTop: 18, marginBottom: 10 }}>
                {m.settings_accent_title()}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {/* Each chip carries its OWN preset's swatch, so the row reads
                    as a palette; the active one is outlined in the accent it
                    set, rather than filled — a filled chip would swallow its
                    own swatch. */}
                {ACCENTS.map((a) => {
                  const active = app.accent === a;
                  return (
                    <button
                      key={a}
                      className="press"
                      aria-pressed={active}
                      onClick={() => app.setAccent(a)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        background: active ? C.accentSoft : 'transparent',
                        color: active ? C.ink : C.body,
                        fontSize: TYPE.text,
                        fontWeight: 700,
                        padding: '8px 14px 8px 10px',
                        borderRadius: 16,
                        border: active ? `1px solid ${C.accent}` : `1px solid ${C.border12}`,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        transition:
                          'background .25s var(--ease-snap), border-color .25s var(--ease-snap), color .25s var(--ease-snap), transform .16s var(--ease-snap)',
                      }}
                    >
                      <span
                        aria-hidden
                        style={{
                          width: 14,
                          height: 14,
                          borderRadius: '50%',
                          background: ACCENT_SWATCH[a],
                          flexShrink: 0,
                        }}
                      />
                      {accentLabel(a)}
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 10 }}>
                {m.settings_accent_hint()}
              </div>
            </div>
          </div>

          {/* Language */}
          <div style={{ marginTop: 18 }}>
            <h2 style={SECTION_LABEL}>{m.settings_language_section()}</h2>
            <div
              style={{
                background: C.surface,
                border: `1px solid ${C.border}`,
                borderRadius: 16,
                padding: 16,
              }}
            >
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {/* « Browser language » is the absence of a choice, not a
                    locale: picking it drops the override so detection applies
                    again — including after the user changes their browser. */}
                {[null, ...LOCALES].map((l) => {
                  const active = l == null ? !app.localeIsExplicit : app.localeIsExplicit && app.locale === l;
                  return (
                    <button
                      key={l ?? 'auto'}
                      className="press"
                      onClick={() => app.setLocale(l)}
                      aria-pressed={active}
                      style={{
                        background: active ? C.accent : 'transparent',
                        color: active ? C.onAccent : C.body,
                        fontSize: TYPE.text,
                        fontWeight: 700,
                        padding: '8px 14px',
                        borderRadius: 16,
                        border: active ? `1px solid ${C.accent}` : `1px solid ${C.border12}`,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        transition:
                          'background .25s var(--ease-snap), border-color .25s var(--ease-snap), color .25s var(--ease-snap), transform .16s var(--ease-snap)',
                      }}
                    >
                      {l == null ? m.settings_language_auto() : localeName(l)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Routes — desktop only: on mobile « Go there » opens the native GPS app */}
          {!HAS_NATIVE_MAPS && (
          <div style={{ marginTop: 18 }}>
            <h2 style={SECTION_LABEL}>{m.settings_routes_section()}</h2>
            <div
              style={{
                background: C.surface,
                border: `1px solid ${C.border}`,
                borderRadius: 16,
                padding: 16,
              }}
            >
              <div style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink, marginBottom: 10 }}>
                {m.settings_maps_site()}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {MAPS_SITE_IDS.map((site) => {
                  const active = site === mapsSite;
                  return (
                    <button
                      key={site}
                      className="press"
                      onClick={() => app.setMapsSite(site)}
                      aria-pressed={active}
                      style={{
                        background: active ? C.accent : 'transparent',
                        color: active ? C.onAccent : C.body,
                        fontSize: TYPE.text,
                        fontWeight: 700,
                        padding: '8px 14px',
                        borderRadius: 16,
                        border: active ? `1px solid ${C.accent}` : `1px solid ${C.border12}`,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        transition:
                          'background .25s var(--ease-snap), border-color .25s var(--ease-snap), color .25s var(--ease-snap), transform .16s var(--ease-snap)',
                      }}
                    >
                      {mapsSiteLabel(site)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          )}

          {/* What one rarely opens: a row each, with the value in use */}
          <div
            style={{
              marginTop: 18,
              background: C.surface,
              border: `1px solid ${C.border}`,
              borderRadius: 16,
              overflow: 'hidden',
            }}
          >
            <FoldSection
              title={m.settings_location_section()}
              value={geoLocating ? m.settings_geo_locating() : geoValue(geoStatus)}
              attention={geoOff}
              testId="fold-location"
            >
              <button
                onClick={() => app.requestGeolocation()}
                aria-busy={geoLocating}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '14px 16px',
                  borderBottom: `1px solid ${C.divider}`,
                  cursor: 'pointer',
                  width: '100%',
                  textAlign: 'left',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: TYPE.name, fontWeight: 600, color: C.ink }}>
                    {m.settings_device_position()}
                  </div>
                  {/* A fix under way outranks the status it is about to
                      replace: « denied » under a row the user just tapped
                      reads as a refusal that already happened. */}
                  <div
                    style={{
                      fontSize: TYPE.fact,
                      color: geoLocating
                        ? C.mut
                        : geoStatus === 'granted'
                          ? C.accent
                          : geoStatus === 'pending'
                            ? C.mut
                            : C.warn,
                      marginTop: 2,
                    }}
                  >
                    {geoLocating ? m.settings_geo_locating() : geoStatusLabel(geoStatus)}
                  </div>
                </div>
                {geoLocating ? (
                  // The same turning crosshair the map's recentre control shows,
                  // so one wait reads as one thing wherever it is asked for
                  <span style={{ display: 'flex', flexShrink: 0 }}>
                    <LocateIcon color={C.mut} dot={false} size={17} spinning />
                  </span>
                ) : (
                  // « Turn on » would contradict a request that failed with
                  // the permission standing, or one the browser blocks: the
                  // status line says what to do
                  geoStatus !== 'granted' &&
                  geoStatus !== 'failed' &&
                  geoStatus !== 'denied' && (
                    <span style={{ color: C.accent, fontWeight: 700, fontSize: TYPE.text, flexShrink: 0 }}>
                      {m.settings_geo_enable()}
                    </span>
                  )
                )}
              </button>
              <div style={{ fontSize: TYPE.fact, color: C.mut, padding: '10px 16px', lineHeight: 1.5 }}>
                {m.settings_location_hint()}
                <br />
                {m.settings_location_privacy()}
              </div>
            </FoldSection>

            <FoldSection
              title={m.settings_discounts_section()}
              value={discountsValue(app.brandDiscounts)}
              testId="fold-discounts"
            >
              <Discounts />
            </FoldSection>

            <FoldSection
              title={m.settings_source_section()}
              value={sourceDown ? m.settings_source_value_down() : sourceValue(sourceId)}
              attention={sourceDown}
              testId="fold-source"
            >
              {/* The demo dataset is never offered: its row exists only while it
                  IS the active source (an e2e seed, or a choice persisted before
                  it left the list), so it can still be switched back off. */}
              {SOURCES.filter((src) => src !== 'demo' || sourceId === 'demo').map((src) => {
                const selected = sourceId === src;
                return (
                  <button
                    key={src}
                    onClick={() => app.setSourceId(src)}
                    aria-pressed={selected}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '14px 16px',
                      borderBottom: `1px solid ${C.divider}`,
                      cursor: 'pointer',
                      width: '100%',
                      textAlign: 'left',
                    }}
                  >
                    <div
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: '50%',
                        border: `2px solid ${selected ? C.accent : C.controlRing}`,
                        transition: 'border-color .2s var(--ease-snap)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        boxSizing: 'border-box',
                      }}
                    >
                      {selected && (
                        <div
                          className="anim-pop"
                          style={{ width: 8, height: 8, borderRadius: '50%', background: C.accent }}
                        />
                      )}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: TYPE.name, fontWeight: 600, color: C.ink }}>
                        {sourceTitle(src)}
                      </div>
                      <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 2 }}>
                        {sourceSublabel(src)}
                      </div>
                    </div>
                  </button>
                );
              })}

              {app.stations.lastError != null && (
                <div
                  style={{
                    fontSize: TYPE.fact,
                    fontWeight: 600,
                    color: C.warn,
                    padding: '10px 16px',
                    borderBottom: `1px solid ${C.divider}`,
                    lineHeight: 1.4,
                  }}
                >
                  {app.stations.missing
                    ? m.banner_source_missing({ countries: countriesLabel(app.stations.missing) })
                    : m.settings_source_down()}
                </div>
              )}

              <div
                style={{
                  padding: '12px 16px',
                  fontSize: TYPE.fact,
                  lineHeight: 1.55,
                  color: C.mut,
                }}
              >
                {m.settings_price_disclaimer()}
              </div>
              {/* The credits of the prices, the addresses, the routes and the map:
                  licence attributions, one line per country */}
              <div
                style={{ padding: '0 16px 14px', fontSize: TYPE.caps, lineHeight: 1.7, color: C.mut }}
              >
              {/* Credits, one line per country so each flux is named where it applies */}
              <div>
                {m.settings_credits_prices_fra()}{' '}
                <a href="https://prix-carburants.gouv.fr" target="_blank" rel="noreferrer" style={CREDIT_LINK}>prix-carburants.gouv.fr</a>
                {' '}
                {m.settings_credits_addresses({ source: 'BAN' })}
              </div>
              <div>
                {m.settings_credits_prices_esp()}{' '}
                <a href="https://geoportalgasolineras.es" target="_blank" rel="noreferrer" style={CREDIT_LINK}>geoportalgasolineras.es</a>
                {' '}
                {m.settings_credits_addresses({ source: 'CartoCiudad' })}
              </div>
              <div>
                {m.settings_credits_prices_and()}{' '}
                <a href="https://sig.govern.ad/IPE/PreusCarburants" target="_blank" rel="noreferrer" style={CREDIT_LINK}>sig.govern.ad</a>
                {' '}
                {m.settings_credits_and_extra()}
              </div>
              <div>
                {m.settings_credits_prices_prt()}{' '}
                <a href="https://precoscombustiveis.dgeg.gov.pt" target="_blank" rel="noreferrer" style={CREDIT_LINK}>precoscombustiveis.dgeg.gov.pt</a>
                {' '}
                {m.settings_credits_addresses({ source: 'Photon · OpenStreetMap' })}
              </div>
              <div>
                {m.settings_credits_prices_lux()}{' '}
                <a href="https://lustat.statec.lu" target="_blank" rel="noreferrer" style={CREDIT_LINK}>lustat.statec.lu</a>
                {' '}
                {m.settings_credits_lux_extra({ source: 'OpenStreetMap · Photon' })}
              </div>
              <div>
                {m.settings_credits_routing()}{' '}
                <a href="https://project-osrm.org" target="_blank" rel="noreferrer" style={CREDIT_LINK}>OSRM</a> ·{' '}
                <a href="https://valhalla.openstreetmap.de" target="_blank" rel="noreferrer" style={CREDIT_LINK}>Valhalla (FOSSGIS)</a>
                {' '}{m.settings_credits_search()}{' '}
                <a href="https://photon.komoot.io" target="_blank" rel="noreferrer" style={CREDIT_LINK}>Photon</a>
              </div>
              <div>
                {m.settings_credits_maps()}{' '}
                <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" style={CREDIT_LINK}>OpenStreetMap</a> (
                <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer" style={CREDIT_LINK}>{m.settings_credits_fix_map()}</a>) ·{' '}
                <a href="https://openmaptiles.org" target="_blank" rel="noreferrer" style={CREDIT_LINK}>OpenMapTiles</a> ·{' '}
                <a href="https://openfreemap.org" target="_blank" rel="noreferrer" style={CREDIT_LINK}>OpenFreeMap</a> ·{' '}
                <a href="https://carto.com/attributions" target="_blank" rel="noreferrer" style={CREDIT_LINK}>CARTO</a>
              </div>
              </div>
            </FoldSection>

            {/* The debug overlay switch lives here: developer tooling reads the
                same cache. */}
            <FoldSection
              title={m.settings_cache_section()}
              value={offlineValue(cache.stats, forcedOffline, debugOn)}
              attention={forcedOffline || debugOn}
              testId="fold-offline"
            >
              <CachedData cache={cache} onCleared={() => showToast(m.toast_cache_cleared())} />
              {/* Neither switch is in the persisted blob, on purpose: force
                  offline lives in sessionStorage (closing the tab releases it),
                  the debug overlay in the URL's `debug=1` (lib/debugMode). */}
              <SwitchRow
                title={m.settings_force_offline_title()}
                sub={m.settings_force_offline_sub()}
                checked={forcedOffline}
                onToggle={() => setForcedOffline(!forcedOffline)}
                testId="force-offline-toggle"
              />
              <SwitchRow
                title={m.settings_debug_overlay_title()}
                sub={m.settings_debug_overlay_sub()}
                checked={debugOn}
                onToggle={() => setDebugEnabled(!debugOn)}
                testId="debug-toggle"
              />
            </FoldSection>

            <FoldSection title={m.settings_feedback_section()} testId="fold-contact">
              {contactRows.map((row, i) => (
                <a
                  key={row.title}
                  href={row.href}
                  title={row.titleAttr}
                  {...(row.external ? { target: '_blank', rel: 'noreferrer' } : {})}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '14px 16px',
                    borderBottom:
                      i < contactRows.length - 1 ? `1px solid ${C.divider}` : undefined,
                    cursor: 'pointer',
                    width: '100%',
                    textAlign: 'left',
                    textDecoration: 'none',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: TYPE.name, fontWeight: 600, color: C.ink }}>{row.title}</div>
                    <div
                      style={{
                        fontSize: TYPE.fact,
                        color: C.mut,
                        marginTop: 2,
                        fontFamily: row.mono
                          ? FONT.mono
                          : undefined,
                      }}
                    >
                      {row.sub}
                    </div>
                  </div>
                  <span style={CHEVRON}>{row.external ? '↗' : '›'}</span>
                </a>
              ))}
            </FoldSection>

            <button onClick={() => app.setWhatsNewOpen('all')} style={FOLD_ROW}>
              <RowTitle>{m.settings_whatsnew_title()}</RowTitle>
              <RowChevron to="right" />
            </button>
            {/* Only while the browser can actually offer it */}
            {canInstall && (
              <button
                onClick={() => void askToInstall()}
                style={{ ...FOLD_ROW, borderTop: `1px solid ${C.divider}` }}
              >
                <RowTitle>{m.settings_install_title()}</RowTitle>
                <RowChevron to="right" />
              </button>
            )}
          </div>

          {/* The signature */}
          <div
            style={{
              textAlign: 'center',
              fontSize: TYPE.caps,
              color: C.mut,
              marginTop: 20,
              lineHeight: 1.7,
            }}
          >
            <div style={{ color: C.mut }}>
              {m.settings_credits_made_with()}{' '}
              <a
                href="https://zadkiel.fr"
                target="_blank"
                rel="noreferrer"
                style={{ color: C.mut, textDecoration: 'underline' }}
              >
                Zadkiel AHARONIAN
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
