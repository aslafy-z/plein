import type { Station } from '../data/types';
import type { FavoriteStation } from '../state/persist';
import { brandGroup, INDEPENDENT_BRAND_ID } from './brandIcons';

/** A station whose source gives no brand, named as the favorite saved from it */
export function namedAsFavorite(
  station: Station,
  favorite: Pick<FavoriteStation, 'name' | 'init'> | undefined,
): Station {
  if (station.brand || !favorite) return station;
  // Saved as « Brand · City »
  const brand = favorite.name.split(' · ')[0];
  return {
    ...station,
    name: favorite.name,
    init: favorite.init,
    brand: brandGroup(brand) === INDEPENDENT_BRAND_ID ? undefined : brand,
  };
}
