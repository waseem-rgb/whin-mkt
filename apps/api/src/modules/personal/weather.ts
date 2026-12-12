// M26-06: the weather behind live email content (WD-356). An interface for a real provider later; the
// built-in source is PRACTICE data: seasonal values for Indian and UAE cities (monthly mean temperature
// and rainy months), the same for a city and day, never a forecast. No paid weather service is called.
import { createHash } from 'node:crypto';

export type Sky = 'sunny' | 'cloudy' | 'rain';
export type Weather = { city: string; temperatureC: number; sky: Sky; practice: boolean };
export interface WeatherSource {
  readonly practice: boolean;
  weather(city: string, day: Date): Weather | null;
}

/** Monthly mean temperatures (°C, January first) and the months (1–12) that are mostly rainy. */
const CLIMATE: Record<string, { temps: number[]; rain: number[]; name: string }> = {
  mumbai: { name: 'Mumbai', temps: [24, 25, 27, 29, 30, 29, 28, 27, 28, 29, 28, 26], rain: [6, 7, 8, 9] },
  delhi: { name: 'Delhi', temps: [14, 17, 23, 29, 33, 34, 31, 30, 29, 26, 20, 16], rain: [7, 8] },
  bengaluru: { name: 'Bengaluru', temps: [21, 23, 26, 27, 27, 24, 23, 23, 23, 23, 22, 21], rain: [8, 9, 10] },
  bangalore: { name: 'Bengaluru', temps: [21, 23, 26, 27, 27, 24, 23, 23, 23, 23, 22, 21], rain: [8, 9, 10] },
  chennai: { name: 'Chennai', temps: [25, 26, 28, 31, 33, 32, 31, 30, 30, 28, 26, 25], rain: [10, 11, 12] },
  kolkata: { name: 'Kolkata', temps: [19, 23, 27, 30, 31, 30, 29, 29, 29, 28, 24, 20], rain: [6, 7, 8, 9] },
  hyderabad: { name: 'Hyderabad', temps: [22, 25, 28, 31, 33, 29, 27, 26, 26, 25, 23, 21], rain: [7, 8, 9] },
  pune: { name: 'Pune', temps: [21, 23, 26, 29, 30, 27, 25, 24, 25, 25, 23, 21], rain: [6, 7, 8, 9] },
  ahmedabad: { name: 'Ahmedabad', temps: [20, 23, 28, 32, 34, 32, 29, 28, 29, 28, 25, 21], rain: [7, 8] },
  jaipur: { name: 'Jaipur', temps: [15, 18, 24, 30, 34, 33, 30, 28, 28, 26, 21, 17], rain: [7, 8] },
  dubai: { name: 'Dubai', temps: [19, 20, 23, 27, 31, 33, 35, 35, 33, 29, 25, 21], rain: [] },
  'abu dhabi': { name: 'Abu Dhabi', temps: [19, 20, 23, 27, 31, 33, 35, 35, 33, 29, 25, 21], rain: [] },
  sharjah: { name: 'Sharjah', temps: [18, 19, 22, 26, 30, 32, 34, 34, 32, 28, 24, 20], rain: [] },
};

export const PRACTICE_CITIES = [...new Set(Object.values(CLIMATE).map((item) => item.name))];

/** Seasonal practice weather: the month's mean ± up to 3 °C, the sky from the season (same city and day, same answer). */
export class PracticeWeather implements WeatherSource {
  readonly practice = true;

  weather(city: string, day: Date): Weather | null {
    const climate = CLIMATE[city.trim().toLowerCase()];
    if (!climate) return null;
    const date = day.toISOString().slice(0, 10);
    const digest = createHash('sha256').update(`${climate.name}:${date}`).digest();
    const month = day.getUTCMonth();
    const temperatureC = climate.temps[month]! + ((digest[0]! % 7) - 3);
    const rainy = climate.rain.includes(month + 1);
    const roll = digest[1]! % 10;
    const sky: Sky = rainy ? (roll < 7 ? 'rain' : 'cloudy') : roll < 7 ? 'sunny' : roll < 9 ? 'cloudy' : climate.rain.length ? 'rain' : 'cloudy';
    return { city: climate.name, temperatureC, sky, practice: true };
  }
}
