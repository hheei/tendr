export const REQUEST = "skillshare.request.v1";
export const NOTICE = "skillshare.notice.v1";
export const BUSY = "skillshare.busy.v1";

export function createChannel({ get, set, now = Date.now, staleMs = 60 * 1000 }) {
  const key = (on) => on ?? "";
  const locks = () => {
    const b = get(BUSY);
    if (!b || typeof b !== "object" || Array.isArray(b)) return {};
    return Object.fromEntries(Object.entries(b).filter(([, l]) => l && now() - l.at < staleMs));
  };
  const held = (l, on) => l[key(on)] ?? null;
  const busyAt = (on) => Boolean(held(locks(), on));
  const formatBusy = (texts) => {
    let unique = [...new Set(texts.filter(Boolean))];
    if (unique.length > 1) {
      const specific = unique.filter((t) => t !== "Working…");
      if (specific.length) unique = specific;
    }
    if (unique.length <= 1) return unique[0] ?? null;
    const groups = [];
    const byPrefix = new Map();
    for (const text of unique) {
      const m = /^(.+\bon\s+)(.+?)(…|\.{3})?$/.exec(text);
      if (m) {
        const k = `${m[1]}|${m[3] ?? ""}`;
        let g = byPrefix.get(k);
        if (!g) {
          g = { prefix: m[1], hosts: [], suffix: m[3] ?? "" };
          byPrefix.set(k, g);
          groups.push(g);
        }
        g.hosts.push(m[2]);
      } else {
        groups.push({ raw: text });
      }
    }
    return groups.map((g) => (g.raw ?? `${g.prefix}${g.hosts.join(", ")}${g.suffix}`)).join(" · ");
  };
  return {
    request(op) { set(REQUEST, { ...op, id: `${now()}-${Math.random().toString(36).slice(2, 7)}` }); },
    listen() {
      let last = get(REQUEST)?.id ?? null;
      return () => {
        const r = get(REQUEST);
        if (!r?.id || r.id === last) return null;
        last = r.id;
        return r;
      };
    },
    busyAt,
    textAt: (on) => held(locks(), on)?.text ?? null,
    busyText: () => formatBusy(Object.values(locks()).map((l) => l.text)),
    claim(on, text) {
      const l = locks();
      if (held(l, on)) return false;
      set(BUSY, { ...l, [key(on)]: { text, at: now() } });
      return true;
    },
    step(on, text) { set(BUSY, { ...locks(), [key(on)]: { text, at: now() } }); },
    release(on) {
      const l = locks();
      delete l[key(on)];
      set(BUSY, l);
    },
    touch(on) {
      const l = locks(), held = l[key(on)];
      if (held && now() - held.at >= 10 * 1000) set(BUSY, { ...l, [key(on)]: { ...held, at: now() } });
    },
    say(kind, text) { set(NOTICE, { kind, text, at: now() }); },
    notice: () => get(NOTICE) ?? null,
    clearNotice() { set(NOTICE, null); },
  };
}
