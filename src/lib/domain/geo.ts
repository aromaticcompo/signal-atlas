// Geographic reference data. Country centroids are used ONLY to label and
// aggregate country-level reporting (rendered as a distinct, non-pin layer).
// They are never written to event_locations as incident coordinates.

export const REGIONS = [
  "Europe",
  "Middle East & North Africa",
  "Sub-Saharan Africa",
  "South Asia",
  "East Asia & Pacific",
  "Central Asia & Caucasus",
  "Americas",
] as const;
export type Region = (typeof REGIONS)[number];

export interface Country {
  iso2: string;
  /** ISO 3166-1 numeric, matches world-atlas feature ids. */
  isoNum: string;
  name: string;
  region: Region;
  centroid: [number, number]; // [lat, lng] for labeling/aggregation only
  aliases?: string[];
}

const C = (iso2: string, isoNum: string, name: string, region: Region, lat: number, lng: number, aliases?: string[]): Country => ({
  iso2, isoNum, name, region, centroid: [lat, lng], aliases,
});

export const COUNTRIES: Country[] = [
  C("UA", "804", "Ukraine", "Europe", 49.0, 31.4, ["Ukrainian"]),
  C("RU", "643", "Russia", "Europe", 61.5, 99.0, ["Russian", "Russian Federation", "Moscow"]),
  C("BY", "112", "Belarus", "Europe", 53.7, 28.0, ["Belarusian"]),
  C("MD", "498", "Moldova", "Europe", 47.2, 28.5),
  C("PL", "616", "Poland", "Europe", 52.1, 19.4, ["Polish"]),
  C("RS", "688", "Serbia", "Europe", 44.0, 20.9, ["Serbian"]),
  C("XK", "-99", "Kosovo", "Europe", 42.6, 20.9),
  C("DE", "276", "Germany", "Europe", 51.2, 10.4, ["German", "Berlin"]),
  C("FR", "250", "France", "Europe", 46.6, 2.4, ["French", "Paris"]),
  C("GB", "826", "United Kingdom", "Europe", 54.0, -2.0, ["British", "UK", "London"]),
  C("TR", "792", "Turkey", "Middle East & North Africa", 39.0, 35.2, ["Türkiye", "Turkish", "Ankara"]),
  C("SY", "760", "Syria", "Middle East & North Africa", 35.0, 38.5, ["Syrian", "Damascus"]),
  C("IQ", "368", "Iraq", "Middle East & North Africa", 33.0, 43.7, ["Iraqi", "Baghdad"]),
  C("IR", "364", "Iran", "Middle East & North Africa", 32.4, 53.7, ["Iranian", "Tehran"]),
  C("IL", "376", "Israel", "Middle East & North Africa", 31.0, 34.9, ["Israeli"]),
  C("PS", "275", "Palestinian Territories", "Middle East & North Africa", 31.9, 35.2, ["Palestinian", "Gaza", "West Bank"]),
  C("LB", "422", "Lebanon", "Middle East & North Africa", 33.9, 35.9, ["Lebanese", "Beirut"]),
  C("JO", "400", "Jordan", "Middle East & North Africa", 31.2, 36.5, ["Jordanian", "Amman"]),
  C("YE", "887", "Yemen", "Middle East & North Africa", 15.6, 48.0, ["Yemeni", "Sanaa", "Aden"]),
  C("SA", "682", "Saudi Arabia", "Middle East & North Africa", 23.9, 45.1, ["Saudi", "Riyadh"]),
  C("EG", "818", "Egypt", "Middle East & North Africa", 26.8, 30.8, ["Egyptian", "Cairo"]),
  C("LY", "434", "Libya", "Middle East & North Africa", 26.3, 17.2, ["Libyan", "Tripoli", "Benghazi"]),
  C("TN", "788", "Tunisia", "Middle East & North Africa", 33.9, 9.5, ["Tunisian"]),
  C("DZ", "012", "Algeria", "Middle East & North Africa", 28.0, 1.7, ["Algerian"]),
  C("MA", "504", "Morocco", "Middle East & North Africa", 31.8, -7.1, ["Moroccan"]),
  C("SD", "729", "Sudan", "Sub-Saharan Africa", 15.5, 30.2, ["Sudanese", "Khartoum", "Darfur"]),
  C("SS", "728", "South Sudan", "Sub-Saharan Africa", 7.3, 30.0, ["Juba"]),
  C("ET", "231", "Ethiopia", "Sub-Saharan Africa", 9.1, 40.5, ["Ethiopian", "Addis Ababa", "Tigray", "Amhara"]),
  C("ER", "232", "Eritrea", "Sub-Saharan Africa", 15.2, 39.8, ["Eritrean"]),
  C("SO", "706", "Somalia", "Sub-Saharan Africa", 5.2, 46.2, ["Somali", "Mogadishu"]),
  C("KE", "404", "Kenya", "Sub-Saharan Africa", 0.0, 37.9, ["Kenyan", "Nairobi"]),
  C("CD", "180", "DR Congo", "Sub-Saharan Africa", -2.9, 23.7, ["Democratic Republic of the Congo", "DRC", "Congolese", "Kinshasa", "Goma"]),
  C("CF", "140", "Central African Republic", "Sub-Saharan Africa", 6.6, 20.9, ["Bangui"]),
  C("TD", "148", "Chad", "Sub-Saharan Africa", 15.5, 18.7, ["Chadian", "N'Djamena"]),
  C("NE", "562", "Niger", "Sub-Saharan Africa", 17.6, 8.1, ["Niamey"]),
  C("ML", "466", "Mali", "Sub-Saharan Africa", 17.6, -4.0, ["Malian", "Bamako"]),
  C("BF", "854", "Burkina Faso", "Sub-Saharan Africa", 12.2, -1.6, ["Ouagadougou"]),
  C("NG", "566", "Nigeria", "Sub-Saharan Africa", 9.1, 8.7, ["Nigerian", "Abuja", "Lagos"]),
  C("CM", "120", "Cameroon", "Sub-Saharan Africa", 7.4, 12.4, ["Cameroonian"]),
  C("MZ", "508", "Mozambique", "Sub-Saharan Africa", -18.7, 35.5, ["Mozambican", "Cabo Delgado"]),
  C("ZA", "710", "South Africa", "Sub-Saharan Africa", -30.6, 22.9, ["South African"]),
  C("AF", "004", "Afghanistan", "South Asia", 33.9, 67.7, ["Afghan", "Kabul"]),
  C("PK", "586", "Pakistan", "South Asia", 30.4, 69.3, ["Pakistani", "Islamabad", "Karachi"]),
  C("IN", "356", "India", "South Asia", 21.0, 78.0, ["Indian", "New Delhi"]),
  C("BD", "050", "Bangladesh", "South Asia", 23.7, 90.4, ["Bangladeshi", "Dhaka"]),
  C("MM", "104", "Myanmar", "East Asia & Pacific", 21.9, 95.9, ["Burma", "Burmese", "Yangon", "Naypyidaw"]),
  C("TH", "764", "Thailand", "East Asia & Pacific", 15.9, 100.9, ["Thai", "Bangkok"]),
  C("PH", "608", "Philippines", "East Asia & Pacific", 12.9, 121.8, ["Philippine", "Filipino", "Manila"]),
  C("CN", "156", "China", "East Asia & Pacific", 35.9, 104.2, ["Chinese", "Beijing"]),
  C("TW", "158", "Taiwan", "East Asia & Pacific", 23.7, 121.0, ["Taiwanese", "Taipei"]),
  C("KP", "408", "North Korea", "East Asia & Pacific", 40.3, 127.5, ["Pyongyang", "DPRK"]),
  C("KR", "410", "South Korea", "East Asia & Pacific", 35.9, 127.8, ["Seoul"]),
  C("JP", "392", "Japan", "East Asia & Pacific", 36.2, 138.3, ["Japanese", "Tokyo"]),
  C("ID", "360", "Indonesia", "East Asia & Pacific", -2.5, 118.0, ["Indonesian", "Jakarta"]),
  C("AU", "036", "Australia", "East Asia & Pacific", -25.3, 133.8, ["Australian"]),
  C("AM", "051", "Armenia", "Central Asia & Caucasus", 40.1, 45.0, ["Armenian", "Yerevan"]),
  C("AZ", "031", "Azerbaijan", "Central Asia & Caucasus", 40.1, 47.6, ["Azerbaijani", "Baku"]),
  C("GE", "268", "Georgia", "Central Asia & Caucasus", 42.3, 43.4, ["Tbilisi"]),
  C("KZ", "398", "Kazakhstan", "Central Asia & Caucasus", 48.0, 66.9, ["Kazakh"]),
  C("TJ", "762", "Tajikistan", "Central Asia & Caucasus", 38.9, 71.3, ["Tajik"]),
  C("KG", "417", "Kyrgyzstan", "Central Asia & Caucasus", 41.2, 74.8, ["Kyrgyz"]),
  C("US", "840", "United States", "Americas", 39.8, -98.6, ["U.S.", "American", "Washington"]),
  C("CA", "124", "Canada", "Americas", 56.1, -106.3, ["Canadian"]),
  C("MX", "484", "Mexico", "Americas", 23.6, -102.6, ["Mexican"]),
  C("HT", "332", "Haiti", "Americas", 19.0, -72.3, ["Haitian", "Port-au-Prince"]),
  C("VE", "862", "Venezuela", "Americas", 6.4, -66.6, ["Venezuelan", "Caracas"]),
  C("CO", "170", "Colombia", "Americas", 4.6, -74.3, ["Colombian", "Bogota"]),
  C("EC", "218", "Ecuador", "Americas", -1.8, -78.2, ["Ecuadorian"]),
  C("PE", "604", "Peru", "Americas", -9.2, -75.0, ["Peruvian"]),
  C("BR", "076", "Brazil", "Americas", -14.2, -51.9, ["Brazilian"]),
  C("AR", "032", "Argentina", "Americas", -38.4, -63.6, ["Argentine"]),
];

