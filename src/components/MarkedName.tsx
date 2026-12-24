import { useApp } from '../state/store';
import { m } from '../paraglide/messages.js';
import Star from './Star';

/**
 * A station's name in a list, after a small star when it is a favorite. The
 * star takes the ink of the name: green means a good price and nothing else.
 */
export default function MarkedName({ id, name }: { id: string; name: string }) {
  if (!useApp().isFavorite(id)) return <>{name}</>;
  return (
    <>
      <span
        data-testid="favorite-mark"
        style={{ display: 'inline-flex', marginRight: 5, verticalAlign: '-1px' }}
      >
        <Star filled color="currentColor" size={13} />
      </span>
      {name}
      <span className="sr-only"> {m.station_favorite_mark()}</span>
    </>
  );
}
