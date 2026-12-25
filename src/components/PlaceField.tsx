// THE place search field — one implementation for the map's search and the
// route's departure and arrival fields, so the behaviour can never drift
// between them again. It owns the debounce and its request guard, the
// `onPartial` streaming, the spinner, the ✕, the `.search-box` focus ring,
// the autofill opt-outs, Escape and outside-click close, Enter taking the
// top-ranked row, the arrow keys between the field and its rows, the shared
// history rows (« Recent », ↺, ranked above the
// geocoder — src/state/searchHistory.ts) — and BOTH containers:
//
// - on a window, a dropdown attached under the field, floating over whatever
//   sits below (it pushes nothing);
// - on a phone, the whole screen: portalled out of the map overlay's stacking
//   context and painted down to the bottom of the window, behind the keyboard
//   too. The keyboard does not shrink the layout viewport, so the list leaves
//   under its last row the room the keys take.
//
// What stays with each caller is policy: what picking a place does, what the
// collapsed state looks like (the map's pill), the extra row action
// (« Directions › ») and the wording of the empty state.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BUTTON_RADIUS, C, CHIP_RADIUS, FIELD_RADIUS, TYPE, kicker } from '../theme';
import BackIcon from './BackIcon';
import CrossIcon from './CrossIcon';
import { m } from '../paraglide/messages.js';
import type { GeocodeCountry, GeocodeResult } from '../data/types';
import { countriesLabel, placeSublabel } from '../lib/labels';
import { byKeyboard, returnFocus, trapTab } from '../lib/focus';
import { useIsDesktop, useNarrow, useSideways, useVisualViewport } from '../lib/layout';
import { SEARCH_KEY } from '../lib/desktopKeys';
import { useApp, type SearchTarget } from '../state/store';
import { enterChoice, historyAwayFrom, searchRows } from '../state/searchHistory';
import LocateIcon from './LocateIcon';

/** Shorter than this and no geocoder is called — « to » matches a country */
const MIN_QUERY = 3;

/**
 * Where the phone's full-screen search mounts. Not `document.body`: the hover
 * and focus-ring rules of styles.css are scoped to `.app-shell`, and a panel
 * outside it would lose them. Anywhere in the shell is enough to escape the
 * map overlay's stacking context, which is the point of portalling at all.
 * The node is the same object on every render, so React keeps the subtree —
 * a new container would remount it, and the field would lose focus on every
 * keystroke.
 */
function overlayHost(): HTMLElement {
  return document.querySelector<HTMLElement>('.app-shell') ?? document.body;
}

export interface PlaceFieldRowAction {
  label: string;
  aria(place: string): string;
  pick(r: GeocodeResult): void;
}

export interface PlaceFieldProps {
  /** Which field this is — the phone's full-screen search opens when
      `app.searchOpen` names it, so the system Back closes the right one */
  target: SearchTarget;
  /** Committed value the field shows while not being edited */
  value: string;
  placeholder: string;
  /** Phone panel header naming the field being filled (« Departure »…) */
  title?: string;
  /** Leading glyph inside the box (the map's pin, the route's dot/square) */
  icon?: ReactNode;
  /** Text typed and not picked, which the CTA may geocode: every edit in a
      window, only what the search key confirms on a phone, where leaving the
      search is a cancel */
  onChangeText?(text: string): void;
  /** Text the input holds when editing begins (defaults to `value`) — the
      departure field edits as empty while it means « My position » */
  editValue?: string;
  /** Picking a row. The field remembers the place and closes itself first. */
  onPick(r: GeocodeResult): void;
  /** The pick itself navigates (the destination pick starts the compute and
      `go()` stacks the route screen on top): the field must NOT pop the
      search's history entry — the pending `history.back()` would land AFTER
      the navigation and clobber it. `go()` closes the search plainly, and
      Back returns into it — the « Directions › » row's idiom. */
  pickNavigates?: boolean;
  /** Map only — the whole field is nav-open state: ✕, Escape and a click
      outside close it (the route fields are always on screen instead) */
  onClose?(): void;
  /** ✕ on a non-empty committed value (route fields: back to empty / « My
      position ») — the map's open field gets the close ✕ via onClose */
  onClear?(): void;
  /** « My position » offered as a row above the results — where the user
      stands is a place like any other, and the route's two endpoint fields
      let it be picked into either end. Absent (the map's search, or an
      endpoint that may not take it — see `selectCanPickCurrentPosition`)
      means no row at all: an offer that cannot be honoured is worse than
      none. Picking it closes the field exactly like picking a place does. */
  onPickCurrentPosition?(): void;
  clearAria?: string;
  autoFocus?: boolean;
  /** The one field left to fill: drawn as such */
  wanted?: boolean;
  /** The app asks for this place now: the field opens, and says it has */
  asked?: boolean;
  onAsked?: () => void;
  /** The field "/" goes to on this screen */
  searchKey?: boolean;
  /** Extra action button per row (the map's « Directions › ») */
  rowAction?: PlaceFieldRowAction;
  /** What an empty query should say under the phone's field */
  emptyHint: string;
}

