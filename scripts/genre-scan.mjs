#!/usr/bin/env node
import { appendFile } from "node:fs/promises";
import { GoogleAuth } from "google-auth-library";
import assert from "node:assert/strict";

const SPREADSHEET_ID = process.env.SPREADSHEET_ID || "1UP7IRpCP5YMMM1rmhXBl25dFwCPftAE3LOm6fXnWH0Q";
const META_SHEET = process.env.META_SHEET || "Reliure - Données";
const CHECKPOINT_KEY = "__genre_scan_checkpoint_v4";
const CHECKPOINT_CHUNK_SIZE = 40000;
const CHECKPOINT_PART_PREFIX = CHECKPOINT_KEY + "_part_";
const GOOGLE_API = "https://sheets.googleapis.com/v4";
const GOOGLE_BOOKS_API_KEYS = [...new Set([
  ...(process.env.GOOGLE_BOOKS_API_KEYS || "").split(/[\s,;]+/),
  process.env.GOOGLE_BOOKS_API_KEY || ""
].map(value => value.trim()).filter(Boolean))];
const OPENLIBRARY_CONTACT_EMAIL = process.env.OPENLIBRARY_CONTACT_EMAIL || "";
const INCLUDE_OPEN_LIBRARY = process.env.INCLUDE_OPEN_LIBRARY === "true";
const DRY_RUN = process.env.DRY_RUN === "true";
const START_POSITION = Number.parseInt(process.env.START_POSITION || "0", 10);
const MAX_BOOKS = Number.parseInt(process.env.MAX_BOOKS || "0", 10);
const BATCH_SIZE = Math.max(1, Math.min(50, Number.parseInt(process.env.BATCH_SIZE || "20", 10)));
const MAX_RUNTIME_MINUTES = Math.max(10, Math.min(340, Number.parseInt(process.env.MAX_RUNTIME_MINUTES || "335", 10)));
const RUNTIME_LIMIT_MS = MAX_RUNTIME_MINUTES * 60 * 1000;
const USER_AGENT = "Reliure-GitHub-Genre-Scan/1.0";

let TAXONOMY = ["Fiction","Jeunesse","Non-fiction","Policier","Thriller","Science-fiction","Fantasy","Fantastique","Horreur","Romance","Roman historique","Histoire","Biographie","Philosophie","Psychologie","Poésie","Théâtre","Bande dessinée","Manga","Français","Anglais","Espagnol","Allemand","Italien","Japonais","Contes et légendes","Environnement","Société","Géographie","Peuples et cultures","Sciences","Religion","Formes littéraires","Personnages","nouvelles","1800–1815","1939–1945","Guerres napoléoniennes","Guerre mondiale","Persécutions nazies","Loi sur la séparation des Églises et de l'État","Légende arthurienne","Folklore","Littérature populaire","Littérature populaire bretonne","Contes","Politique environnementale","Protection de l'environnement","Écologie humaine","Relations hommes-femmes","Relations parents-enfants","Criminalité","Terrorisme","Handicap","Éducation","Patriotisme","Droite religieuse","Sciences sociales","France","Égypte","Américain","Bretons","Littérature néerlandaise","Littérature française","Littérature française hors de France","Géologie","Civilisation japonaise","Dieu","Adoration et amour","Culte et amour","Correspondance","Livrets","Collections littéraires","Opéras","Aloysius","Lliane","Pendergast"];

const GENRE_CANONICAL_ALIASES = {
  "Jeunesse": [
    "youth",
    "child",
    "children",
    "enfant",
    "enfants",
    "kid",
    "kids",
    "juvenile",
    "juvenilia",
    "young adult",
    "young adults",
    "young people",
    "youth literature",
    "youth fiction",
    "youth books",
    "children's books",
    "children books",
    "children's literature",
    "children literature",
    "juvenile fiction",
    "juvenile literature"
  ],
  "Histoire": [
    "history",
    "histories"
  ],
  "Roman historique": [
    "historical fiction",
    "historical novel",
    "historical novels"
  ],
  "Biographie": [
    "biography",
    "biographies",
    "autobiography",
    "autobiographies",
    "memoir",
    "memoirs"
  ],
  "Philosophie": [
    "philosophy"
  ],
  "Psychologie": [
    "psychology"
  ],
  "Poésie": [
    "poetry",
    "poem",
    "poems"
  ],
  "Théâtre": [
    "theater",
    "theatre",
    "stage play",
    "stage plays"
  ],
  "Bande dessinée": [
    "comic",
    "comics",
    "comic book",
    "comic books",
    "graphic novel",
    "graphic novels"
  ],
  "Science-fiction": [
    "science fiction",
    "sci fi"
  ],
  "Fantastique": [
    "supernatural fiction",
    "paranormal fiction"
  ],
  "Horreur": [
    "horror"
  ],
  "Policier": [
    "mystery",
    "mysteries",
    "detective fiction",
    "detective and mystery stories",
    "crime fiction",
    "crime novel",
    "crime novels",
    "police procedural"
  ],
  "Non-fiction": [
    "nonfiction",
    "non fictional",
    "nonfictional"
  ],
  "Français": [
    "french language",
    "french language materials",
    "francais"
  ],
  "Anglais": [
    "english",
    "english language"
  ],
  "Espagnol": [
    "spanish",
    "spanish language"
  ],
  "Allemand": [
    "german",
    "german language"
  ],
  "Italien": [
    "italian",
    "italian language"
  ],
  "Japonais": [
    "japanese",
    "japanese language"
  ],
  "Fiction": [
    "french fiction",
    "novels",
    "diary fiction"
  ],
  "nouvelles": [
    "nouvelles",
    "short stories",
    "short story"
  ],
  "Légende arthurienne": [
    "arthurian romance",
    "arthurian romances"
  ],
  "Contes et légendes": [
    "tales"
  ],
  "Littérature populaire": [
    "folk literature"
  ],
  "Littérature populaire bretonne": [
    "breton folk literature"
  ],
  "Folklore": [
    "folklore"
  ],
  "Guerres napoléoniennes": [
    "napoleonic wars"
  ],
  "1800–1815": [
    "1800 1815",
    "1800-1815"
  ],
  "1939–1945": [
    "1939-1945",
    "1939 1945"
  ],
  "Guerre mondiale": [
    "guerre mondiale",
    "world war",
    "world wars"
  ],
  "Persécutions nazies": [
    "persécutions nazies",
    "nazi persecutions"
  ],
  "Politique environnementale": [
    "environmental policy"
  ],
  "Protection de l'environnement": [
    "environmental protection"
  ],
  "Écologie humaine": [
    "human ecology"
  ],
  "Relations hommes-femmes": [
    "man-woman relationships",
    "men-women relationships"
  ],
  "Relations parents-enfants": [
    "parent and child",
    "parents and children"
  ],
  "Criminalité": [
    "criminals"
  ],
  "Terrorisme": [
    "terroristes",
    "terrorists"
  ],
  "Handicap": [
    "personnes handicapées",
    "people with disabilities"
  ],
  "Éducation": [
    "education"
  ],
  "Patriotisme": [
    "patriotism"
  ],
  "Droite religieuse": [
    "religious right"
  ],
  "France": [
    "france"
  ],
  "Égypte": [
    "egypt"
  ],
  "Américain": [
    "american"
  ],
  "Bretons": [
    "bretons"
  ],
  "Littérature néerlandaise": [
    "dutch literature"
  ],
  "Littérature française": [
    "french literature",
    "french authors"
  ],
  "Littérature française hors de France": [
    "french literature outside france"
  ],
  "Géologie": [
    "geology"
  ],
  "Civilisation japonaise": [
    "japanese civics"
  ],
  "Dieu": [
    "god"
  ],
  "Adoration et amour": [
    "worship and love"
  ],
  "Culte et amour": [
    "adoration and love"
  ],
  "Correspondance": [
    "correspondence"
  ],
  "Livrets": [
    "librettos"
  ],
  "Collections littéraires": [
    "literary collections"
  ],
  "Opéras": [
    "operas"
  ],
  "Aloysius": [
    "aloysius fictitious character"
  ],
  "Lliane": [
    "lliane personnage légendaire"
  ],
  "Pendergast": [
    "pendergast"
  ]
};
let GENRE_PARENT_BY_CHILD = {"nouvelles":"Fiction","1800–1815":"Histoire","1939–1945":"Histoire","Guerres napoléoniennes":"Histoire","Guerre mondiale":"Histoire","Persécutions nazies":"Histoire","Loi sur la séparation des Églises et de l'État":"Histoire","Légende arthurienne":"Contes et légendes","Folklore":"Contes et légendes","Littérature populaire":"Contes et légendes","Littérature populaire bretonne":"Contes et légendes","Contes":"Contes et légendes","Politique environnementale":"Environnement","Protection de l'environnement":"Environnement","Écologie humaine":"Environnement","Relations hommes-femmes":"Société","Relations parents-enfants":"Société","Criminalité":"Société","Terrorisme":"Société","Handicap":"Société","Éducation":"Société","Patriotisme":"Société","Droite religieuse":"Société","France":"Géographie","Égypte":"Géographie","Américain":"Peuples et cultures","Bretons":"Peuples et cultures","Littérature néerlandaise":"Peuples et cultures","Littérature française":"Peuples et cultures","Littérature française hors de France":"Peuples et cultures","Géologie":"Sciences","Civilisation japonaise":"Sciences","Dieu":"Religion","Adoration et amour":"Religion","Culte et amour":"Religion","Correspondance":"Formes littéraires","Livrets":"Formes littéraires","Collections littéraires":"Formes littéraires","Opéras":"Formes littéraires","Aloysius":"Personnages","Lliane":"Personnages","Pendergast":"Personnages"};
function addGenreParents(values) {
  const result = [...values];
  const seen = new Set(result.map(value => matchText(value)));
  result.slice().forEach(value => {
    const parent = GENRE_PARENT_BY_CHILD[value];
    if (parent && !seen.has(matchText(parent))) { result.push(parent); seen.add(matchText(parent)); }
  });
  return result;
}


