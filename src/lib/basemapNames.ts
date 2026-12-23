// The language of the names drawn on the vector map.
//
// OpenFreeMap's styles write every name in English when there is one
// (`name_en`), whatever the page's language. The tiles carry the other
// languages next to it, `name:fr` and so on, OpenStreetMap's own keys.

type Expression = unknown;

/** The branch of the styles' `text-field` that prefers English */
const ENGLISH_FIRST = JSON.stringify(['coalesce', ['get', 'name_en'], ['get', 'name']]);
const LOCAL = JSON.stringify(['get', 'name']);

/** Roads keep their local name, the one on the signs */
const ROADS = 'transportation_name';

/**
 * A copy of `style` whose places read in `language`, or under their local
 * name when nobody has translated it. A label that names nothing, such as a
 * road number, is left as it is.
 */
export function nameIn<
  L extends { id: string; layout?: object; 'source-layer'?: string },
  S extends { layers: L[] },
>(style: S, language: string): S {
  const key = `name:${language}`;
  return {
    ...style,
    layers: style.layers.map((layer) => {
      const field = JSON.stringify((layer.layout as Record<string, Expression> | undefined)?.['text-field']);
      if (!field?.includes(ENGLISH_FIRST)) return layer;
      const local: Expression = JSON.parse(field.replace(ENGLISH_FIRST, LOCAL));
      const text = layer['source-layer'] === ROADS ? local : ['case', ['has', key], ['get', key], local];
      return { ...layer, layout: { ...layer.layout, 'text-field': text } };
    }),
  };
}