export default function PlaceField(props: PlaceFieldProps) {
  const app = useApp();
  // The keyboard of a phone held sideways leaves no room for a list under the
  // field: the search takes the screen, as on a phone held upright
  const sideways = useSideways();
  const desktop = useIsDesktop() && !sideways;
  const narrow = useNarrow();
  const viewport = useVisualViewport();
  const open = app.searchOpen === props.target;

  // ── The one debounce + request guard of the app ────────────────────────────
  const [suggestions, setSuggestions] = useState<GeocodeResult[]>([]);
  /** The text `suggestions` answers — they outlive it on screen until the
      next answer lands, and Enter must not take a row from an older query */
  const [answeredQuery, setAnsweredQuery] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  /** Which of the sources behind the answer on screen did not answer. The
      list of the ones that did is still shown — but a national geocoder down
      looks exactly like a search that matched nothing in that country, and
      the rows left over then read as the app's best guess. */
  const [unanswered, setUnanswered] = useState<'none' | 'some' | 'all'>('none');
  /** The countries whose source did not answer at all — named in the notice.
      Empty when a source only lost part of its own list. */
  const [downCountries, setDownCountries] = useState<readonly GeocodeCountry[]>([]);
  /** The towns of the countries without prices are missing too */
  const [abroadDown, setAbroadDown] = useState(false);
  /** The countries whose source is still being asked, while a merged search
      runs — the counterpart of `downCountries`, named in the same notice slot
      so a slow source reads as late rather than as a list that is complete. */
  const [waitingCountries, setWaitingCountries] = useState<readonly GeocodeCountry[]>([]);
  /** Enter came before the answer for the current text: pick when it lands */
  const [enterPending, setEnterPending] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reqId = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The arrow keys took the focus down to a row */
  const inRows = useRef(false);

  useEffect(() => () => clearTimeout(timer.current), []);

  const runSearch = (text: string) => {
    clearTimeout(timer.current);
    if (text.trim().length < MIN_QUERY) {
      setSuggestions([]);
      setAnsweredQuery(null);
      setSearching(false);
      setUnanswered('none');
      setWaitingCountries([]);
      return;
    }
    const id = ++reqId.current;
    // The spinner covers the debounce too: from the typist's point of view the
    // search is already under way, and geocoders can take seconds to answer.
    setSearching(true);
    setWaitingCountries([]);
    timer.current = setTimeout(() => {
      let incomplete = false;
      let down: readonly GeocodeCountry[] = [];
      let noAbroad = false;
      app
        // « Automatic » queries several geocoders: show each country's hits
        // as they land, and keep spinning until the last one has answered.
        .searchPlaces(text, {
          abroad: props.target !== 'area',
          onPartial: (res) => {
            if (id !== reqId.current) return;
            setSuggestions(res);
            setAnsweredQuery(text);
          },
          onIncomplete: (missing) => {
            incomplete = true;
            down = missing ?? [];
          },
          onAbroadFailed: () => {
            noAbroad = true;
          },
          onPending: (waiting) => {
            if (id !== reqId.current) return;
            setWaitingCountries(waiting);
          },
        })
        .then((res) => {
          if (id !== reqId.current) return;
          setSuggestions(res);
          setAnsweredQuery(text);
          setSearching(false);
          setWaitingCountries([]);
          setUnanswered(incomplete || noAbroad ? 'some' : 'none');
          setDownCountries(down);
          setAbroadDown(noAbroad);
        })
        .catch(() => {
          if (id !== reqId.current) return;
          setSuggestions([]);
          setAnsweredQuery(text);
          setSearching(false);
          setWaitingCountries([]);
          setUnanswered('all');
        });
    }, 300);
  };

  /** Drop the pending search: nothing in flight may land after this. */
  const cancelSearch = () => {
    clearTimeout(timer.current);
    reqId.current++;
    inRows.current = false;
    setSuggestions([]);
    setAnsweredQuery(null);
    setSearching(false);
    setWaitingCountries([]);
    setUnanswered('none');
    setEnterPending(false);
  };

  // Desktop editing state — the dropdown only exists under a focused field.
  // The map's field is only mounted while open, so it is born editing.
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  // The phone panel's own input text (opens fresh on each open)
  const [panelText, setPanelText] = useState('');

  const beginEditing = () => {
    if (editing) return;
    setEditing(true);
    setText(props.editValue ?? props.value);
  };
  const endEditing = () => {
    setEditing(false);
    cancelSearch();
  };
  /** The focus comes back to the field without opening it */
  const settling = useRef(false);
  /** A place is picked in a field that stays on screen */
  const settle = () => {
    setEditing(false);
    if (!byKeyboard()) {
      inputRef.current?.blur();
      return;
    }
    const input = inputRef.current;
    settling.current = true;
    input?.focus();
    settling.current = false;
    // The next letter starts another place, once the name picked is written
    requestAnimationFrame(() => {
      if (document.activeElement === input) input?.select();
    });
  };

  // Opening the phone panel focuses its field; closing clears it and drops
  // the answers still in flight — whichever of the ←, Back, a picked place
  // or a screen change did the closing.
  useEffect(() => {
    if (desktop) return;
    if (open) {
      setPanelText(props.editValue ?? '');
      inputRef.current?.focus();
      return;
    }
    setPanelText('');
    cancelSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, desktop]);

  // Opened by the app rather than by a tap
  const { asked, onAsked } = props;
  useEffect(() => {
    if (!asked) return;
    onAsked?.();
    if (desktop) inputRef.current?.focus();
    else app.setSearchOpen(props.target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  // The phone panel covers the screen: closing it gives focus back to what
  // opened it. The map draws that button anew, so it is looked up.
  const panelRef = useRef<HTMLDivElement>(null);
  const covering = !desktop && open;
  useLayoutEffect(() => {
    if (!covering) return;
    const opener = document.activeElement;
    const { searchKey } = props;
    return () => {
      // Once the screen under it is drawn
      requestAnimationFrame(() =>
        returnFocus(
          opener,
          searchKey ? document.querySelector('.search-box-hit[aria-keyshortcuts]') : null,
        ),
      );
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [covering]);

  // The map's field goes away as it closes: the keyboard goes on from the
  // button that takes its place
  const leaves = desktop && props.onClose != null;
  useEffect(() => {
    if (!leaves) return;
    return () => {
      if (!byKeyboard()) return;
      // Once that button is drawn
      requestAnimationFrame(() =>
        returnFocus(document.querySelector('.search-box-hit[aria-keyshortcuts]')),
      );
    };
  }, [leaves]);

  // Escape closes — the whole field when it is nav-open state (the map), the
  // suggestions when the field always stays on screen (the route).
  const active = desktop ? editing || props.onClose != null : open;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (props.onClose) props.onClose();
      else {
        endEditing();
        inputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const queryText = desktop ? (editing ? text : props.value) : panelText;
  // The trip's other end. A departure « wherever I am » has a point only as of
  // the last trip, which the user may have left since
  const departure = app.fromIsCurrentPosition ? null : app.fromPoint;
  const otherEnd = props.target === 'routeFrom' ? app.toPoint : departure;
  // No price to show around a town of another country: only a trip offers it
  const history =
    props.target === 'area'
      ? app.searchHistory.filter((p) => !p.abroad)
      : historyAwayFrom(app.searchHistory, otherEnd);
  const rows = searchRows(history, suggestions, queryText);

  /** Is there anything under the field? The « My position » row counts: it is
      the whole content of an untouched route field, and the gates below (the
      desktop dropdown, the phone's empty state, the blur that dismisses)
      would otherwise unmount it — including out from under its own click. */
  const showsPosition = props.onPickCurrentPosition != null;
  /** A merged search under way names the sources it still waits for — before
      any row has landed too, so the first seconds of a slow search say what
      they are waiting on instead of showing nothing. */
  const showsWaiting = searching && waitingCountries.length > 0;
  const hasList = rows.length > 0 || showsPosition || showsWaiting;
  /** What a search that found nothing says: no such place, or nobody answered */
  const answer =
    searching || answeredQuery == null || rows.length > 0
      ? null
      : unanswered === 'none'
        ? m.search_no_results()
        : m.search_unavailable();

  /** Sources are missing from the list on screen — said once the search has
      concluded: while it still runs, a source is merely late */
  const showsIncomplete = unanswered === 'some' && !searching && suggestions.length > 0;

  /** The rows are the remembered places alone: nobody answered the search */
  const recentsOnly =
    !searching && answeredQuery != null && unanswered !== 'none' && rows.length > 0 && suggestions.length === 0;

  /** What every pick does to the field itself, place or position alike */
  const closeAfterPick = () => {
    cancelSearch();
    if (props.pickNavigates) {
      // The caller's onPick navigates via go(), which closes the search
      // without popping its entry — popping here would race that push
      if (desktop) settle();
    } else if (props.onClose) {
      // The whole field is nav-open state (the map): picking closes it
      props.onClose();
    } else if (desktop) {
      settle();
    } else if (open) {
      app.setSearchOpen(null);
    }
  };

  // Both the pick and the row action feed the one place history: what matters
  // is that the place was looked up, not what was done with it.
  const pick = (r: GeocodeResult) => {
    app.rememberSearchedPlace(r);
    closeAfterPick();
    props.onPick(r);
  };
  // The user's own position is not a place: nothing to remember, and no
  // geocoder answer behind it — only the caller's own action.
  const pickCurrentPosition = () => {
    closeAfterPick();
    props.onPickCurrentPosition?.();
  };
  const rowActionPick = (r: GeocodeResult) => {
    app.rememberSearchedPlace(r);
    props.rowAction?.pick(r);
  };

  /** The search key with no row to take: a phone keeps the text itself, unless
      the search has just said that no such place exists */
  const confirmText = () => {
    if (desktop || !props.onChangeText || !panelText.trim()) return;
    if (answeredQuery != null && unanswered !== 'all') return;
    app.setSearchOpen(null);
    props.onChangeText(panelText);
  };

  // An Enter pressed ahead of the geocoder: the pick lands with the first row
  // that answers the text on screen, and is dropped when the search concludes
  // without one. Typing again, closing or clearing withdraws it.
  useEffect(() => {
    if (!enterPending) return;
    const choice = enterChoice(history, suggestions, answeredQuery, queryText, searching);
    if (choice.kind === 'wait') return;
    setEnterPending(false);
    if (choice.kind === 'pick') pick(choice.place);
    else confirmText();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enterPending, suggestions, answeredQuery, queryText, searching]);

  // Up and Down carry the focus itself: a row can hold a second button, which
  // a listbox would hide from a screen reader.
  const onArrow = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return;
    const places = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-place]')];
    const from = document.activeElement?.closest('[data-place-line]')?.querySelector('[data-place]');
    const at = places.findIndex((place) => place === from);
    if (at < 0 && document.activeElement !== inputRef.current) return;
    if (places.length === 0) return;
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? Math.min(at + 1, places.length - 1) : at - 1;
    inRows.current = next >= 0;
    if (next >= 0) places[next].focus();
    else inputRef.current?.focus();
  };

  // An answer landing late can redraw the row that holds the focus
  useLayoutEffect(() => {
    if (inRows.current && document.activeElement === document.body) {
      inRows.current = false;
      inputRef.current?.focus();
    }
  }, [suggestions]);

  const onInput = (nextText: string, phone: boolean) => {
    setEnterPending(false);
    if (phone) setPanelText(nextText);
    else {
      setEditing(true);
      setText(nextText);
      props.onChangeText?.(nextText);
    }
    runSearch(nextText);
  };

  const inputStyle: React.CSSProperties = {
    flex: 1,
    minWidth: 0,
    background: 'transparent',
    border: 'none',
    color: C.ink,
    fontSize: TYPE.lead,
    fontFamily: 'Archivo, sans-serif',
    padding: 0,
  };

  const incompleteLabel = () => {
    const countries = countriesLabel(downCountries);
    if (abroadDown)
      return countries
        ? m.search_incomplete_named_abroad({ countries })
        : m.search_incomplete_abroad();
    return countries ? m.search_incomplete_named({ countries }) : m.search_incomplete();
  };

  /** The one notice of the list: what is still out, or what did not
      answer. Under the rows, so that none moves under a finger when it comes
      or goes, and stuck to the end of the part on screen, so that it is read
      without scrolling. It covers what the keyboard hides, where rows would
      show under it.
      Mounted before its text, or a screen reader says nothing. */
  const sourcesNotice = (phone: boolean) => {
    const shown = showsWaiting || showsIncomplete;
    return (
      <div
        role="status"
        style={
          shown
            ? {
                position: 'sticky',
                bottom: 0,
                background: phone ? C.bg : C.surface,
                borderTop: `1px solid ${C.border}`,
                paddingBottom: phone
                  ? `max(${viewport.below}px, env(safe-area-inset-bottom, 0px))`
                  : 0,
              }
            : undefined
        }
      >
        {shown && (
          <div
            data-testid={showsWaiting ? 'search-waiting' : 'search-incomplete'}
            style={{
              padding: phone ? '10px 18px' : '8px 16px',
              color: C.mut,
              fontSize: TYPE.fact,
              lineHeight: 1.4,
            }}
          >
            {showsWaiting
              ? m.search_waiting_named({ countries: countriesLabel(waitingCountries) })
              : incompleteLabel()}
          </div>
        )}
      </div>
    );
  };

  const answerStyle = (phone: boolean): React.CSSProperties => ({
    padding: phone ? '14px 18px' : '12px 16px',
    color: C.mut,
    fontSize: TYPE.text,
    lineHeight: 1.4,
  });

  const spinner = (label: string) => (
    <span
      className="spin"
      role="status"
      aria-label={label}
      style={{ flexShrink: 0, color: C.accent, fontSize: TYPE.name, lineHeight: 1 }}
    >
      ↻
    </span>
  );

  const field = (phone: boolean) => (
    <>
      {props.icon}
      <input
        ref={inputRef}
        type="text"
        {...(props.searchKey ? SEARCH_KEY : null)}
        value={phone ? panelText : editing ? text : props.value}
        placeholder={props.placeholder}
        aria-label={props.title}
        // A place is not a login: opt out of autofill overlays, which
        // cover the map and swallow Escape. 1Password ignores the
        // standard attribute and needs its own.
        autoComplete="off"
        data-1p-ignore=""
        // A phone keyboard offers « search » rather than a line break,
        // and a town name is not a sentence to correct.
        enterKeyHint="search"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={!phone && props.autoFocus}
        onFocus={phone ? undefined : () => settling.current || beginEditing()}
        // Still focused after a pick, a click opens it again
        onClick={phone ? undefined : beginEditing}
        onBlur={(e) => {
          if (phone || props.onClose) return;
          // Focus moving WITHIN the box (its own ✕) is not leaving the field
          const box = e.currentTarget.closest('.search-box');
          if (box && e.relatedTarget instanceof Node && box.contains(e.relatedTarget)) return;
          // No dropdown up → nothing left to dismiss: let the field settle.
          // With rows on screen the blur is a row click or the overlay —
          // both handle the close themselves, and unmounting the dropdown
          // here would kill the click before it lands.
          if (!hasList) endEditing();
        }}
        onChange={(e) => onInput(e.target.value, phone)}
        // The keyboard's search key takes the first row — the one the ranking
        // already put on top — instead of doing nothing at all. Never a row
        // left over from an older query: that pick waits for its own answer.
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          const choice = enterChoice(
            history,
            suggestions,
            answeredQuery,
            queryText,
            searching,
          );
          if (choice.kind === 'none') {
            confirmText();
            return;
          }
          e.preventDefault();
          if (choice.kind === 'pick') pick(choice.place);
          else setEnterPending(true);
        }}
        style={inputStyle}
      />
      {searching
        ? spinner(m.search_in_progress())
        : // A picked destination leaves the full-screen search up until the trip
          // starts, over the CTA that says it is being prepared
          phone &&
          props.pickNavigates &&
          app.geocoding &&
          spinner(app.awaitingFix ? m.map_locating() : m.route_geocoding_in_progress())}
    </>
  );

  // The rows, and the title over the remembered ones. Shared: only the
  // paddings and the row separators belong to an arrangement — a phone list
  // runs full-bleed and needs lines to stay scannable, a dropdown is a small
  // box where the same lines would only add noise.
  const listContent = (phone: boolean) => (
    <>
      {/* Above everything, and never filtered by the query: it answers no
          search — it is the one place the app already knows. */}
      {showsPosition && (
        <div
          data-place-line=""
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: phone ? '2px 12px 2px 18px' : '4px 8px 4px 16px',
            // Where the app's own answer ends and the searched places begin
            ...(rows.length > 0 ? { borderBottom: `1px solid ${C.border}` } : null),
          }}
        >
          <span
            aria-hidden
            style={{
              flexShrink: 0,
              display: 'flex',
              color: C.accent,
            }}
          >
            <LocateIcon color={C.accent} dot size={18} />
          </span>
          <button
            data-place=""
            onClick={pickCurrentPosition}
            style={{
              flex: 1,
              minWidth: 0,
              textAlign: 'left',
              padding: phone ? '12px 0' : '8px 0',
              cursor: 'pointer',
            }}
          >
            <div style={{ fontSize: TYPE.name, fontWeight: 600, color: C.ink }}>
              {m.route_from_current_position()}
            </div>
            <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 1 }}>
              {m.search_my_position_hint()}
            </div>
          </button>
        </div>
      )}
      {showsPosition && (
        <div role="status">
          {answer && (
            <div style={{ ...answerStyle(phone), borderTop: `1px solid ${C.border}` }}>{answer}</div>
          )}
        </div>
      )}
      {rows[0]?.fromHistory && (
        <div style={{ ...kicker(), padding: '10px 16px 2px' }}>
          {m.search_recents_title()}
        </div>
      )}
      {rows.map(({ place: r, fromHistory }, i) => (
        <div
          key={`${r.label}-${i}`}
          data-place-line=""
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: phone ? '2px 12px 2px 18px' : '4px 8px 4px 16px',
            // Between the remembered places and the geocoder's own answers:
            // the blocks must not read as one list.
            ...(i > 0 && fromHistory !== rows[i - 1].fromHistory
              ? { borderTop: `1px solid ${C.border}`, marginTop: 4, paddingTop: 8 }
              : phone && i > 0
                ? { borderTop: `1px solid ${C.border}` }
                : null),
          }}
        >
          {/* Marks a remembered place. It sits in the row's own left
              gutter rather than in a column of its own: a marked row and
              a geocoder hit keep the same width, and their labels stay
              on the same line whether or not anything is remembered. */}
          {fromHistory && (
            <span
              role="img"
              aria-label={m.search_recent_place_aria()}
              style={{
                position: 'absolute',
                left: phone ? 6 : 5,
                top: '50%',
                transform: 'translateY(-50%)',
                color: C.mut,
                fontSize: TYPE.caps,
                lineHeight: 1,
              }}
            >
              ↺
            </span>
          )}
          <button
            data-testid="place-row"
            data-place=""
            onClick={() => pick(r)}
            style={{
              flex: 1,
              minWidth: 0,
              textAlign: 'left',
              padding: phone ? '12px 0' : '8px 0',
              cursor: 'pointer',
            }}
          >
            {/* Both lines stay on ONE line each: a wrapped address turns a
                list of places into a wall of text, and rows of different
                heights are what makes it unscannable. */}
            <div
              style={{
                fontSize: TYPE.name,
                fontWeight: 600,
                color: C.ink,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {r.label}
            </div>
            <div
              style={{
                fontSize: TYPE.fact,
                color: C.mut,
                marginTop: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {placeSublabel(r)}
            </div>
          </button>
          {props.rowAction && (
            <button
              onClick={() => rowActionPick(r)}
              className="reach"
              aria-label={props.rowAction.aria(r.label)}
              style={{
                flexShrink: 0,
                fontSize: TYPE.fact,
                fontWeight: 700,
                color: C.accent,
                border: `1px solid ${C.accentBorder}`,
                borderRadius: CHIP_RADIUS,
                padding: phone ? '8px 12px' : '6px 10px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {props.rowAction.label}
            </button>
          )}
        </div>
      ))}
      {recentsOnly && (
        <div role="status" style={{ ...answerStyle(phone), borderTop: `1px solid ${C.border}` }}>
          {m.search_unavailable()}
        </div>
      )}
      {sourcesNotice(phone)}
    </>
  );

  // ── Phone: a trigger box on the stage, the whole screen once open ──────────
  if (!desktop) {
    // The map's collapsed pill is the caller's own — no trigger to render
    // On a narrow screen the name takes the place of the cross: a tap opens
    // the search on an empty field, ready for another place
    const cross = props.value !== '' && props.onClear && !narrow;
    const trigger = props.onClose ? null : (
      <div
        className="search-box"
        style={{
          display: 'flex',
          alignItems: 'center',
          background: C.surface,
          border: `1px solid ${C.border12}`,
          borderRadius: FIELD_RADIUS,
          boxShadow: `0 8px 24px ${C.shadow40}`,
          pointerEvents: 'auto',
        }}
      >
        {/* Tight for a pill: the route stands its two triggers side by side on
            half a phone line each, and every point of padding here comes off
            the place name. The vertical padding is untouched — the box still
            has to be a comfortable tap target. */}
        <button
          className="search-box-hit"
          onClick={() => app.setSearchOpen(props.target)}
          aria-label={
            props.value
              ? m.search_field_with_place({ field: props.title ?? props.placeholder, place: props.value })
              : (props.title ?? props.placeholder)
          }
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flex: 1,
            minWidth: 0,
            padding: `13px ${narrow ? 12 : 4}px 13px ${narrow ? 12 : 14}px`,
          }}
        >
          {props.icon}
          <span
            style={{
              color: props.value ? C.ink : C.mut,
              fontSize: TYPE.name,
              fontWeight: props.value ? 600 : 400,
              flex: 1,
              textAlign: 'left',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {props.value || props.placeholder}
          </span>
        </button>
        {cross ? (
          <button
            onClick={props.onClear}
            aria-label={props.clearAria ?? m.search_clear_aria()}
            className="reach"
            style={{
              flexShrink: 0,
              alignSelf: 'stretch',
              display: 'flex',
              alignItems: 'center',
              padding: '0 12px 0 4px',
            }}
          >
            <CrossIcon color={C.mut} />
          </button>
        ) : null}
      </div>
    );

    // The search IS the screen. The map behind a keyboard is unusable, so
    // nothing is left of it — the field rides the top and the results own
    // everything down to the keys. Painted behind them too, or the map shows
    // in what the browser leaves out of the visible height it announces (see
    // useVisualViewport). Portalled out of the map overlay's stacking context
    // (see overlayHost).
    //
    // Room past the last row: what the keyboard hides, and 56 px for its
    // accessory bar (passwords, cards), which Chrome on Android lays OVER the
    // page without shrinking the visual viewport.
    const room = (px: number) => `calc(env(safe-area-inset-bottom, 0px) + ${px}px)`;
    const panel = open
      ? createPortal(
          <div
            // It covers everything: a dialog, named after the field it fills
            ref={panelRef}
            onKeyDown={(e) => {
              trapTab(e, panelRef.current);
              onArrow(e);
            }}
            role="dialog"
            aria-modal="true"
            aria-label={props.title ?? m.search_open_aria()}
            className="sheet-swap"
            data-testid="search-panel"
            style={{
              position: 'fixed',
              left: 0,
              right: 0,
              top: viewport.offsetTop,
              bottom: 0,
              padding: '0 env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px)',
              zIndex: 1200,
              background: C.bg,
              display: 'flex',
              flexDirection: 'column',
              pointerEvents: 'auto',
            }}
          >
            {props.title && (
              // Names the field being filled — with three search fields in
              // the app, a bare input no longer says which one this is.
              <div
                style={{
                  ...kicker(),
                  padding: 'calc(12px + env(safe-area-inset-top, 0px)) 20px 0',
                }}
              >
                {props.title}
              </div>
            )}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: props.title
                  ? '8px 12px 10px'
                  : 'calc(10px + env(safe-area-inset-top, 0px)) 12px 10px',
                borderBottom: `1px solid ${C.border}`,
              }}
            >
              <button
                onClick={() => app.setSearchOpen(null)}
                className="reach"
                aria-label={m.search_close_aria()}
                style={{
                  flexShrink: 0,
                  width: 40,
                  height: 40,
                  borderRadius: BUTTON_RADIUS,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <BackIcon color={C.ink} />
              </button>
              <div
                className="search-box"
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  background: C.surface2,
                  border: `1px solid ${C.border12}`,
                  borderRadius: FIELD_RADIUS,
                  padding: '11px 14px',
                }}
              >
                {field(true)}
                {panelText !== '' && (
                  <button
                    onClick={() => {
                      onInput('', true);
                      inputRef.current?.focus();
                    }}
                    aria-label={m.search_clear_aria()}
                    className="reach"
                    style={{ display: 'flex', flexShrink: 0, padding: 3 }}
                  >
                    <CrossIcon color={C.mut} />
                  </button>
                )}
              </div>
            </div>

            {hasList ? (
              <div
                data-testid="search-suggestions"
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: 'auto',
                  overscrollBehavior: 'contain',
                  WebkitOverflowScrolling: 'touch',
                  // The arrow keys stop above the keyboard as well
                  scrollPaddingBottom: room(viewport.below + 56),
                }}
              >
                {listContent(true)}
                {/* An element, not a padding: a padding would hold the stuck
                    notice off the edge. The notice brings the keyboard's part
                    of the room itself. */}
                <div
                  style={{
                    height: room(showsWaiting || showsIncomplete ? 56 : viewport.below + 56),
                  }}
                />
              </div>
            ) : (
              // Never a blank screen: what to type, or that nothing was found.
              // The spinner in the field already speaks for a search under way.
              <div
                style={{
                  flex: 1,
                  padding: '28px 28px 0',
                  textAlign: 'center',
                  color: C.mut,
                  fontSize: TYPE.text,
                  lineHeight: 1.5,
                }}
              >
                {panelText.trim().length < MIN_QUERY && props.emptyHint}
                <div role="status">{answer}</div>
              </div>
            )}
          </div>,
          overlayHost(),
        )
      : null;

    return (
      <>
        {trigger}
        {panel}
      </>
    );
  }

  // ── Window: the box, and a dropdown attached under it ──────────────────────
  const dropped = props.onClose != null || editing;
  const showRows = hasList && dropped;
  /** With no row to go under, the answer is the whole dropdown */
  const showAnswer = answer != null && !hasList && dropped;
  const showBox = showRows || showAnswer;
  const dropdownStyle: React.CSSProperties = {
    position: 'absolute',
    top: '100%',
    left: -1,
    right: -1,
    zIndex: 1,
    background: C.surface,
    border: `1px solid ${C.border12}`,
    borderTop: `1px solid ${C.border}`,
    borderRadius: `0 0 ${FIELD_RADIUS}px ${FIELD_RADIUS}px`,
    boxShadow: `0 14px 40px ${C.shadow55}`,
    maxHeight: 'min(46vh, 320px)',
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    WebkitOverflowScrolling: 'touch',
  };
  const clearable = editing ? text !== '' : props.value !== '' && props.onClear != null;

  return (
    <>
      {/* A click anywhere else closes, like the filters popover. Fixed so it
          covers the stage from inside the overlay slot; the box after it is
          positioned, so it paints above. Only while there is something to
          dismiss — a focused route field without a dropdown must not eat the
          first click on the CTA. */}
      {(props.onClose != null || showRows) && (
        <button
          onClick={() => {
            if (props.onClose) props.onClose();
            else {
              endEditing();
              inputRef.current?.blur();
            }
          }}
          // For a pointer: the keyboard has Escape, and Tab out of the list
          tabIndex={-1}
          aria-label={m.search_close_overlay_aria()}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'transparent',
            cursor: 'default',
            pointerEvents: 'auto',
          }}
        />
      )}
      <div
        className="search-box"
        onKeyDown={onArrow}
        onBlur={(e) => {
          const to = e.relatedTarget;
          if (!(to instanceof HTMLElement) || to.tabIndex < 0 || e.currentTarget.contains(to)) return;
          if (props.onClose) props.onClose();
          else endEditing();
        }}
        style={{
          position: 'relative',
          // An open dropdown must paint over its sibling (the route stands two
          // of these boxes side by side): the neighbour's own shadow spreads
          // wide enough to reach the list hanging below this one.
          zIndex: showBox ? 2 : undefined,
          background: C.surface,
          border: `1px solid ${props.wanted ? C.accent : C.border12}`,
          // The attached list squares the bar's bottom so the two read as one
          borderRadius: showBox ? `${FIELD_RADIUS}px ${FIELD_RADIUS}px 0 0` : FIELD_RADIUS,
          boxShadow: props.onClose ? undefined : `0 14px 40px ${C.shadow55}`,
          pointerEvents: 'auto',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, height: props.onClose ? 42 : undefined, padding: props.onClose ? '0 16px' : '13px 16px' }}>
          {field(false)}
          {props.onClose ? (
            <button
              onClick={props.onClose}
              aria-label={m.search_close_aria()}
              className="reach"
              style={{ display: 'flex', padding: 3 }}
            >
              <CrossIcon color={C.mut} />
            </button>
          ) : clearable ? (
            <button
              onClick={() => {
                // Focus FIRST: its own beginEditing state updates must land
                // before the explicit ones below, or a blur/focus race puts
                // the committed text back under the cursor being cleared.
                inputRef.current?.focus();
                setEditing(true);
                setText('');
                props.onChangeText?.('');
                props.onClear?.();
                cancelSearch();
              }}
              aria-label={props.clearAria ?? m.search_clear_aria()}
              className="reach"
              style={{ display: 'flex', padding: 3 }}
            >
              <CrossIcon color={C.mut} />
            </button>
          ) : null}
        </div>

        {showRows && (
          // A dropdown OVER whatever sits under the box — never part of the
          // flow: opening it must not push anything, the form and the CTA
          // included. It sits flush under the box so the two read as ONE box
          // with a divider. Scrollable and capped to part of the viewport;
          // `overscroll-behavior: contain` keeps a flick at the end of the
          // list from reaching the map underneath.
          <div
            data-testid="search-suggestions"
            className="anim-fade"
            style={dropdownStyle}
          >
            {listContent(false)}
          </div>
        )}
        {/* Mounted before its text, or a screen reader says nothing */}
        <div role="status">
          {showAnswer && (
            <div className="anim-fade" style={{ ...dropdownStyle, ...answerStyle(false) }}>
              {answer}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
