import { inflateRawSync } from "node:zlib";
import { kvGet, kvSet } from "@/lib/kv";

// Geopolitical tension from GDELT 2.0's raw event files: every 15 minutes GDELT publishes the
// world's news events coded by type, and QuadClass 4 = "material conflict" (assaults, fighting,
// mass violence). The share of events that are material conflict over the last ~2 hours,
// compared with the same measure over the last 6 months, says whether the world is calmer or
// tenser than usual. Static files on GDELT's CDN: free, no key, and no rate limit (unlike the
// article-search API, which throttled every request and left this dimension stuck at 50).
// Server-only.

const BASE = "http://data.gdeltproject.org/gdeltv2";
const DAY = 86_400_000;
const STEP = 15 * 60_000;
const BASELINE_KEY = "geo:baseline:v1";   // { days: { "YYYY-MM-DD": { share, n } } }
const LATEST_KEY = "geo:tension:v1";

export type GeoTension = {
  share: number;            // material-conflict share of events, 0–1
  events: number;           // events counted
  percentile: number | null; // where `share` sits among the baseline days (0 = calmest, 100 = tensest)
  baselineDays: number;
  at: string;               // when measured
};

function unzipFirst(buf: Buffer): string {
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error("not a zip");
  const method = buf.readUInt16LE(8), compSize = buf.readUInt32LE(18), nameLen = buf.readUInt16LE(26), extraLen = buf.readUInt16LE(28);
  const start = 30 + nameLen + extraLen;
  const data = buf.subarray(start, compSize > 0 ? start + compSize : undefined);
  return (method === 8 ? inflateRawSync(data) : data).toString("utf8");
}

const stamp = (t: number) => new Date(t).toISOString().replace(/[-:T]/g, "").slice(0, 12) + "00";

async function fileCounts(ts: string): Promise<{ total: number; conflict: number } | null> {
  try {
    const res = await fetch(`${BASE}/${ts}.export.CSV.zip`, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) return null;
    const csv = unzipFirst(Buffer.from(await res.arrayBuffer()));
    let total = 0, conflict = 0;
    for (const line of csv.split("\n")) {
      if (!line) continue;
      const cols = line.split("\t");
      const quad = cols[29];
      if (!quad) continue;
      total++;
      if (quad === "4") conflict++;
    }
    return total > 0 ? { total, conflict } : null;
  } catch {
    return null;
  }
}

// Conflict share over `files` consecutive 15-minute files ending at `end` (default: newest).
export async function conflictShare(end?: number, files = 8): Promise<{ share: number; events: number } | null> {
  let last = end;
  if (last == null) {
    try {
      const txt = await (await fetch(`${BASE}/lastupdate.txt`, { signal: AbortSignal.timeout(8000), cache: "no-store" })).text();
      const m = txt.match(/(\d{14})\.export\.CSV\.zip/);
      if (!m) return null;
      const s = m[1];
      last = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12));
    } catch {
      return null;
    }
  } else {
    last = Math.floor(last / STEP) * STEP;
  }
  const stamps = Array.from({ length: files }, (_, i) => stamp(last! - i * STEP));
  const counts = await Promise.all(stamps.map(fileCounts));
  let total = 0, conflict = 0;
  for (const c of counts) if (c) { total += c.total; conflict += c.conflict; }
  if (total < 300) return null;   // too little to trust
  return { share: conflict / total, events: total };
}

type Baseline = { days: Record<string, { share: number; n: number }> };

function percentileOf(value: number, days: Baseline["days"], exclude: string): { pct: number | null; n: number } {
  const vals = Object.entries(days).filter(([d]) => d !== exclude).map(([, v]) => v.share);
  if (vals.length < 20) return { pct: null, n: vals.length };
  const below = vals.filter((v) => v < value).length, equal = vals.filter((v) => v === value).length;
  return { pct: ((below + equal / 2) / vals.length) * 100, n: vals.length };
}

// Current tension, measured at most every 2 hours; folds each reading into today's baseline entry
// and keeps 6 months of days. On failure, the last reading is reused for up to 2 days.
export async function getGeoTension(): Promise<GeoTension | null> {
  const cached = await kvGet<GeoTension>(LATEST_KEY);
  if (cached && Date.now() - Date.parse(cached.at) < 2 * 3_600_000) return cached;
  const now = await conflictShare();
  if (!now) return cached && Date.now() - Date.parse(cached.at) < 2 * DAY ? cached : null;

  const baseline = (await kvGet<Baseline>(BASELINE_KEY)) ?? { days: {} };
  const today = new Date().toISOString().slice(0, 10);
  const prev = baseline.days[today];
  baseline.days[today] = prev ? { share: (prev.share * prev.n + now.share) / (prev.n + 1), n: prev.n + 1 } : { share: now.share, n: 1 };
  const cutoff = new Date(Date.now() - 183 * DAY).toISOString().slice(0, 10);
  for (const d of Object.keys(baseline.days)) if (d < cutoff) delete baseline.days[d];
  await kvSet(BASELINE_KEY, baseline, 400 * DAY);

  const { pct, n } = percentileOf(now.share, baseline.days, today);
  const out: GeoTension = { share: now.share, events: now.events, percentile: pct, baselineDays: n, at: new Date().toISOString() };
  await kvSet(LATEST_KEY, out, 7 * DAY);
  return out;
}

// One-time (or repair) backfill of the 6-month baseline from GDELT's archive: a 30-minute
// sample at a varying hour each day. Returns how many days were filled.
export async function seedGeoBaseline(days = 180, budgetMs = 240_000): Promise<number> {
  const started = Date.now();
  const baseline = (await kvGet<Baseline>(BASELINE_KEY)) ?? { days: {} };
  let filled = 0;
  for (let k = 1; k <= days && Date.now() - started < budgetMs; k++) {
    const dayStart = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) - k * DAY;
    const key = new Date(dayStart).toISOString().slice(0, 10);
    if (baseline.days[key]) continue;
    // sample around a rotating hour so the baseline isn't all one time of day
    const hour = (k * 5) % 24;
    const r = await conflictShare(dayStart + hour * 3_600_000 + 30 * 60_000, 2);
    if (r) { baseline.days[key] = { share: r.share, n: 1 }; filled++; }
  }
  await kvSet(BASELINE_KEY, baseline, 400 * DAY);
  return filled;
}