export const COUNTRY_BY_ISO2 = new Map(COUNTRIES.map((c) => [c.iso2, c]));
export const COUNTRY_BY_NUM = new Map(COUNTRIES.map((c) => [c.isoNum, c]));

export function countryName(iso2: string): string {
  return COUNTRY_BY_ISO2.get(iso2)?.name ?? iso2;
}

/** Small city gazetteer: city-precision coordinates (not exact incident sites). */
export interface City {
  name: string;
  iso2: string;
  lat: number;
  lng: number;
  aliases?: string[];
}
export const CITIES: City[] = [
  { name: "Kharkiv", iso2: "UA", lat: 49.99, lng: 36.23 },
  { name: "Kyiv", iso2: "UA", lat: 50.45, lng: 30.52, aliases: ["Kiev"] },
  { name: "Odesa", iso2: "UA", lat: 46.48, lng: 30.72, aliases: ["Odessa"] },
  { name: "Zaporizhzhia", iso2: "UA", lat: 47.84, lng: 35.14 },
  { name: "Dnipro", iso2: "UA", lat: 48.46, lng: 35.05 },
  { name: "Belgorod", iso2: "RU", lat: 50.6, lng: 36.59 },
  { name: "Kursk", iso2: "RU", lat: 51.73, lng: 36.19 },
  { name: "Gaza City", iso2: "PS", lat: 31.5, lng: 34.47 },
  { name: "Khan Younis", iso2: "PS", lat: 31.35, lng: 34.31 },
  { name: "Rafah", iso2: "PS", lat: 31.29, lng: 34.25 },
  { name: "Jenin", iso2: "PS", lat: 32.46, lng: 35.3 },
  { name: "Beirut", iso2: "LB", lat: 33.89, lng: 35.5 },
  { name: "Tyre", iso2: "LB", lat: 33.27, lng: 35.2 },
  { name: "Damascus", iso2: "SY", lat: 33.51, lng: 36.29 },
  { name: "Aleppo", iso2: "SY", lat: 36.2, lng: 37.13 },
  { name: "Idlib", iso2: "SY", lat: 35.93, lng: 36.63 },
  { name: "Deir ez-Zor", iso2: "SY", lat: 35.33, lng: 40.14 },
  { name: "Baghdad", iso2: "IQ", lat: 33.31, lng: 44.36 },
  { name: "Erbil", iso2: "IQ", lat: 36.19, lng: 44.01 },
  { name: "Sanaa", iso2: "YE", lat: 15.37, lng: 44.19, aliases: ["Sana'a"] },
  { name: "Hodeidah", iso2: "YE", lat: 14.8, lng: 42.95 },
  { name: "Aden", iso2: "YE", lat: 12.79, lng: 45.02 },
  { name: "Tehran", iso2: "IR", lat: 35.69, lng: 51.39 },
  { name: "Tripoli", iso2: "LY", lat: 32.89, lng: 13.19 },
  { name: "Khartoum", iso2: "SD", lat: 15.5, lng: 32.56 },
  { name: "El Fasher", iso2: "SD", lat: 13.63, lng: 25.35, aliases: ["Al-Fashir"] },
  { name: "Port Sudan", iso2: "SD", lat: 19.62, lng: 37.22 },
  { name: "Omdurman", iso2: "SD", lat: 15.64, lng: 32.48 },
  { name: "Juba", iso2: "SS", lat: 4.85, lng: 31.58 },
  { name: "Mogadishu", iso2: "SO", lat: 2.05, lng: 45.32 },
  { name: "Addis Ababa", iso2: "ET", lat: 9.03, lng: 38.74 },
  { name: "Mekelle", iso2: "ET", lat: 13.5, lng: 39.47 },
  { name: "Goma", iso2: "CD", lat: -1.68, lng: 29.22 },
  { name: "Bukavu", iso2: "CD", lat: -2.51, lng: 28.86 },
  { name: "Kinshasa", iso2: "CD", lat: -4.32, lng: 15.31 },
  { name: "Bamako", iso2: "ML", lat: 12.64, lng: -8.0 },
  { name: "Ouagadougou", iso2: "BF", lat: 12.37, lng: -1.52 },
  { name: "Niamey", iso2: "NE", lat: 13.51, lng: 2.13 },
  { name: "Maiduguri", iso2: "NG", lat: 11.85, lng: 13.16 },
  { name: "Abuja", iso2: "NG", lat: 9.08, lng: 7.4 },
  { name: "Nairobi", iso2: "KE", lat: -1.29, lng: 36.82 },
  { name: "Kabul", iso2: "AF", lat: 34.56, lng: 69.21 },
  { name: "Peshawar", iso2: "PK", lat: 34.01, lng: 71.58 },
  { name: "Quetta", iso2: "PK", lat: 30.18, lng: 66.99 },
  { name: "Islamabad", iso2: "PK", lat: 33.68, lng: 73.05 },
  { name: "Dhaka", iso2: "BD", lat: 23.81, lng: 90.41 },
  { name: "Mandalay", iso2: "MM", lat: 21.97, lng: 96.08 },
  { name: "Yangon", iso2: "MM", lat: 16.84, lng: 96.17 },
  { name: "Lashio", iso2: "MM", lat: 22.93, lng: 97.75 },
  { name: "Manila", iso2: "PH", lat: 14.6, lng: 120.98 },
  { name: "Taipei", iso2: "TW", lat: 25.03, lng: 121.57 },
  { name: "Seoul", iso2: "KR", lat: 37.57, lng: 126.98 },
  { name: "Beijing", iso2: "CN", lat: 39.9, lng: 116.41 },
  { name: "Yerevan", iso2: "AM", lat: 40.18, lng: 44.51 },
  { name: "Baku", iso2: "AZ", lat: 40.41, lng: 49.87 },
  { name: "Tbilisi", iso2: "GE", lat: 41.72, lng: 44.79 },
  { name: "Port-au-Prince", iso2: "HT", lat: 18.59, lng: -72.31 },
  { name: "Caracas", iso2: "VE", lat: 10.49, lng: -66.88 },
  { name: "Bogota", iso2: "CO", lat: 4.71, lng: -74.07, aliases: ["Bogotá"] },
  { name: "Geneva", iso2: "CH", lat: 46.2, lng: 6.14 },
  { name: "Brussels", iso2: "BE", lat: 50.85, lng: 4.35 },
  { name: "New York", iso2: "US", lat: 40.71, lng: -74.01 },
  { name: "Doha", iso2: "QA", lat: 25.29, lng: 51.53 },
  { name: "Cairo", iso2: "EG", lat: 30.04, lng: 31.24 },
  { name: "Istanbul", iso2: "TR", lat: 41.01, lng: 28.98 },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (s: string) => new RegExp(`(^|[^\\p{L}])${escape(s)}(?=$|[^\\p{L}])`, "iu");

const NAME_INDEX = COUNTRIES.flatMap((c) => [c.name, ...(c.aliases ?? [])].map((n) => ({ n, iso2: c.iso2 })))
  .sort((a, b) => b.n.length - a.n.length);

/**
 * Countries mentioned in free text (names + aliases, whole-word). Longer names
 * are matched first and masked, so "South Sudan" does not also yield Sudan.
 */
export function findCountries(text: string): string[] {
  const out = new Set<string>();
  let rest = text;
  for (const { n, iso2 } of NAME_INDEX) {
    const re = new RegExp(wordRe(n).source, "giu");
    if (re.test(rest)) {
      out.add(iso2);
      rest = rest.replace(re, (m) => m.replace(/\p{L}/gu, " "));
    }
  }
  return COUNTRIES.filter((c) => out.has(c.iso2)).map((c) => c.iso2);
}

/** First gazetteer city mentioned in text, if any. */
export function findCity(text: string): City | null {
  for (const city of CITIES) {
    const names = [city.name, ...(city.aliases ?? [])];
    if (names.some((n) => wordRe(n).test(text))) return city;
  }
  return null;
}
