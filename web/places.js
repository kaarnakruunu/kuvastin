// Towns to name an area by, and the countries this site covers.
import { km, placed } from "./ui.js";

export const TOWNS = { Helsinki: [60.17, 24.94], Espoo: [60.2, 24.66], Vantaa: [60.29, 25.04], Turku: [60.45, 22.27], Tampere: [61.5, 23.76], Lahti: [60.98, 25.66], Lohja: [60.25, 24.07], Hämeenlinna: [60.99, 24.46], Kouvola: [60.87, 26.7], Pori: [61.49, 21.8], Jyväskylä: [62.24, 25.75], Vaasa: [63.1, 21.62], Seinäjoki: [62.79, 22.84], Kokkola: [63.84, 23.13], Kuopio: [62.89, 27.68], Joensuu: [62.6, 29.76], Mikkeli: [61.69, 27.27], Oulu: [65.01, 25.47], Kajaani: [64.22, 27.73], Rovaniemi: [66.5, 25.73], Tallinn: [59.44, 24.75], Tartu: [58.38, 26.72], Pärnu: [58.39, 24.5], Kuressaare: [58.25, 22.49], Narva: [59.38, 28.19],
  Riga: [56.95, 24.11], Valmiera: [57.54, 25.43], Liepāja: [56.51, 21.01], Daugavpils: [55.87, 26.54], Ventspils: [57.39, 21.56], Vilnius: [54.69, 25.28], Kaunas: [54.9, 23.9], Klaipėda: [55.7, 21.14], Šiauliai: [55.93, 23.31], Panevėžys: [55.73, 24.36],
  Stockholm: [59.33, 18.07], Uppsala: [59.86, 17.64], Västerås: [59.61, 16.55], Örebro: [59.27, 15.21], Linköping: [58.41, 15.62], Jönköping: [57.78, 14.16], Gothenburg: [57.71, 11.97], Malmö: [55.6, 13], Halmstad: [56.67, 12.86], Växjö: [56.88, 14.81], Kalmar: [56.66, 16.36], Karlstad: [59.38, 13.5], Visby: [57.63, 18.29], Gävle: [60.67, 17.14], Sundsvall: [62.39, 17.31], Östersund: [63.18, 14.64], Umeå: [63.83, 20.26], Luleå: [65.58, 22.15],
  Oslo: [59.91, 10.75], Bergen: [60.39, 5.32], Stavanger: [58.97, 5.73], Kristiansand: [58.15, 7.99], Trondheim: [63.43, 10.4], Lillehammer: [61.12, 10.47], Ålesund: [62.47, 6.15], Bodø: [67.28, 14.4], Tromsø: [69.65, 18.96],
  Copenhagen: [55.68, 12.57], Aarhus: [56.16, 10.2], Odense: [55.4, 10.39], Aalborg: [57.05, 9.92], Esbjerg: [55.47, 8.45], Rønne: [55.1, 14.7], Næstved: [55.23, 11.76], Reykjavik: [64.15, -21.94], Akureyri: [65.68, -18.09] };
export const COUNTRY = { FI: "Finland", EE: "Estonia", LV: "Latvia", LT: "Lithuania", SE: "Sweden", NO: "Norway", DK: "Denmark", IS: "Iceland" };
export function town(n) {
  if (!placed(n)) return null;
  const [name, away] = Object.entries(TOWNS).map(([t, [lat, lon]]) => [t, km(n, { lat, lon })]).sort((a, b) => a[1] - b[1])[0];
  return away > 200 ? COUNTRY[n.country] || null : name;
}