const googleAuth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
let googleClientPromise = null;
let nextOpenLibraryAt = 0;
let nextBnfAt = 0;
let googleBooksKeyIndex = 0;
let googleBooksDisabledReason = "";
const googleBooksDailyQuotaKeys = new Set();

function log(message) {
  console.log(new Date().toISOString() + " " + message);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function text(value) {
  return value === undefined || value === null ? "" : String(value).trim();
}

function cleanIsbn(value) {
  return String(value || "").replace(/[\s-]/g, "").toUpperCase();
}

function isbnChecksumValid(value) {
  const isbn = cleanIsbn(value);
  if (/^\d{13}$/.test(isbn)) {
    let sum = 0;
    for (let i = 0; i < 13; i++) sum += Number(isbn[i]) * (i % 2 ? 3 : 1);
    return sum % 10 === 0;
  }
  if (/^\d{9}[\dX]$/.test(isbn)) {
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += (isbn[i] === "X" ? 10 : Number(isbn[i])) * (10 - i);
    return sum % 11 === 0;
  }
  return false;
}

function isbn10To13(value) {
  const isbn = cleanIsbn(value);
  if (!/^\d{9}[\dX]$/.test(isbn)) return "";
  const base = "978" + isbn.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < base.length; i++) sum += Number(base[i]) * (i % 2 ? 3 : 1);
  return base + String((10 - sum % 10) % 10);
}

function isbn13To10(value) {
  const isbn = cleanIsbn(value);
  if (!/^978\d{10}$/.test(isbn)) return "";
  const body = isbn.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(body[i]) * (10 - i);
  const check = (11 - sum % 11) % 11;
  return body + (check === 10 ? "X" : String(check));
}

function isbnVariants(value) {
  const isbn = cleanIsbn(value);
  if (!isbnChecksumValid(isbn)) return [];
  if (/^\d{9}[\dX]$/.test(isbn)) return [isbn, isbn10To13(isbn)].filter(Boolean);
  if (/^978\d{10}$/.test(isbn)) return [isbn, isbn13To10(isbn)].filter(Boolean);
  return [isbn];
}

function validBookIsbn(book) {
  return [book.isbn13, book.isbn, book.isbn10]
    .map(cleanIsbn)
    .find(value => /^(?:\d{13}|\d{9}[\dX])$/.test(value)) || "";
}

function bookHasValidIsbn(book) {
  return [book.isbn13, book.isbn, book.isbn10].some(value => isbnVariants(value).length > 0);
}

function matchingIsbn(candidateValues, book) {
  const expected = new Set([book.isbn13, book.isbn, book.isbn10].flatMap(isbnVariants));
  if (!expected.size) return false;
  const values = Array.isArray(candidateValues) ? candidateValues : [candidateValues];
  const found = values.flatMap(value => {
    const raw = String(value || "").toUpperCase();
    const matches = raw.match(/(?:97[89][0-9\s-]{10,18}|[0-9][0-9\s-]{8,14}[0-9X])/g);
    return (matches && matches.length ? matches : [raw]).flatMap(isbnVariants);
  });
  return found.some(value => expected.has(value));
}

function matchText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr-FR").replace(/[’']/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

let GENRE_ALIAS_OVERRIDES = {};
const GENRE_ALIAS_LOOKUP = new Map();
Object.entries(GENRE_CANONICAL_ALIASES).forEach(([canonical, aliases]) => {
  [canonical, ...aliases].forEach(value => GENRE_ALIAS_LOOKUP.set(matchText(value).replace(/\s+/g, ""), canonical));
});

GENRE_ALIAS_LOOKUP.set(matchText("France. Loi sur la séparation des Églises et de l'État").replace(/\s+/g, ""), "Loi sur la séparation des Églises et de l'État");

function canonicalGenreLabel(value) {
  const label = text(value).replace(/\s+/g, " ");
  const key = matchText(label).replace(/\s+/g, "");
  let canonical = GENRE_ALIAS_LOOKUP.get(key) || label;
  return GENRE_ALIAS_OVERRIDES[key] || GENRE_ALIAS_OVERRIDES[matchText(canonical).replace(/\s+/g, "")] || canonical;
}
function applyStoredGenreTaxonomy(metaRows) {
  const row = (metaRows || []).find(item => text(item[0]) === "__genre_taxonomy_v1");
  if (!row?.[1]) return false;
  try {
    const config = JSON.parse(String(row[1]));
    if (!config || config.version !== 1 || !Array.isArray(config.labels) || !config.parents || typeof config.parents !== "object") return false;
    const labels = [...new Set(config.labels.map(value => text(value)).filter(Boolean))];
    if (!labels.length) return false;
    TAXONOMY = labels;
    GENRE_PARENT_BY_CHILD = Object.fromEntries(Object.entries(config.parents).filter(([child,parent]) => labels.includes(child) && labels.includes(parent)));
    GENRE_ALIAS_OVERRIDES = config.aliases && typeof config.aliases === "object" ? config.aliases : {};
    return true;
  } catch {
    return false;
  }
}

function normalizeGenreLabels(values) {
  const result = [], seen = new Set();
  (Array.isArray(values) ? values : []).forEach(value => {
    const label = canonicalGenreLabel(value);
    const key = matchText(label);
    if (label && key && !seen.has(key)) { seen.add(key); result.push(label); }
  });
  return addGenreParents(result);
}

