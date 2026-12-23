import { lazy, Suspense, useState } from 'react';
import { useApp, type Screen } from './state/store';
import { useIsDesktop } from './lib/layout';
import { useDebugMode } from './lib/debugMode';
import { useDesktopKeys } from './lib/desktopKeys';
import Onboarding from './screens/Onboarding';
import MapScreen from './screens/MapScreen';
import FavoritesScreen from './screens/FavoritesScreen';
import RouteScreen from './screens/RouteScreen';
import Settings from './screens/Settings';
import StationDetail from './screens/StationDetail';
import FiltersSheet from './screens/FiltersSheet';
import FuelSheet from './screens/FuelSheet';
import { ErrorBoundary } from './components/ErrorBoundary';
import NavBar, { stationPageOnRoute } from './components/NavBar';
import SideNav from './components/SideNav';
import ShareCard from './components/ShareCard';
import Toast from './components/Toast';
import FallbackBanner from './components/FallbackBanner';
import InstallPrompt from './components/InstallPrompt';
import UpdatePrompt from './components/UpdatePrompt';
import WhatsNewSheet from './components/WhatsNewSheet';

// Developer chrome behind its own chunk: a normal session (flag off) never
// downloads a byte of it. The flag lives in the URL — see lib/debugMode.
const DebugOverlay = lazy(() => import('./components/DebugOverlay'));

/** Screens the tab bar / side navigation belongs on */
const NAV_SCREENS: Screen[] = ['map', 'favs', 'route', 'routeSetup', 'settings'];

export default function App() {
  const app = useApp();
  const { screen } = app;
  const desktop = useIsDesktop();
  const debug = useDebugMode();
  useDesktopKeys();
  /** A lazy part did not load: the rest goes on, and the bar says so */
  const [partFailed, setPartFailed] = useState(false);

  // A fiche opened from the route belongs to the route: on desktop it stacks
  // inside the route panel, over the corridor map — never a jump to the map
  // tab the reader wasn't on.
  const detailFromRoute = stationPageOnRoute(app.prevScreen);
  // The same for the favorites, in theirs
  const detailFromFavs = app.prevScreen === 'favs';

  // A fiche takes the whole phone screen, tab bar included — there is nothing
  // else to look at on 400px. A window keeps the side navigation up: the fiche
  // is one page of the app, not a mode the user has to back out of blind.
  const showTabBar = !desktop && NAV_SCREENS.includes(screen);
  const showSideNav = desktop && (NAV_SCREENS.includes(screen) || screen === 'detail');

  return (
    <div className="app-viewport">
      {/* Column under the tab bar, row beside the side navigation — one source
          of truth for which arrangement is on screen (see lib/layout.ts) */}
      <div className="app-shell" style={{ flexDirection: desktop ? 'row' : 'column' }}>
        {showSideNav && <SideNav />}
        <div className="app-main">
          <UpdatePrompt partFailed={partFailed} />
          <FallbackBanner />
          <InstallPrompt />
          {screen === 'onboarding' && <Onboarding />}
          {/* On desktop the fiche and Settings float over the LIVE map, in the
              same slot as the zone panel: MapScreen stays mounted for them and
              decides what the slot shows */}
          {(screen === 'map' ||
            (desktop && screen === 'settings') ||
            (desktop && screen === 'detail' && !detailFromRoute && !detailFromFavs)) && <MapScreen />}
          {(screen === 'favs' || (desktop && screen === 'detail' && detailFromFavs)) && (
            <FavoritesScreen />
          )}
          {/* One shell for the whole route flow — same component for both
              screens (and for a fiche read in route context), so handing
              setup over to the results, opening a stop's fiche and coming
              back never remounts the map */}
          {(screen === 'routeSetup' ||
            screen === 'route' ||
            (desktop && screen === 'detail' && detailFromRoute)) && <RouteScreen />}
          {screen === 'settings' && !desktop && <Settings />}
          {showTabBar && <NavBar />}
          {/* Last so the phone's full-screen fiche covers the tab bar above */}
          {screen === 'detail' && !desktop && <StationDetail />}
        </div>
        {app.mapSheet === 'filters' && <FiltersSheet />}
        {app.mapSheet === 'fuel' && <FuelSheet />}
        {app.whatsNewOpen && <WhatsNewSheet />}
        <Toast />
        {desktop && <ShareCard />}
        {/* Portalled to <body> by the component — position in the tree only
            decides when it mounts */}
        {debug && (
          <ErrorBoundary fallback={null} onError={() => setPartFailed(true)}>
            <Suspense fallback={null}>
              <DebugOverlay />
            </Suspense>
          </ErrorBoundary>
        )}
      </div>
    </div>
  );
}
