import { NextResponse } from "next/server";

// Current weather for the vault's windows (rain on the glass, snow, storms). Open-Meteo:
// free, no key. The caller sends a coarse location (rounded to ~10 km); results are cached
// for 10 minutes per location.

export type WeatherNow = {
  condition: "clear" | "clouds" | "fog" | "rain" | "snow" | "storm";
  isDay: boolean;
  tempF: number | null;
};

// WMO weather codes → what the window should show.
function conditionFor(code: number): WeatherNow["condition"] {
  if (code >= 95) return "storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if (code === 45 || code === 48) return "fog";
  if (code >= 2) return "clouds";
  return "clear";
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return NextResponse.json({ error: "Invalid location." }, { status: 400 });
  }
  const la = Math.round(lat * 10) / 10, lo = Math.round(lon * 10) / 10;
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&current=weather_code,is_day,temperature_2m&temperature_unit=fahrenheit`,
      { next: { revalidate: 600 } },
    );
    if (!res.ok) return NextResponse.json({ error: "Weather unavailable." }, { status: 502 });
    const data = await res.json() as { current?: { weather_code?: number; is_day?: number; temperature_2m?: number } };
    const c = data.current ?? {};
    const out: WeatherNow = {
      condition: conditionFor(Number(c.weather_code ?? 0)),
      isDay: c.is_day === 1,
      tempF: typeof c.temperature_2m === "number" ? Math.round(c.temperature_2m) : null,
    };
    return NextResponse.json(out, { headers: { "Cache-Control": "private, max-age=600" } });
  } catch {
    return NextResponse.json({ error: "Weather unavailable." }, { status: 502 });
  }
}