function matchSimilarity(a, b) {
  const x = matchText(a), y = matchText(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.92;
  const ax = new Set(x.split(" ").filter(t => t.length > 1));
  const by = new Set(y.split(" ").filter(t => t.length > 1));
  if (!ax.size || !by.size) return 0;
  let common = 0;
  ax.forEach(t => { if (by.has(t)) common++; });
  return 2 * common / (ax.size + by.size);
}

function strongRecordMatch(book, title, authors) {
  const titleScore = matchSimilarity(book.title, title);
  if (titleScore < 0.90) return false;
  if (!text(book.author)) return titleScore >= 0.97;
  const names = Array.isArray(authors) ? authors : String(authors || "").split(/[;,|]/);
  return names.some(name => matchSimilarity(book.author, name) >= 0.85);
}

function mapGenreSubject(value) {
  const subject = matchText(value);
  if (!subject) return [];
  const labels = new Set();
  const canonical = canonicalGenreLabel(value);
  const languageLabels = ["Français", "Anglais", "Espagnol", "Allemand", "Italien", "Japonais"];
  if (TAXONOMY.includes(canonical) && !languageLabels.includes(canonical)) labels.add(canonical);
  const has = pattern => pattern.test(subject);
  const nonFiction = has(/\bnon fiction(?:al)?\b/);
  const historicalFiction = has(/\bhistorical fiction\b|\bhistorical novels?\b|\broman historique\b/);
  const fictionLike = has(/\bfiction\b|\bnovels?\b|\bshort stor(?:y|ies)\b/);
  const juvenile = has(/\bjuvenile (?:fiction|nonfiction|literature)\b|\bchildren(?: s)? (?:books|literature|fiction|nonfiction)\b|\byoung adult\b|\byoung people\b|\badolescent fiction\b|\blitterature jeunesse\b|\bjeunesse\b/);

  if (juvenile) labels.add("Jeunesse");
  if (nonFiction) labels.add("Non-fiction");
  else if (fictionLike || historicalFiction) labels.add("Fiction");

  if (has(/\bmystery\b|\bmysteries\b|\bdetective\b|\bpolicier\b|\bpolar\b|\bcrime fiction\b|\bcrime novels?\b|\bpolice procedural\b/)) labels.add("Policier");
  if (has(/\bthriller\b|\bsuspense\b/)) labels.add("Thriller");
  if (has(/\bscience fiction\b|\bsci fi\b/)) labels.add("Science-fiction");
  if (has(/\bfantasy\b/)) labels.add("Fantasy");
  if (has(/\bfantastique\b|\bsupernatural fiction\b|\bparanormal fiction\b/)) labels.add("Fantastique");
  if (has(/\bhorror\b|\bhorreur\b/)) labels.add("Horreur");
  if (has(/\bromance\b|\bromantic fiction\b/) && !has(/\bromance languages?\b/)) labels.add("Romance");
  if (historicalFiction) labels.add("Roman historique");
  else if (has(/\bhistory\b|\bhistoire\b/)) labels.add("Histoire");
  if (has(/\bbiograph(?:y|ies)\b|\bautobiograph(?:y|ies)\b|\bmemoirs?\b|\bbiographie\b/)) labels.add("Biographie");
  if (has(/\bphilosophy\b|\bphilosophie\b/)) labels.add("Philosophie");
  if (has(/\bpsychology\b|\bpsychologie\b/)) labels.add("Psychologie");
  if (has(/\bpoetry\b|\bpoems?\b|\bpoesie\b/)) labels.add("Poésie");
  if (has(/\btheatre\b|\btheater\b|\bstage plays?\b|\bplays\b/)) labels.add("Théâtre");
  if (has(/\bcomic books?\b|\bcomics\b|\bgraphic novels?\b|\bbande dessinee\b/)) labels.add("Bande dessinée");
  if (has(/\bmanga\b/)) labels.add("Manga");

  const subgenre = ["Policier", "Thriller", "Science-fiction", "Fantasy", "Fantastique", "Horreur", "Romance", "Roman historique"].some(x => labels.has(x));
  if (subgenre && !nonFiction) labels.add("Fiction");
  const ordered = TAXONOMY.filter(label => labels.has(label));
  return normalizeGenreLabels([...ordered, ...[...labels].filter(label => !TAXONOMY.includes(label))]);
}

function mapGenreSubjects(values) {
  const found = new Set();
  (values || []).forEach(value => {
    (Array.isArray(value) ? value : [value]).forEach(item => {
      mapGenreSubject(item).forEach(label => found.add(label));
    });
  });
  const ordered = TAXONOMY.filter(label => found.has(label));
  return normalizeGenreLabels([...ordered, ...[...found].filter(label => !TAXONOMY.includes(label))]);
}

function mapGenreLanguages(values) {
  const aliases = [
    { label: "Français", keys: ["fr", "fre", "fra", "french", "frenchlanguage", "francais"] },
    { label: "Anglais", keys: ["en", "eng", "english", "englishlanguage", "anglais"] },
    { label: "Espagnol", keys: ["es", "spa", "spanish", "spanishlanguage", "espagnol"] },
    { label: "Allemand", keys: ["de", "ger", "deu", "german", "germanlanguage", "allemand"] },
    { label: "Italien", keys: ["it", "ita", "italian", "italianlanguage", "italien"] },
    { label: "Japonais", keys: ["ja", "jpn", "japanese", "japaneselanguage", "japonais"] }
  ];
  const found = new Set();
  (values || []).forEach(value => {
    (Array.isArray(value) ? value : [value]).forEach(item => {
      const raw = item && typeof item === "object" ? (item.code || item.key || item.name || item.value || "") : item;
      const key = matchText(raw).replace(/\s+/g, "");
      aliases.forEach(alias => { if (alias.keys.includes(key)) found.add(alias.label); });
    });
  });
  return normalizeGenreLabels([...found]);
}

function preserveCustomGenreLabels(existing, generated) {
  const known = new Set(TAXONOMY.map(matchText));
  const result = normalizeGenreLabels(generated);
  const seen = new Set(result.map(matchText));
  normalizeGenreLabels(existing).forEach(label => {
    const key = matchText(label);
    if (label && key && !known.has(key) && !seen.has(key)) {
      result.push(label);
      seen.add(key);
    }
  });
  return result;
}

function reclassifyGenreLabels(existing, subjects, languages) {
  const generated = [...new Set([...mapGenreSubjects(subjects), ...mapGenreLanguages(languages)])];
  return generated.length ? preserveCustomGenreLabels(existing, generated) : normalizeGenreLabels(existing);
}

function bestGenreRecord(matches) {
  if (!matches.length) return { matched: false, exactIsbn: false, subjects: [], originalLanguage: [] };
  const count = record => mapGenreSubjects(record.subjects || []).length;
  const exactWithTags = matches.filter(record => record.exactIsbn && count(record) > 0);
  const anyWithTags = matches.filter(record => count(record) > 0);
  const pool = exactWithTags.length ? exactWithTags : anyWithTags;
  const ranked = [...(pool.length ? pool : matches)].sort((a, b) =>
    count(b) - count(a) || (b.subjects || []).length - (a.subjects || []).length
  );
  const exactLanguageRecords = matches.filter(record => record.exactIsbn && record.originalLanguage?.length);
  const languageRecords = exactLanguageRecords.length
    ? exactLanguageRecords
    : matches.filter(record => record.originalLanguage?.length);
  const languageCodes = new Set(languageRecords.flatMap(record => record.originalLanguage));
  const best = ranked[0];
  return {
    matched: true,
    exactIsbn: !!best.exactIsbn,
    subjects: Array.isArray(best.subjects) ? best.subjects : [],
    originalLanguage: languageCodes.size === 1 ? [...languageCodes] : []
  };
}

async function googleRequest(method, path, body) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      if (!googleClientPromise) googleClientPromise = googleAuth.getClient();
      const client = await googleClientPromise;
      const response = await client.request({
        url: GOOGLE_API + path,
        method,
        data: body,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": USER_AGENT
        },
        timeout: 30000
      });
      return response.data || {};
    } catch (error) {
      const status = Number(error?.response?.status || error?.code || 0);
      lastError = Object.assign(
        new Error("Google Sheets : " + (status ? "HTTP " + status + " — " : "") + sanitizeError(error)),
        { status }
      );
      if (status === 401) {
        googleClientPromise = null;
        if (attempt < 4) continue;
      }
      if ([408, 429, 500, 502, 503, 504].includes(status) && attempt < 4) {
        const retryAfter = Number(error?.response?.headers?.["retry-after"]) * 1000;
        await sleep(retryAfter > 0 ? Math.min(retryAfter, 60000) : Math.min(30000, 1000 * (2 ** attempt)));
        continue;
      }
      if (!status && attempt < 4) {
        await sleep(Math.min(30000, 1000 * (2 ** attempt)));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError || new Error("Échec Google Sheets.");
}


function encodedRange(sheet, cells) {
  return encodeURIComponent("'" + sheet.replace(/'/g, "''") + "'!" + cells);
}

async function readSheetRange(sheet, cells) {
  const result = await googleRequest("GET", "/spreadsheets/" + SPREADSHEET_ID + "/values/" + encodedRange(sheet, cells));
  return result.values || [];
}

async function writeSheetBatch(data) {
  if (!data.length) return;
  await googleRequest("POST", "/spreadsheets/" + SPREADSHEET_ID + "/values:batchUpdate", {
    valueInputOption: "RAW",
    data
  });
}

async function writeSingleRange(sheet, cells, values) {
  await googleRequest("PUT", "/spreadsheets/" + SPREADSHEET_ID + "/values/" + encodedRange(sheet, cells) + "?valueInputOption=RAW", { values });
}

function isDailyGoogleBooksQuota(error) {
  const status = Number(error?.status || 0);
  const reason = String(error?.apiReason || "");
  const message = String(error?.apiMessage || error?.message || "");
  return [403, 429].includes(status) &&
    (/queries\s+per\s+day|daily\s+quota|quota.*per\s+day|per\s+day.*quota/i.test(message) ||
     /dailyLimitExceeded|quotaExceededDaily/i.test(reason));
}

async function fetchExternal(url, label, headers = {}) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    let response;
    try {
      response = await fetch(url, {
        headers: {
          Accept: "application/json, application/xml, text/xml;q=0.9",
          "User-Agent": USER_AGENT,
          ...headers
        },
        signal: AbortSignal.timeout(15000)
      });
    } catch (error) {
      lastError = new Error(label + " : réseau ou délai dépassé (" + (error.name || "erreur") + ")");
      if (attempt < 3) { await sleep(1000 * (2 ** attempt)); continue; }
      throw lastError;
    }
    if (response.ok) return response;
    let detail = "", apiReason = "", apiMessage = "";
    try {
      const payload = JSON.parse(await response.text());
      const apiError = payload?.error || {};
      const reasons = Array.isArray(apiError.errors) ? [...new Set(apiError.errors.map(item=>String(item?.reason||"")).filter(Boolean))] : [];
      apiReason = reasons.join(", ");
      apiMessage = String(apiError.message || "");
      detail = [apiReason, apiMessage].filter(Boolean).join(" — ");
    } catch { /* Certains services renvoient un corps non JSON. */ }
    lastError = Object.assign(
      new Error(label + " : HTTP " + response.status + (detail ? " — " + detail : "")),
      {status:response.status,apiReason,apiMessage}
    );
    if (label === "Google Books" && isDailyGoogleBooksQuota(lastError)) throw lastError;
    if ([429, 500, 502, 503, 504].includes(response.status) && attempt < 3) {
      const retryAfter = Number(response.headers.get("retry-after")) * 1000;
      await sleep(retryAfter > 0 ? Math.min(retryAfter, 60000) : 1000 * (2 ** attempt));
      continue;
    }
    throw lastError;
  }
  throw lastError || new Error(label + " : échec réseau.");
}

async function fetchGoogleBooksRequest(query, makeUrl) {
  if (!GOOGLE_BOOKS_API_KEYS.length) throw new Error("Google Books : aucune clé API disponible.");
  if (googleBooksDisabledReason) {
    throw new Error("Google Books désactivé pour cette exécution : " + googleBooksDisabledReason + ".");
  }
  let lastError;
  for (let offset = 0; offset < GOOGLE_BOOKS_API_KEYS.length; offset++) {
    const index = (googleBooksKeyIndex + offset) % GOOGLE_BOOKS_API_KEYS.length;
    if (googleBooksDailyQuotaKeys.has(index)) continue;
    try {
      const response = await fetchExternal(makeUrl(query, GOOGLE_BOOKS_API_KEYS[index]), "Google Books");
      googleBooksKeyIndex = index;
      return response;
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || 0);
      log("Google Books : clé " + (offset + 1) + "/" + GOOGLE_BOOKS_API_KEYS.length + " — " + sanitizeError(error));
      if (isDailyGoogleBooksQuota(error)) {
        googleBooksDailyQuotaKeys.add(index);
        if (googleBooksDailyQuotaKeys.size === GOOGLE_BOOKS_API_KEYS.length) {
          googleBooksDisabledReason = "quota journalier épuisé sur les " + GOOGLE_BOOKS_API_KEYS.length + " clés API";
          log("Google Books : " + googleBooksDisabledReason + ". Source désactivée jusqu'à la fin de cette exécution ; BnF et Open Library continuent.");
          throw new Error("Google Books : quota journalier épuisé sur toutes les clés API.");
        }
        log("Google Books : quota journalier épuisé pour cette clé ; essai de la suivante.");
        continue;
      }
      if (![403, 429].includes(status) || offset === GOOGLE_BOOKS_API_KEYS.length - 1) throw error;
      log("Google Books : essai de la clé suivante.");
    }
  }
  throw lastError || new Error("Google Books : échec de toutes les clés API disponibles.");
}

