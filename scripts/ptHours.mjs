// The opening hours of a Portuguese station, from the words of its page
// (`GetDadosPosto` of the DGEG) to the short form of public/hours-pt.json.

/** Monday to Friday, Saturday, Sunday, public holidays */
const DAYS = ['DiasUteis', 'Sabado', 'Domingo', 'Feriado'];

/** Each is a bit of the station's figure, in this order */
const SERVICES = ['Lavagem', 'Loja de Conveniência', 'Calibragem de pneus'];

const TIME = String.raw`([01]\d|2[0-3]):([0-5]\d)`;
const RANGE = new RegExp(`^${TIME}\\s*-\\s*${TIME}$`);

/**
 * « 24 » all day, « x » closed, « 07:00-22:00 », or nothing when it is unknown:
 * an empty field, « Desconhecido », and a day that closes when it opens, which
 * may be a whole one or none. Null for words this does not know.
 */
export function readDay(text) {
  const said = (text ?? '').trim();
  if (said === '' || said === '-' || /^desconhecido$/i.test(said)) return '';
  if (/^aberto 24 horas$/i.test(said)) return '24';
  if (/^(fechado|encerrado)$/i.test(said)) return 'x';
  const m = RANGE.exec(said);
  if (!m) return null;
  const [open, close] = [`${m[1]}:${m[2]}`, `${m[3]}:${m[4]}`];
  return open === close ? '' : `${open}-${close}`;
}

/** The week and the services of one page, with the words it could not read */
export function readStation(page) {
  const unread = [];
  const days = DAYS.map((key) => {
    const day = readDay(page?.HorarioPosto?.[key]);
    if (day == null) unread.push(page.HorarioPosto[key]);
    return day ?? '';
  });
  const offered = (page?.Servicos ?? []).map((s) => s?.Descritivo?.trim());
  const services = SERVICES.reduce((bits, name, i) => bits | (offered.includes(name) ? 1 << i : 0), 0);
  // Closed every day, with prices declared: the hours are wrong, not the prices
  const known = days.some((day) => day !== '' && day !== 'x');
  return { week: known ? days : null, services, unread };
}

/**
 * The file: each week written once, the most common first, and per station
 * the index of its week (-1 when unknown) and its services. A station with
 * neither is left out.
 */
export function hoursFile(pages) {
  const read = pages.map(([id, page]) => ({ id, ...readStation(page) }));
  const uses = new Map();
  for (const { week } of read) {
    if (week) uses.set(week.join('|'), (uses.get(week.join('|')) ?? 0) + 1);
  }
  const weeks = [...uses.keys()].sort((a, b) => uses.get(b) - uses.get(a) || a.localeCompare(b, 'en'));
  const stations = {};
  for (const { id, week, services } of read) {
    if (week || services) stations[id] = [week ? weeks.indexOf(week.join('|')) : -1, services];
  }
  return {
    weeks: weeks.map((week) => week.split('|')),
    stations,
    unread: read.flatMap((s) => s.unread),
  };
}