async function fetchGoogleBooks(book) {
  const isbn = validBookIsbn(book);
  const hasIsbn = bookHasValidIsbn(book);
  const query = isbn
    ? "isbn:" + isbn
    : 'intitle:"' + String(book.title || "").replace(/"/g, " ") + '"' + (book.author ? ' inauthor:"' + String(book.author).replace(/"/g, " ") + '"' : "");
  const makeUrl = (q, key) => {
    const url = new URL("https://www.googleapis.com/books/v1/volumes");
    url.searchParams.set("q", q);
    url.searchParams.set("maxResults", "8");
    url.searchParams.set("printType", "books");
    url.searchParams.set("key", key);
    return url.toString();
  };
  let response = await fetchGoogleBooksRequest(query, makeUrl);
  let data;
  try { data = await response.json(); } catch { throw new Error("Google Books : réponse JSON invalide"); }
  const makeMatches = (items, allowTitleMatch = false) => (items || []).map(item => {
    const volume = item.volumeInfo || {};
    const exactIsbn = hasIsbn && matchingIsbn((volume.industryIdentifiers || []).map(entry => entry.identifier), book);
    const titleMatch = strongRecordMatch(book, volume.title, volume.authors || []);
    const accepted = hasIsbn ? (exactIsbn || (allowTitleMatch && titleMatch)) : titleMatch;
    return accepted ? { exactIsbn, subjects: volume.categories || [], language: volume.language ? [volume.language] : [] } : null;
  }).filter(Boolean);
  let matches = makeMatches(data.items, false);
  if (hasIsbn && !matches.some(record => mapGenreSubjects(record.subjects).length)) {
    response = await fetchGoogleBooksRequest('intitle:"' + String(book.title || "").replace(/"/g, " ") + '"' + (book.author ? ' inauthor:"' + String(book.author).replace(/"/g, " ") + '"' : ""), makeUrl);
    data = await response.json();
    matches = matches.concat(makeMatches(data.items, true));
  }
  const result = bestGenreRecord(matches);
  if (!result.exactIsbn && hasIsbn) result.language = [];
  return { success: true, ...result };
}

async function throttleOpenLibrary() {
  const wait = Math.max(0, nextOpenLibraryAt - Date.now());
  if (wait) await sleep(wait);
  nextOpenLibraryAt = Date.now() + 1200;
}

async function fetchOpenLibrary(book) {
  if (!OPENLIBRARY_CONTACT_EMAIL) throw new Error("Open Library : renseigner OPENLIBRARY_CONTACT_EMAIL pour activer cette source.");
  const isbn = validBookIsbn(book);
  const url = new URL("https://openlibrary.org/search.json");
  if (isbn) url.searchParams.set("isbn", isbn);
  else {
    url.searchParams.set("title", book.title || "");
    if (book.author) url.searchParams.set("author", book.author);
  }
  url.searchParams.set("fields", "key,title,author_name,isbn,subject,language");
  url.searchParams.set("limit", "8");
  const perform = async () => {
    await throttleOpenLibrary();
    const response = await fetchExternal(url.toString(), "Open Library", {
      "User-Agent": "Reliure (" + OPENLIBRARY_CONTACT_EMAIL + ")"
    });
    return response.json();
  };
  let data = await perform();
  const hasIsbn = bookHasValidIsbn(book);
  const makeMatches = (docs, allowTitleMatch = false) => (docs || []).map(doc => {
    const exactIsbn = hasIsbn && matchingIsbn(doc.isbn || [], book);
    const titleMatch = strongRecordMatch(book, doc.title, doc.author_name || []);
    const accepted = hasIsbn ? (exactIsbn || (allowTitleMatch && titleMatch)) : titleMatch;
    return accepted ? { exactIsbn, subjects: doc.subject || [], language: doc.language || [] } : null;
  }).filter(Boolean);
  let matches = makeMatches(data.docs, false);
  if (hasIsbn && !matches.some(record => mapGenreSubjects(record.subjects).length)) {
    url.searchParams.delete("isbn");
    url.searchParams.set("title", book.title || "");
    if (book.author) url.searchParams.set("author", book.author);
    data = await perform();
    matches = matches.concat(makeMatches(data.docs, true));
  }
  const result = bestGenreRecord(matches);
  if (!result.exactIsbn && hasIsbn) result.language = [];
  return { success: true, ...result };
}

function decodeXml(value) {
  return String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/<[^>]+>/g, "").trim();
}

function xmlValues(node, name) {
  const regex = new RegExp("<(?:[A-Za-z0-9_.-]+:)?" + name + "\\b[^>]*>([\\s\\S]*?)</(?:[A-Za-z0-9_.-]+:)?" + name + "\\s*>", "gi");
  return Array.from(node.matchAll(regex), match => decodeXml(match[1])).filter(Boolean);
}

function parseUnimarcDataFields(record) {
  const fields = [];
  const fieldRegex = /<(?:[A-Za-z0-9_.-]+:)?datafield\b([^>]*)>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?datafield\s*>/gi;
  const parseAttributes = raw => Object.fromEntries(
    Array.from(raw.matchAll(/([A-Za-z0-9_-]+)\s*=\s*["']([^"']*)["']/g), match => [match[1].toLowerCase(), decodeXml(match[2])])
  );
  for (const match of record.matchAll(fieldRegex)) {
    const attrs = parseAttributes(match[1]);
    const subfields = Array.from(match[2].matchAll(/<(?:[A-Za-z0-9_.-]+:)?subfield\b([^>]*)>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?subfield\s*>/gi), subfield => {
      const subAttrs = parseAttributes(subfield[1]);
      return { code: subAttrs.code || "", value: decodeXml(subfield[2]) };
    }).filter(item => item.code && item.value);
    fields.push({ tag: attrs.tag || "", indicator1: attrs.ind1 || "", subfields });
  }
  return fields;
}

function unimarcOriginalLanguage(fields) {
  const originalCodes = new Set();
  for (const field of fields.filter(item => item.tag === "101")) {
    const code = field.indicator1 === "0" ? "a" :
      (field.indicator1 === "1" || field.indicator1 === "2" ? "c" : "");
    if (!code) continue;
    field.subfields.filter(item => item.code === code).forEach(item => {
      const value = item.value.trim().toLowerCase();
      if (/^[a-z]{2,3}$/.test(value)) originalCodes.add(value);
    });
  }
  return originalCodes.size === 1 ? [...originalCodes] : [];
}

async function throttleBnf() {
  const wait = Math.max(0, nextBnfAt - Date.now());
  if (wait) await sleep(wait);
  nextBnfAt = Date.now() + 900;
}

async function fetchBnf(book) {
  await throttleBnf();
  const safe = value => String(value || "").replace(/"/g, " ").replace(/\s+/g, " ").trim();
  let query = '(bib.title adj "' + safe(book.title) + '")';
  if (book.author) query += ' and (bib.author all "' + safe(book.author) + '")';
  const params = new URLSearchParams({
    version: "1.2",
    operation: "searchRetrieve",
    query,
    recordSchema: "unimarcXchange",
    maximumRecords: "8",
    startRecord: "1"
  });
  const response = await fetchExternal("https://catalogue.bnf.fr/api/SRU?" + params.toString(), "BnF", {
    Accept: "application/xml, text/xml;q=0.9"
  });
  const xml = await response.text();
  if (/<(?:[A-Za-z0-9_.-]+:)?parsererror\b/i.test(xml)) throw new Error("BnF : réponse XML illisible");
  const records = Array.from(xml.matchAll(/<(?:[A-Za-z0-9_.-]+:)?recordData\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?recordData\s*>/gi), match => match[1]);
  const hasIsbn = bookHasValidIsbn(book);
  const matches = records.map(record => {
    const fields = parseUnimarcDataFields(record);
    const values = (tags, codes) => fields
      .filter(field => tags.includes(field.tag))
      .flatMap(field => field.subfields.filter(item => codes.includes(item.code)).map(item => item.value));
    const titles = values(["200"], ["a"]);
    const authors = fields.filter(field => ["700","701","702","710","711","712"].includes(field.tag))
      .map(field => field.subfields.filter(item => ["a","b"].includes(item.code)).map(item => item.value).join(" "))
      .filter(Boolean);
    authors.push(...values(["200"], ["f"]));
    const identifiers = values(["010","073"], ["a","z"]);
    const hasIdentifier = identifiers.some(value => /(?:97[89][0-9\s-]{10,18}|[0-9][0-9\s-]{8,14}[0-9X])/i.test(String(value || "")));
    const exactIsbn = hasIsbn && hasIdentifier && matchingIsbn(identifiers, book);
    const isbnConflict = hasIsbn && hasIdentifier && !exactIsbn;
    const titleMatch = strongRecordMatch(book, titles[0] || "", authors);
    const accepted = exactIsbn || (!isbnConflict && titleMatch);
    const subjects = fields.filter(field => ["606","608","610"].includes(field.tag))
      .map(field => field.subfields.map(item => item.value).join(" — ")).filter(Boolean);
    return accepted ? { exactIsbn, subjects, originalLanguage: unimarcOriginalLanguage(fields) } : null;
  }).filter(Boolean);
  return { success: true, ...bestGenreRecord(matches) };
}

async function lookupBook(book) {
  const tasks = [];
  if (GOOGLE_BOOKS_API_KEYS.length && !googleBooksDisabledReason) tasks.push(fetchGoogleBooks(book));
  tasks.push(fetchBnf(book));
  if (INCLUDE_OPEN_LIBRARY) tasks.push(fetchOpenLibrary(book));
  const outcomes = await Promise.all(tasks.map(async task => {
    try { return await task; }
    catch (error) { return { success: false, error: sanitizeError(error), matched: false, exactIsbn: false, subjects: [], language: [] }; }
  }));
  const matched = outcomes.filter(item => item.success && item.matched);
  const tagged = matched.map(item => ({ ...item, mapped: mapGenreSubjects(item.subjects || []) })).filter(item => item.mapped.length);
  const exactTagged = tagged.filter(item => item.exactIsbn);
  const choices = exactTagged.length ? exactTagged : tagged;
  const subjectChoice = [...choices].sort((a, b) =>
    b.mapped.length - a.mapped.length || (b.subjects || []).length - (a.subjects || []).length
  )[0] || matched.find(item => item.exactIsbn) || matched[0] || null;
  const originalLanguageChoice = matched.find(item => Array.isArray(item.originalLanguage) && item.originalLanguage.length === 1);
  const languages = originalLanguageChoice ? originalLanguageChoice.originalLanguage : [];
  return {
    subjects: subjectChoice ? subjectChoice.subjects || [] : [],
    languages,
    successfulSources: matched.length,
    availableSources: outcomes.filter(item => item.success).length,
    errors: outcomes.filter(item => item.error).map(item => item.error)
  };
}

function sanitizeError(error) {
  const message = String(error?.message || error || "erreur inconnue");
  return message.replace(/https?:\/\/\S+/g, "[URL masquée]").slice(0, 240);
}

function sourceRowToBook(row, sheetName, index) {
  const r = [...row];
  while (r.length < 42) r.push("");
  const rowNumber = index + 2;
  const sourceAuthor = text(r[0]);
  const sourceTitle = text(r[1]);
  const author = text(r[18]) || text(r[4]) || sourceAuthor;
  const title = text(r[17]) || text(r[5]) || sourceTitle;
  if (!author && !title) return null;
  const genreSource = text(r[22]) || text(r[7]);
  const rawGenreParts = genreSource.split(/[,;]/).map(value => value.trim()).filter(Boolean);
  const genre = text(r[20]) || text(r[3]) || rawGenreParts[0] || "";
  const genreParts = normalizeGenreLabels([genre, ...rawGenreParts]);
  const isbn = text(r[23]) || text(r[8]) || text(r[25]) || text(r[24]);
  const prefix = sheetName === "Bibliothèque" ? "bib-" : "tri-";
  const storedId = text(r[16]);
  return {
    id: storedId || prefix + rowNumber,
    hasPersistentId: !!storedId,
    rowNumber,
    sourceSheet: sheetName,
    title,
    author,
    genre,
    genres: genreParts.length ? genreParts : (genre ? [genre] : []),
    genreSource,
    year: text(r[21]) || text(r[6]),
    isbn,
    isbn10: text(r[24]) || (isbn.length === 10 ? isbn : ""),
    isbn13: text(r[25]) || (isbn.length === 13 ? isbn : ""),
    genreScanDone: text(r[41]).toUpperCase() === "TRUE" || text(r[41]) === "1"
  };
}

function queueInStableOrder(books, checkpoint) {
  const byId = new Map(books.map(book => [String(book.id), book]));
  if (byId.size !== books.length) throw new Error("Identifiants Reliure en double dans Google Sheets. Aucun classement n’a été écrit.");
  const currentIds = books.map(book => String(book.id));
  const storedIds = Array.isArray(checkpoint?.queueIds) ? checkpoint.queueIds.map(String) : [];
  const result = [];
  const seen = new Set();
  storedIds.forEach(id => {
    if (byId.has(id) && !seen.has(id)) { seen.add(id); result.push(id); }
  });
  currentIds.forEach(id => {
    if (!seen.has(id)) { seen.add(id); result.push(id); }
  });
  return { ids: result, byId };
}

function makeCheckpoint(queueIds, sources, previous = null) {
  return {
    version: 4,
    runId: "github-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
    revision: Number(previous?.revision) || 0,
    queueIds,
    processedIds: Array.isArray(previous?.processedIds) ? previous.processedIds.map(String) : [],
    processedCount: 0,
    total: queueIds.length,
    pendingUpdates: Array.isArray(previous?.pendingUpdates) ? previous.pendingUpdates : [],
    failedIds: Array.isArray(previous?.failedIds) ? previous.failedIds.map(String) : [],
    lastErrors: Array.isArray(previous?.lastErrors) ? previous.lastErrors.slice(-100) : [],
    stats: previous?.stats || { processed: 0, updated: 0, unchanged: 0, errors: 0, notFound: 0 },
    sources,
    execution: "github",
    status: "running",
    updatedAt: new Date().toISOString()
  };
}

function getMetaRow(metaRows) {
  const index = metaRows.findIndex(row => text(row[0]) === CHECKPOINT_KEY);
  return index >= 0 ? index + 1 : metaRows.length + 1;
}

function splitCheckpointPayload(serialized) {
  const chunks = [];
  for (let offset = 0; offset < serialized.length;) {
    let end = Math.min(offset + CHECKPOINT_CHUNK_SIZE, serialized.length);
    const lastCode = serialized.charCodeAt(end - 1);
    if (end < serialized.length && lastCode >= 0xD800 && lastCode <= 0xDBFF) end--;
    chunks.push(serialized.slice(offset, end));
    offset = end;
  }
  return chunks.length ? chunks : [""];
}

async function writeCheckpoint(metaRow, checkpoint, metaRows, status = "running") {
  checkpoint.version = 4;
  checkpoint.execution = "github";
  checkpoint.status = status;
  checkpoint.cloudSyncError = "";
  checkpoint.cloudSyncedAt = new Date().toISOString();
  checkpoint.processedCount = checkpoint.processedIds.length;
  checkpoint.total = checkpoint.queueIds.length;
  checkpoint.revision = (Number(checkpoint.revision) || 0) + 1;
  checkpoint.updatedAt = new Date().toISOString();
  const serialized = JSON.stringify(checkpoint);
  const chunks = splitCheckpointPayload(serialized);
  const staleKeys = new Set(metaRows.map(row => text(row[0])).filter(key => key.startsWith(CHECKPOINT_PART_PREFIX)));
  const writes = [];
  const upsert = (key, value, fallbackRow) => {
    const index = metaRows.findIndex(row => text(row[0]) === key);
    const rowNumber = index >= 0 ? index + 1 : fallbackRow();
    writes.push({range:"'"+META_SHEET.replace(/'/g,"''")+"'!A"+rowNumber+":B"+rowNumber,values:[[key,value]]});
    if (index >= 0) metaRows[index] = [key,value];
    else metaRows.push([key,value]);
  };
  upsert(CHECKPOINT_KEY, chunks[0], () => metaRow);
  let nextNewRow = metaRows.length + 1;
  for (let index=1; index<chunks.length; index++) {
    const key=CHECKPOINT_PART_PREFIX+index;
    staleKeys.delete(key);
    upsert(key,chunks[index],()=>nextNewRow++);
  }
  for (const key of staleKeys) upsert(key,"",()=>nextNewRow++);
  await writeSheetBatch(writes);
}

function bookValueUpdates(book, genres, markScanned = false) {
  const primary = genres[0] || "";
  const genreSource = genres.join(", ");
  const updates = [];
  if (!book.hasPersistentId) {
    updates.push({ range: "'" + book.sourceSheet + "'!Q" + book.rowNumber, values: [[book.id]] });
  }
  if (JSON.stringify(book.genres || []) !== JSON.stringify(genres) ||
      String(book.genre || "") !== primary || String(book.genreSource || "") !== genreSource) {
    updates.push({ range: "'" + book.sourceSheet + "'!D" + book.rowNumber, values: [[primary]] });
    updates.push({ range: "'" + book.sourceSheet + "'!U" + book.rowNumber, values: [[primary]] });
    updates.push({ range: "'" + book.sourceSheet + "'!W" + book.rowNumber, values: [[genreSource]] });
  }
  if (markScanned) updates.push({ range: "'" + book.sourceSheet + "'!AP" + book.rowNumber, values: [["TRUE"]] });
  return updates;
}

async function ensureGenreScanMarkerColumns() {
  const info = await googleRequest("GET", "/spreadsheets/" + SPREADSHEET_ID + "?fields=sheets.properties(sheetId,title,gridProperties.columnCount)");
  const properties = Object.fromEntries((info.sheets || []).map(item => [item.properties?.title, item.properties || {}]));
  const names = ["Bibliothèque", "A TRIER"];
  const columnRequests = [];
  for (const name of names) {
    const sheet = properties[name];
    if (sheet?.sheetId === undefined) throw new Error("Onglet « " + name + " » introuvable pour installer le marqueur de scan des genres.");
    if ((Number(sheet.gridProperties?.columnCount) || 0) < 42) {
      columnRequests.push({updateSheetProperties:{properties:{sheetId:sheet.sheetId,gridProperties:{columnCount:42}},fields:"gridProperties.columnCount"}});
    }
  }
  if (columnRequests.length) await googleRequest("POST", "/spreadsheets/" + SPREADSHEET_ID + ":batchUpdate", {requests:columnRequests});
  const hideRequests = [];
  for (const name of names) {
    const sheet = properties[name];
    const headerRows = await readSheetRange(name, "AP1:AP2");
    const header = text(headerRows[0]?.[0]);
    if (header && header !== "Scan genres effectué") {
      throw new Error("La colonne AP de « " + name + " » est déjà utilisée par « " + header + " ». Aucun marqueur n’a été écrit.");
    }
    if (!header) {
      const existing = await readSheetRange(name, "AP2:AP");
      if (existing.some(row => row.some(value => text(value)))) {
        throw new Error("La colonne AP de « " + name + " » contient déjà des données sans en-tête. Aucun marqueur n’a été écrit.");
      }
      await writeSingleRange(name, "AP1", [["Scan genres effectué"]]);
    }
    hideRequests.push({updateDimensionProperties:{range:{sheetId:sheet.sheetId,dimension:"COLUMNS",startIndex:41,endIndex:42},properties:{hiddenByUser:true},fields:"hiddenByUser"}});
  }
  await googleRequest("POST", "/spreadsheets/" + SPREADSHEET_ID + ":batchUpdate", {requests:hideRequests});
}

async function readCatalogue() {
  await ensureGenreScanMarkerColumns();
  const [mainRows, triRows, metaRows] = await Promise.all([
    readSheetRange("Bibliothèque", "A2:AP"),
    readSheetRange("A TRIER", "A2:AP"),
    readSheetRange(META_SHEET, "A1:B")
  ]);
  if (!metaRows.length || text(metaRows[0][0]) !== "Clé") {
    throw new Error("L’onglet technique « " + META_SHEET + " » est absent ou invalide. Ouvrir Reliure et reconnecter Google Sheets avant de lancer le scan serveur.");
  }
  applyStoredGenreTaxonomy(metaRows);
  const books = [
    ...mainRows.map((row, index) => sourceRowToBook(row, "Bibliothèque", index)).filter(Boolean),
    ...triRows.map((row, index) => sourceRowToBook(row, "A TRIER", index)).filter(Boolean)
  ];
  return { books, metaRows };
}

async function runSelfTests() {
  const checkpointSample = JSON.stringify({value:"x".repeat(39999)+"📚"+"y".repeat(40010)});
  const checkpointChunks = splitCheckpointPayload(checkpointSample);
  assert.equal(checkpointChunks.join(""), checkpointSample);
  assert.ok(checkpointChunks.every(chunk => chunk.length <= CHECKPOINT_CHUNK_SIZE));
  assert.deepEqual(mapGenreSubjects(["Fiction / Romance / General"]), ["Fiction", "Romance"]);
  assert.deepEqual(mapGenreSubjects(["Drama"]), []);
  assert.deepEqual(mapGenreSubjects(["Comics"]), ["Bande dessinée"]);
  assert.deepEqual(mapGenreSubjects(["Historical novels"]), ["Fiction", "Roman historique"]);
  assert.deepEqual(normalizeGenreLabels(["Youth", "Jeunesse", "Children", "Enfant"]), ["Jeunesse"]);
  assert.deepEqual(normalizeGenreLabels(["History", "Histoire"]), ["Histoire"]);
  assert.deepEqual(normalizeGenreLabels(["1939-1945"]), ["1939–1945", "Histoire"]);
  const savedTaxonomy = {version:1,labels:["Histoire personnalisée","Période"],parents:{"Période":"Histoire personnalisée"},aliases:{"histoire":"Histoire personnalisée"}};
  assert.equal(applyStoredGenreTaxonomy([["Clé","Données"],["__genre_taxonomy_v1",JSON.stringify(savedTaxonomy)]]), true);
  assert.deepEqual(normalizeGenreLabels(["Période"]), ["Période","Histoire personnalisée"]);
  assert.deepEqual(mapGenreSubjects(["History"]), ["Histoire personnalisée"]);
  TAXONOMY = ["Fiction","Jeunesse","Non-fiction","Policier","Thriller","Science-fiction","Fantasy","Fantastique","Horreur","Romance","Roman historique","Histoire","Biographie","Philosophie","Psychologie","Poésie","Théâtre","Bande dessinée","Manga","Français","Anglais","Espagnol","Allemand","Italien","Japonais","Contes et légendes","Environnement","Société","Géographie","Peuples et cultures","Sciences","Religion","Formes littéraires","Personnages","nouvelles","1800–1815","1939–1945","Guerres napoléoniennes","Guerre mondiale","Persécutions nazies","Loi sur la séparation des Églises et de l'État","Légende arthurienne","Folklore","Littérature populaire","Littérature populaire bretonne","Contes","Politique environnementale","Protection de l'environnement","Écologie humaine","Relations hommes-femmes","Relations parents-enfants","Criminalité","Terrorisme","Handicap","Éducation","Patriotisme","Droite religieuse","Sciences sociales","France","Égypte","Américain","Bretons","Littérature néerlandaise","Littérature française","Littérature française hors de France","Géologie","Civilisation japonaise","Dieu","Adoration et amour","Culte et amour","Correspondance","Livrets","Collections littéraires","Opéras","Aloysius","Lliane","Pendergast"];
  GENRE_PARENT_BY_CHILD = {"nouvelles":"Fiction","1800–1815":"Histoire","1939–1945":"Histoire","Guerres napoléoniennes":"Histoire","Guerre mondiale":"Histoire","Persécutions nazies":"Histoire","Loi sur la séparation des Églises et de l'État":"Histoire","Légende arthurienne":"Contes et légendes","Folklore":"Contes et légendes","Littérature populaire":"Contes et légendes","Littérature populaire bretonne":"Contes et légendes","Contes":"Contes et légendes","Politique environnementale":"Environnement","Protection de l'environnement":"Environnement","Écologie humaine":"Environnement","Relations hommes-femmes":"Société","Relations parents-enfants":"Société","Criminalité":"Société","Terrorisme":"Société","Handicap":"Société","Éducation":"Société","Patriotisme":"Société","Droite religieuse":"Société","Sciences sociales":"Société","France":"Géographie","Égypte":"Géographie","Américain":"Peuples et cultures","Bretons":"Peuples et cultures","Littérature néerlandaise":"Peuples et cultures","Littérature française":"Peuples et cultures","Littérature française hors de France":"Peuples et cultures","Géologie":"Sciences","Civilisation japonaise":"Sciences","Dieu":"Religion","Adoration et amour":"Religion","Culte et amour":"Religion","Correspondance":"Formes littéraires","Livrets":"Formes littéraires","Collections littéraires":"Formes littéraires","Opéras":"Formes littéraires","Aloysius":"Personnages","Lliane":"Personnages","Pendergast":"Personnages"};
  GENRE_ALIAS_OVERRIDES = {};
  assert.deepEqual(mapGenreSubjects(["Arthurian romances"]), ["Contes et légendes", "Légende arthurienne"]);
  assert.deepEqual(mapGenreSubjects(["1800 1815", "Napoleonic wars", "Guerre mondiale"]), ["Histoire", "1800–1815", "Guerres napoléoniennes", "Guerre mondiale"]);
  assert.deepEqual(normalizeGenreLabels(["nouvelles"]), ["nouvelles", "Fiction"]);
  assert.deepEqual(mapGenreSubjects(["France. Loi sur la séparation des Églises et de l'État"]), ["Histoire", "Loi sur la séparation des Églises et de l'État"]);
  assert.deepEqual(mapGenreSubjects(["French"]), []);
  assert.deepEqual(mapGenreSubjects(["Youth", "Children", "Enfant", "History", "Histoire"]), ["Jeunesse", "Histoire"]);
  assert.deepEqual(preserveCustomGenreLabels(["Youth", "Enfant", "Chronique familiale"], ["Histoire"]), ["Histoire", "Chronique familiale"]);
  assert.deepEqual(reclassifyGenreLabels(["Fantasy", "Chronique familiale"], [], []), ["Fantasy", "Chronique familiale"]);
  assert.deepEqual(reclassifyGenreLabels(["Fantasy", "Chronique familiale"], ["History"], []), ["Histoire", "Chronique familiale"]);
  const aliasRow = Array(41).fill("");
  aliasRow[0] = "Auteur"; aliasRow[1] = "Titre"; aliasRow[16] = "alias-test-id"; aliasRow[20] = "Youth"; aliasRow[22] = "Jeunesse, Enfant";
  const aliasBook = sourceRowToBook(aliasRow, "Bibliothèque", 0);
  assert.deepEqual(aliasBook.genres, ["Jeunesse"]);
  assert.equal(aliasBook.genre, "Youth");
  assert.deepEqual(bookValueUpdates(aliasBook, aliasBook.genres).map(item => item.range), ["'Bibliothèque'!D2", "'Bibliothèque'!U2", "'Bibliothèque'!W2"]);
  assert.equal(aliasBook.genreScanDone,false);
  const markerRow = Array(42).fill("");
  markerRow[0]="Auteur";markerRow[1]="Titre";markerRow[16]="marker-test-id";markerRow[41]="TRUE";
  const markedBook=sourceRowToBook(markerRow,"Bibliothèque",1);
  assert.equal(markedBook.genreScanDone,true);
  assert.deepEqual(bookValueUpdates(markedBook,markedBook.genres,true).map(item=>item.range),["'Bibliothèque'!AP3"]);
  assert.deepEqual(mapGenreSubjects(["English literature", "Japanese language"]), []);
  assert.deepEqual(mapGenreLanguages(["eng", "jpn"]), ["Anglais", "Japonais"]);
  assert.deepEqual(preserveCustomGenreLabels(["Fantasy", "Chronique familiale", "Anglais"], ["Policier"]), ["Policier", "Chronique familiale"]);
  assert.deepEqual(bestGenreRecord([{ exactIsbn: true, subjects: ["Fiction"], language: ["spa"] }]).originalLanguage, []);
  assert.deepEqual(bestGenreRecord([{ exactIsbn: true, subjects: ["Fiction"], language: ["fre"], originalLanguage: ["eng"] }]).originalLanguage, ["eng"]);
  assert.deepEqual(bestGenreRecord([
    { exactIsbn: true, subjects: ["Fiction"], originalLanguage: ["eng"] },
    { exactIsbn: true, subjects: ["Fiction"], originalLanguage: ["spa"] }
  ]).originalLanguage, []);
  const translatedRecord = parseUnimarcDataFields('<datafield tag="101" ind1="1" ind2=" "><subfield code="a">fre</subfield><subfield code="c">eng</subfield></datafield>');
  assert.deepEqual(unimarcOriginalLanguage(translatedRecord), ["eng"]);
  const originalRecord = parseUnimarcDataFields('<datafield tag="101" ind1="0" ind2=" "><subfield code="a">eng</subfield></datafield>');
  assert.deepEqual(unimarcOriginalLanguage(originalRecord), ["eng"]);
  const ambiguousRecord = parseUnimarcDataFields('<datafield tag="101" ind1="0" ind2=" "><subfield code="a">fre</subfield><subfield code="a">eng</subfield></datafield>');
  assert.deepEqual(unimarcOriginalLanguage(ambiguousRecord), []);
  assert.equal(isbnChecksumValid("9781604594119"), true);
  assert.equal(isDailyGoogleBooksQuota({
    status: 429,
    apiReason: "rateLimitExceeded",
    apiMessage: "Quota exceeded for quota metric 'Queries' and limit 'Queries per day'."
  }), true);
  assert.equal(isDailyGoogleBooksQuota({
    status: 429,
    apiReason: "rateLimitExceeded",
    apiMessage: "User rate limit exceeded."
  }), false);
  assert.equal(matchingIsbn(["160459411X"], { isbn: "9781604594119" }), true);
  assert.equal(strongRecordMatch({ title: "Jane Eyre", author: "Charlotte Brontë" }, "Jane Eyre", ["Charlotte Bronte"]), true);
  assert.equal(strongRecordMatch({ title: "Jane Eyre", author: "Charlotte Brontë" }, "Jane Eyre and Other Stories", ["Someone Else"]), false);
  log("Auto-tests réussis : taxonomie, langues, ISBN et correspondances.");
}

async function appendSummary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown + "\n", "utf8");
}

async function main() {
  if (!SPREADSHEET_ID) throw new Error("SPREADSHEET_ID absent.");
  if (!Number.isInteger(START_POSITION) || START_POSITION < 0) throw new Error("START_POSITION doit être 0 ou un numéro de livre positif.");
  if (!Number.isInteger(MAX_BOOKS) || MAX_BOOKS < 0) throw new Error("MAX_BOOKS doit être 0 ou un entier positif.");
  if (INCLUDE_OPEN_LIBRARY && !OPENLIBRARY_CONTACT_EMAIL) throw new Error("Renseigner OPENLIBRARY_CONTACT_EMAIL pour activer Open Library.");
  if (DRY_RUN) log("Mode simulation : aucune écriture Google Sheets ne sera effectuée.");

  const startedAt = Date.now();
  const { books: allBooks, metaRows } = await readCatalogue();
  if (!allBooks.length) throw new Error("Aucun livre trouvé dans les deux onglets.");
  const allBooksById = new Map(allBooks.map(book => [String(book.id), book]));
  let previous = null;
  const storedRow = metaRows.find(row => text(row[0]) === CHECKPOINT_KEY);
  if (storedRow?.[1]) {
    try {
      const parts = metaRows
        .map(row => ({key:text(row[0]),value:row[1]==null?"":String(row[1])}))
        .map(item => ({...item,match:item.key.match(/^__genre_scan_checkpoint_v4_part_(\d+)$/)}))
        .filter(item => item.match && item.value !== "")
        .sort((a,b)=>Number(a.match[1])-Number(b.match[1]));
      const serialized = String(storedRow[1]) + parts.map(item=>item.value).join("");
      const parsed = JSON.parse(serialized);
      if (parsed && parsed.version === 4 && Array.isArray(parsed.queueIds) && Array.isArray(parsed.processedIds)) previous = parsed;
    } catch { /* Point illisible : démarrer sans lui. */ }
  }

  const sources = {
    googleBooks: GOOGLE_BOOKS_API_KEYS.length > 0,
    openLibrary: INCLUDE_OPEN_LIBRARY,
    bnf: true
  };
  if (!DRY_RUN && previous?.pendingUpdates?.length) {
    log("Application des modifications laissées en attente par le scan navigateur.");
    const pendingRanges = [];
    for (const item of previous.pendingUpdates) {
      const book = allBooksById.get(String(item.id));
      if (!book) continue;
      const genres = Array.isArray(item.genres) ? item.genres : [];
      const markScanned = item.genreScanDone === true;
      pendingRanges.push(...bookValueUpdates(book, genres, markScanned));
      book.genre = genres[0] || "";
      book.genres = genres;
      book.genreSource = genres.join(", ");
      book.genreScanDone = markScanned;
    }
    if (pendingRanges.length) await writeSheetBatch(pendingRanges);
  }

  const eligibleBooks = allBooks.filter(book => !book.genreScanDone);
  if (!eligibleBooks.length) {
    const message = "Aucun livre sans marqueur : les " + allBooks.length + " livres sont déjà marqués comme scannés.";
    log(message);
    await appendSummary("# Scan des genres Reliure\n\n" + message);
    return;
  }
  const queue = queueInStableOrder(eligibleBooks, null);
  const queueIds = queue.ids;
  const queueById = queue.byId;
  const checkpoint = makeCheckpoint(queueIds, sources, null);
  const metaRow = getMetaRow(metaRows);
  let processedSet = new Set();

  if (START_POSITION > 0) {
    if (START_POSITION > queueIds.length + 1) throw new Error("START_POSITION dépasse la liste des livres sans marqueur (" + (queueIds.length + 1) + " maximum).");
    const skippedIds = queueIds.slice(0, START_POSITION - 1);
    const skipped = skippedIds.map(id => queueById.get(id)).filter(Boolean);
    if (!DRY_RUN && skipped.length) {
      await writeSheetBatch(skipped.map(book => ({range:"'" + book.sourceSheet + "'!AP" + book.rowNumber,values:[["TRUE"]]})));
      skipped.forEach(book => { book.genreScanDone = true; });
    }
    processedSet = new Set(skippedIds);
    checkpoint.processedIds = skippedIds;
    checkpoint.failedIds = [];
    checkpoint.stats = { processed: processedSet.size, updated: 0, unchanged: 0, errors: 0, notFound: 0 };
    log("Position manuelle : reprise au livre n° " + START_POSITION + ". Les livres précédents sont marqués comme déjà traités.");
  }

  const pendingIds = queueIds.filter(id => !processedSet.has(id));
  const selectedIds = MAX_BOOKS > 0 ? pendingIds.slice(0, MAX_BOOKS) : pendingIds;
  const stats = {
    total: queueIds.length,
    startingProcessed: processedSet.size,
    processed: processedSet.size,
    updated: Number(checkpoint.stats?.updated) || 0,
    unchanged: Number(checkpoint.stats?.unchanged) || 0,
    errors: Number(checkpoint.stats?.errors) || 0,
    notFound: Number(checkpoint.stats?.notFound) || 0
  };
  const batch = [];
  const failedSet = new Set(checkpoint.failedIds);
  const errorLog = Array.isArray(checkpoint.lastErrors) ? checkpoint.lastErrors.slice(-100) : [];

  async function flushBatch() {
    if (!batch.length) return;
    if (!DRY_RUN) {
      const ranges = batch.flatMap(item => item.updates);
      if (ranges.length) await writeSheetBatch(ranges);
      for (const item of batch) {
        processedSet.add(item.book.id);
        if (item.failed) failedSet.add(item.book.id);
        else failedSet.delete(item.book.id);
        if (item.error) errorLog.push({
          at: new Date().toISOString(),
          id: item.book.id,
          position: item.position,
          type: item.notFound ? "not_found" : "technical_error",
          error: item.error
        });
      }
      checkpoint.processedIds = queueIds.filter(id => processedSet.has(id));
      checkpoint.failedIds = queueIds.filter(id => failedSet.has(id));
      checkpoint.pendingUpdates = [];
      checkpoint.lastErrors = errorLog.slice(-100);
      checkpoint.stats = { processed: processedSet.size, updated: stats.updated, unchanged: stats.unchanged, errors: stats.errors, notFound: stats.notFound };
      await writeCheckpoint(metaRow, checkpoint, metaRows, "running");
    }
    stats.processed = DRY_RUN ? stats.processed + batch.length : processedSet.size;
    log((DRY_RUN ? "Simulation" : "Enregistré") + " : " + stats.processed + "/" + stats.total +
      " livres traités ; " + stats.updated + " reclassés ; " + stats.errors + " erreurs.");
    batch.length = 0;
  }

  log("Catalogue chargé : " + allBooks.length + " livres au total ; " + eligibleBooks.length + " sans marqueur. " + pendingIds.length + " restent à traiter.");
  log("Sources : Google Books " + (sources.googleBooks ? "activé" : "sans clé API, ignoré") +
      " ; BnF activé ; Open Library " + (sources.openLibrary ? "activé" : "désactivé") + ".");
  log("Traitement séquentiel ; enregistrement par lots de " + BATCH_SIZE + ".");

  let processedThisRun = 0;
  for (let index = 0; index < selectedIds.length; index++) {
    if (Date.now() - startedAt > RUNTIME_LIMIT_MS) {
      log("Limite de durée atteinte : sauvegarde propre et arrêt. Le prochain lancement reprendra automatiquement.");
      break;
    }
    const id = selectedIds[index];
    const book = queueById.get(id);
    if (!book) continue;
    const position = queueIds.indexOf(id) + 1;
    let newGenres = book.genres || [];
    let itemError = "";
    let failed = false;
    let notFound = false;
    let markScanned = false;
    try {
      const result = await lookupBook(book);
      markScanned = result.availableSources > 0 && result.errors.length === 0;
      if (result.successfulSources > 0) {
        newGenres = reclassifyGenreLabels(book.genres, result.subjects, result.languages);
      } else {
        failed = true;
        if (result.errors.length) {
          itemError = result.errors.join(" ; ");
        } else if (result.availableSources > 0) {
          notFound = true;
          itemError = "Aucune notice correspondante vérifiée.";
        } else {
          itemError = "Aucune source n’a fourni de réponse exploitable.";
        }
      }
      if (result.errors.length) {
        stats.errors++;
        if (!itemError) itemError = result.errors.join(" ; ");
      }
      if (notFound) stats.notFound++;
    } catch (error) {
      failed = true;
      stats.errors++;
      itemError = sanitizeError(error);
    }

    const updates = DRY_RUN ? [] : bookValueUpdates(book, newGenres, markScanned);
    if (markScanned) book.genreScanDone = true;
    if (JSON.stringify(book.genres || []) !== JSON.stringify(newGenres) ||
        String(book.genre || "") !== (newGenres[0] || "") ||
        String(book.genreSource || "") !== newGenres.join(", ")) {
      stats.updated++;
    } else {
      stats.unchanged++;
    }
    batch.push({ book, updates, failed, error: itemError, notFound, position });
    processedThisRun++;

    if (processedThisRun % 10 === 0) {
      log((DRY_RUN ? "Simulation" : "Recherche") + " : " + processedThisRun + "/" + selectedIds.length + " livres de cette exécution traités.");
    }
    if (!DRY_RUN && batch.length >= BATCH_SIZE) await flushBatch();
  }

  if (batch.length) await flushBatch();
  if (!DRY_RUN) {
    checkpoint.processedIds = queueIds.filter(id => processedSet.has(id));
    checkpoint.failedIds = queueIds.filter(id => failedSet.has(id));
    checkpoint.pendingUpdates = [];
    checkpoint.lastErrors = errorLog.slice(-100);
    checkpoint.stats = { processed: processedSet.size, updated: stats.updated, unchanged: stats.unchanged, errors: stats.errors, notFound: stats.notFound };
    const complete = processedSet.size >= queueIds.length;
    await writeCheckpoint(metaRow, checkpoint, metaRows, complete ? "completed" : "paused");
    stats.processed = processedSet.size;
  }

  const remaining = queueIds.length - (DRY_RUN ? stats.startingProcessed + processedThisRun : processedSet.size);
  const elapsedMinutes = Math.round((Date.now() - startedAt) / 60000);
  const finalStatus = DRY_RUN ? "Simulation terminée" : (remaining === 0 ? "Classement terminé" : "Classement en pause — reprise possible");
  log(finalStatus + " ; " + stats.processed + "/" + stats.total + " livres traités ; " +
      stats.updated + " reclassés ; " + stats.unchanged + " inchangés ; " + stats.errors + " erreurs techniques ; " + stats.notFound + " sans notice vérifiée ; " +
      remaining + " restants ; " + elapsedMinutes + " min.");

  await appendSummary(
    "# Scan des genres Reliure\n\n" +
    "- **Mode :** " + (DRY_RUN ? "simulation sans écriture" : "écriture Google Sheets") + "\n" +
    "- **État :** " + finalStatus + "\n" +
    "- **Progression :** " + stats.processed + " / " + stats.total + "\n" +
    "- **Reclassés :** " + stats.updated + "\n" +
    "- **Inchangés :** " + stats.unchanged + "\n" +
    "- **Erreurs techniques (livres) :** " + stats.errors + "\n" +
    "- **Sans notice vérifiée :** " + stats.notFound + "\n" +
    "- **Restants :** " + remaining + "\n" +
    "- **Durée :** " + elapsedMinutes + " min\n\n" +
    "Les journaux ne contiennent ni titre, ni auteur, ni ISBN."
  );
}

if (process.argv.includes("--self-test")) {
  await runSelfTests();
} else {
  try {
    await main();
  } catch (error) {
    log("ÉCHEC : " + sanitizeError(error));
    await appendSummary("# Scan des genres Reliure\n\n**Échec :** " + sanitizeError(error) + "\n");
    process.exitCode = 1;
  }
}
