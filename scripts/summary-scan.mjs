#!/usr/bin/env node
import { appendFile } from "node:fs/promises";
import { GoogleAuth } from "google-auth-library";
import assert from "node:assert/strict";

const SPREADSHEET_ID = process.env.SPREADSHEET_ID || "1UP7IRpCP5YMMM1rmhXBl25dFwCPftAE3LOm6fXnWH0Q";
const GOOGLE_API = "https://sheets.googleapis.com/v4";
const SUMMARY_HEADERS = [
  "Résumé du livre",
  "Source du résumé",
  "Date récupération du résumé",
  "Date du dernier scan résumé",
  "Résultat du scan résumé"
];
const GOOGLE_BOOKS_API_KEYS = [...new Set([
  ...(process.env.GOOGLE_BOOKS_API_KEYS || "").split(/[\s,;]+/),
  process.env.GOOGLE_BOOKS_API_KEY || ""
].map(value => value.trim()).filter(Boolean))];
const OPENLIBRARY_CONTACT_EMAIL = process.env.OPENLIBRARY_CONTACT_EMAIL || "";
const DRY_RUN = String(process.env.DRY_RUN || "true").toLowerCase() === "true";
const RETRY_ALL = String(process.env.RETRY_ALL || "false").toLowerCase() === "true";
const INCLUDE_GOOGLE_BOOKS = String(process.env.INCLUDE_GOOGLE_BOOKS || "true").toLowerCase() === "true";
const INCLUDE_OPEN_LIBRARY = String(process.env.INCLUDE_OPEN_LIBRARY || "true").toLowerCase() === "true";
const INCLUDE_BNF = String(process.env.INCLUDE_BNF || "true").toLowerCase() === "true";
const MAX_BOOKS = Number.parseInt(process.env.MAX_BOOKS || "5", 10);
const MAX_RUNTIME_MINUTES = Math.max(10, Math.min(335, Number.parseInt(process.env.MAX_RUNTIME_MINUTES || "335", 10)));
const BATCH_SIZE = Math.max(1, Math.min(20, Number.parseInt(process.env.BATCH_SIZE || "5", 10)));
const RUNTIME_LIMIT_MS = MAX_RUNTIME_MINUTES * 60 * 1000;
const USER_AGENT = "Reliure-GitHub-Summary-Scan/1.0" + (OPENLIBRARY_CONTACT_EMAIL ? " (" + OPENLIBRARY_CONTACT_EMAIL + ")" : "");
const googleAuth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });

let googleClientPromise = null;
let googleBooksKeyIndex = 0;
const googleBooksQuotaKeys = new Set();
let nextOpenLibraryAt = 0;
let nextBnfAt = 0;
const catalogueColumnCounts = new Map();

function log(message) {
  console.log(new Date().toISOString() + " " + message);
}
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
function text(value) {
  return value === undefined || value === null ? "" : String(value).trim();
}
function sanitizeError(error) {
  return String(error?.message || error || "erreur inconnue")
    .replace(/https?:\/\/\S+/g, "[URL masquée]")
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[clé masquée]")
    .slice(0, 300);
}
function dateStamp() {
  const parts = new Intl.DateTimeFormat("fr-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}
function encodedRange(sheet, cells) {
  return encodeURIComponent("'" + sheet.replace(/'/g, "''") + "'!" + cells);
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
async function readSheetRange(sheet, cells) {
  const result = await googleRequest("GET", "/spreadsheets/" + SPREADSHEET_ID + "/values/" + encodedRange(sheet, cells));
  return result.values || [];
}
async function writeSingleRange(sheet, cells, values) {
  await googleRequest("PUT", "/spreadsheets/" + SPREADSHEET_ID + "/values/" + encodedRange(sheet, cells) + "?valueInputOption=RAW", { values });
}
async function writeSheetBatch(data) {
  if (!data.length) return;
  await googleRequest("POST", "/spreadsheets/" + SPREADSHEET_ID + "/values:batchUpdate", {
    valueInputOption: "RAW",
    data
  });
}
function columnName(number) {
  let value = number, result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}
async function ensureSummaryHeaders(sheetNames) {
  const info = await googleRequest("GET", "/spreadsheets/" + SPREADSHEET_ID + "?fields=sheets.properties(sheetId,title,gridProperties.columnCount)");
  const sheets = new Map((info.sheets || []).map(item => {
    const properties = item.properties || {};
    return [properties.title, {
      id: properties.sheetId,
      columns: Number(properties.gridProperties?.columnCount) || 0
    }];
  }));

  for (const sheetName of sheetNames) {
    const sheet = sheets.get(sheetName);
    if (!sheet || sheet.id === undefined) throw new Error("Onglet « " + sheetName + " » introuvable.");
    if (!DRY_RUN && sheet.columns < 47) {
      await googleRequest("POST", "/spreadsheets/" + SPREADSHEET_ID + ":batchUpdate", {
        requests: [{
          updateSheetProperties: {
            properties: { sheetId: sheet.id, gridProperties: { columnCount: 47 } },
            fields: "gridProperties.columnCount"
          }
        }]
      });
      sheet.columns = 47;
    }
    catalogueColumnCounts.set(sheetName, Math.max(1, sheet.columns));
    if (sheet.columns < 47) {
      log("Simulation : « " + sheetName + " » ne possède pas encore AQ:AU ; le contrôle des en-têtes sera effectué au premier lancement avec écriture.");
      continue;
    }

    const header = (await readSheetRange(sheetName, "AQ1:AU1"))[0] || [];
    if (SUMMARY_HEADERS.every((value, index) => text(header[index]) === value)) continue;
    if (header.some(value => text(value))) {
      throw new Error("Les colonnes AQ à AU de « " + sheetName + " » contiennent des en-têtes différents. Aucun résumé n’a été écrit.");
    }
    const existing = await readSheetRange(sheetName, "AQ2:AU");
    if (existing.some(row => row.some(value => text(value)))) {
      throw new Error("Les colonnes AQ à AU de « " + sheetName + " » contiennent déjà des données sans en-têtes. Aucun résumé n’a été écrit.");
    }
    if (!DRY_RUN) await writeSingleRange(sheetName, "AQ1:AU1", [SUMMARY_HEADERS]);
    else log("Simulation : les en-têtes AQ:AU de « " + sheetName + " » seraient installés.");
  }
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
function getValidBookIsbn(book) {
  return [book.isbn13, book.isbn, book.isbn10].map(cleanIsbn).find(value => isbnVariants(value).length > 0) || "";
}
function hasMatchingIsbn(candidateValues, book) {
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
function matchSimilarity(a, b) {
  const x = matchText(a), y = matchText(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.92;
  const ax = new Set(x.split(" ").filter(token => token.length > 1));
  const by = new Set(y.split(" ").filter(token => token.length > 1));
  if (!ax.size || !by.size) return 0;
  let common = 0;
  ax.forEach(token => { if (by.has(token)) common++; });
  return 2 * common / (ax.size + by.size);
}
function strongRecordMatch(book, title, authors) {
  const titleScore = matchSimilarity(book.title, title);
  if (titleScore < 0.90) return false;
  if (!text(book.author)) return titleScore >= 0.97;
  const names = Array.isArray(authors) ? authors : String(authors || "").split(/[;,|]/);
  return names.some(name => matchSimilarity(book.author, name) >= 0.85);
}

function decodeHtmlEntities(value) {
  const named = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    eacute: "é", Eacute: "É", egrave: "è", Egrave: "È", agrave: "à", Agrave: "À",
    ecirc: "ê", Ecirc: "Ê", ccedil: "ç", Ccedil: "Ç", ocirc: "ô", Ocirc: "Ô",
    ugrave: "ù", Ugrave: "Ù", ucirc: "û", Ucirc: "Û", icirc: "î", Icirc: "Î",
    rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—",
    hellip: "…", copy: "©", reg: "®", trade: "™"
  };
  return String(value || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] === "#") {
      const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      try { return Number.isFinite(code) ? String.fromCodePoint(code) : whole; } catch { return whole; }
    }
    return named[entity] ?? named[entity.toLowerCase()] ?? whole;
  });
}
function cleanBibliographicSummary(value) {
  if (value === undefined || value === null) return "";
  let raw = typeof value === "string" ? value : String(value.value || value.text || "");
  raw = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  return decodeHtmlEntities(raw).replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n").trim().slice(0, 12000);
}
function validSummaryText(value) {
  const summary = cleanBibliographicSummary(value);
  return summary.length >= 50 ? summary : "";
}

async function fetchExternal(url, label, timeoutMs = 15000, headers = {}) {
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
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      lastError = new Error(label + " : réseau ou délai dépassé (" + (error.name || "erreur") + ")");
      if (attempt < 3) {
        await sleep(1000 * (2 ** attempt));
        continue;
      }
      throw lastError;
    }
    if (response.ok) return response;

    let detail = "";
    try {
      const payload = JSON.parse(await response.clone().text());
      const apiError = payload?.error || {};
      const reasons = Array.isArray(apiError.errors)
        ? [...new Set(apiError.errors.map(item => String(item?.reason || "")).filter(Boolean))]
        : [];
      detail = [reasons.join(", "), String(apiError.message || "")].filter(Boolean).join(" — ");
    } catch {
      // Certains services renvoient un corps non JSON.
    }
    lastError = Object.assign(
      new Error(label + " : HTTP " + response.status + (detail ? " — " + detail : "")),
      { status: response.status }
    );
    if ([408, 429, 500, 502, 503, 504].includes(response.status) && attempt < 3) {
      const retryAfter = Number(response.headers.get("retry-after")) * 1000;
      await sleep(retryAfter > 0 ? Math.min(retryAfter, 60000) : 1000 * (2 ** attempt));
      continue;
    }
    throw lastError;
  }
  throw lastError || new Error(label + " : échec réseau.");
}
async function fetchJson(url, label, timeoutMs = 12000, headers = {}) {
  const response = await fetchExternal(url, label, timeoutMs, headers);
  try { return await response.json(); }
  catch { throw new Error(label + " : réponse JSON invalide."); }
}
function makeGoogleBooksUrl(query, key) {
  const url = new URL("https://www.googleapis.com/books/v1/volumes");
  url.searchParams.set("q", query);
  url.searchParams.set("maxResults", "8");
  url.searchParams.set("printType", "books");
  url.searchParams.set("key", key);
  return url.toString();
}
async function fetchGoogleBooksData(query) {
  if (!GOOGLE_BOOKS_API_KEYS.length) throw new Error("aucune clé API configurée");
  let lastError;
  for (let offset = 0; offset < GOOGLE_BOOKS_API_KEYS.length; offset++) {
    const index = (googleBooksKeyIndex + offset) % GOOGLE_BOOKS_API_KEYS.length;
    if (googleBooksQuotaKeys.has(index)) continue;
    try {
      const data = await fetchJson(makeGoogleBooksUrl(query, GOOGLE_BOOKS_API_KEYS[index]), "Google Books", 10000);
      googleBooksKeyIndex = index;
      return data;
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || 0);
      log("Google Books : clé " + (offset + 1) + "/" + GOOGLE_BOOKS_API_KEYS.length + " — " + sanitizeError(error));
      if ([403, 429].includes(status)) {
        googleBooksQuotaKeys.add(index);
        if (googleBooksQuotaKeys.size < GOOGLE_BOOKS_API_KEYS.length) {
          log("Google Books : essai de la clé suivante.");
          continue;
        }
      }
      throw error;
    }
  }
  throw lastError || new Error("toutes les clés Google Books ont atteint leur quota");
}
async function searchGoogleBookSummary(book) {
  const isbn = getValidBookIsbn(book);
  const hasIsbn = !!isbn;
  const makeQuery = () => hasIsbn
    ? "isbn:" + isbn
    : 'intitle:"' + String(book.title || "").replace(/"/g, " ") + '"' +
      (book.author ? ' inauthor:"' + String(book.author).replace(/"/g, " ") + '"' : "");

  const select = items => {
    const matches = (items || []).map(item => {
      const volume = item.volumeInfo || {};
      const exact = hasIsbn && hasMatchingIsbn((volume.industryIdentifiers || []).map(entry => entry.identifier), book);
      const titleAuthor = strongRecordMatch(book, volume.title, volume.authors || []);
      if (hasIsbn ? (!exact && !titleAuthor) : !titleAuthor) return null;
      const description = validSummaryText(volume.description);
      return description ? { description, source: "Google Books", exact, titleAuthor } : null;
    }).filter(Boolean);
    return matches.sort((a, b) => Number(b.exact) - Number(a.exact) || b.description.length - a.description.length)[0] || null;
  };

  let data = await fetchGoogleBooksData(makeQuery());
  let match = select(data.items);
  if (!match && hasIsbn) {
    const fallback = 'intitle:"' + String(book.title || "").replace(/"/g, " ") + '"' +
      (book.author ? ' inauthor:"' + String(book.author).replace(/"/g, " ") + '"' : "");
    data = await fetchGoogleBooksData(fallback);
    match = select(data.items);
  }
  return match;
}

async function waitSourceSlot(source) {
  const next = source === "openlibrary" ? nextOpenLibraryAt : nextBnfAt;
  const wait = Math.max(0, next - Date.now());
  if (wait) await sleep(wait);
  if (source === "openlibrary") nextOpenLibraryAt = Date.now() + 1100;
  else nextBnfAt = Date.now() + 650;
}
async function searchOpenLibraryBookSummary(book) {
  const url = new URL("https://openlibrary.org/search.json");
  const isbn = getValidBookIsbn(book);
  const hasIsbn = !!isbn;
  if (hasIsbn) url.searchParams.set("isbn", isbn);
  else {
    url.searchParams.set("title", String(book.title || ""));
    if (book.author) url.searchParams.set("author", String(book.author));
  }
  url.searchParams.set("fields", "key,title,author_name,isbn");
  url.searchParams.set("limit", "8");

  const data = await (async () => {
    await waitSourceSlot("openlibrary");
    return fetchJson(url.toString(), "Open Library", 12000);
  })();
  const docs = (data.docs || []).filter(doc => {
    const exact = hasIsbn && hasMatchingIsbn(doc.isbn || [], book);
    const titleAuthor = strongRecordMatch(book, doc.title, doc.author_name || []);
    return hasIsbn ? (exact || titleAuthor) : titleAuthor;
  }).sort((a, b) => Number(hasIsbn && hasMatchingIsbn(b.isbn || [], book)) -
    Number(hasIsbn && hasMatchingIsbn(a.isbn || [], book)));

  for (const doc of docs) {
    let description = validSummaryText(doc.description);
    if (!description && typeof doc.key === "string" && /^\/works\/OL\d+W$/.test(doc.key)) {
      await waitSourceSlot("openlibrary");
      const work = await fetchJson("https://openlibrary.org" + doc.key + ".json", "Open Library", 12000);
      description = validSummaryText(work.description);
    }
    if (description) return { description, source: "Open Library" };
  }
  return null;
}

function decodeXml(value) {
  return String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/<[^>]+>/g, "").trim();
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
    fields.push({ tag: attrs.tag || "", subfields });
  }
  return fields;
}
async function searchBnfBookSummary(book) {
  const safe = value => String(value || "").replace(/"/g, " ").replace(/\s+/g, " ").trim();
  let query = '(bib.title adj "' + safe(book.title) + '")';
  if (book.author) query += ' and (bib.author all "' + safe(book.author) + '")';
  const params = new URLSearchParams({
    version: "1.2",
    operation: "searchRetrieve",
    query,
    recordSchema: "unimarcXchange",
    maximumRecords: "10",
    startRecord: "1"
  });
  await waitSourceSlot("bnf");
  const response = await fetchExternal("https://catalogue.bnf.fr/api/SRU?" + params.toString(), "BnF", 15000, {
    Accept: "application/xml, text/xml;q=0.9"
  });
  const xml = await response.text();
  if (/<(?:[A-Za-z0-9_.-]+:)?parsererror\b/i.test(xml)) throw new Error("BnF : réponse XML illisible");
  const records = Array.from(xml.matchAll(/<(?:[A-Za-z0-9_.-]+:)?recordData\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?recordData\s*>/gi), match => match[1]);
  const matches = records.map(record => {
    const fields = parseUnimarcDataFields(record);
    const values = (tags, codes) => fields.filter(field => tags.includes(field.tag))
      .flatMap(field => field.subfields.filter(item => codes.includes(item.code)).map(item => item.value));
    const titles = values(["200"], ["a"]);
    const authors = fields.filter(field => ["700", "701", "702", "710", "711", "712"].includes(field.tag))
      .map(field => field.subfields.filter(item => ["a", "b"].includes(item.code)).map(item => item.value).join(" "))
      .filter(Boolean);
    authors.push(...values(["200"], ["f"]));
    if (!strongRecordMatch(book, titles[0] || "", authors)) return null;
    const description = validSummaryText(values(["330"], ["a", "b", "c"]).join("\n"));
    return description ? { description, source: "BnF" } : null;
  }).filter(Boolean).sort((a, b) => b.description.length - a.description.length);
  return matches[0] || null;
}

function mapSourceRows(rows, sheetName) {
  const prefix = sheetName === "Bibliothèque" ? "bib-" : "tri-";
  return rows.map((row, index) => {
    const values = [...row];
    while (values.length < 47) values.push("");
    const rowNumber = index + 2;
    const sourceAuthor = text(values[0]), sourceTitle = text(values[1]);
    const author = text(values[18]) || text(values[4]) || sourceAuthor;
    const title = text(values[17]) || text(values[5]) || sourceTitle;
    if (!author && !title) return null;
    const isbn = text(values[23]) || text(values[8]) || text(values[25]) || text(values[24]);
    return {
      id: text(values[16]) || prefix + rowNumber,
      rowNumber,
      sourceSheet: sheetName,
      title,
      author,
      isbn,
      isbn10: text(values[24]) || (isbn.length === 10 ? isbn : ""),
      isbn13: text(values[25]) || (isbn.length === 13 ? isbn : ""),
      summary: text(values[42]),
      summarySource: text(values[43]),
      summaryRetrievedAt: text(values[44]),
      summaryScanAt: text(values[45]),
      summaryScanResult: text(values[46])
    };
  }).filter(Boolean);
}
function summaryScanQueue(books, retryAll = false) {
  return books.filter(book => {
    if (book.sourceSheet === "A TRIER" || !getValidBookIsbn(book)) return false;
    if (!String(book.title || "").trim() || book.summary) return false;
    if (retryAll) return true;
    return !book.summaryScanAt || String(book.summaryScanResult || "").startsWith("à réessayer");
  });
}
async function readCatalogue() {
  await ensureSummaryHeaders(["Bibliothèque", "A TRIER"]);
  const mainEnd = columnName(catalogueColumnCounts.get("Bibliothèque") || 47);
  const triEnd = columnName(catalogueColumnCounts.get("A TRIER") || 47);
  const [mainRows, triRows] = await Promise.all([
    readSheetRange("Bibliothèque", "A2:" + mainEnd),
    readSheetRange("A TRIER", "A2:" + triEnd)
  ]);
  const books = [
    ...mapSourceRows(mainRows, "Bibliothèque"),
    ...mapSourceRows(triRows, "A TRIER")
  ];
  if (!books.length) throw new Error("Aucun livre trouvé dans les deux onglets.");
  const ids = new Set();
  for (const book of books) {
    if (ids.has(book.id)) throw new Error("Identifiants de livres en double dans Google Sheets. Aucun résumé n’a été écrit.");
    ids.add(book.id);
  }
  return books;
}
async function appendSummary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown + "\n", "utf8");
}

async function main() {
  if (!Number.isInteger(MAX_BOOKS) || MAX_BOOKS < 0) throw new Error("MAX_BOOKS doit être 0 ou un entier positif.");
  if (!INCLUDE_GOOGLE_BOOKS && !INCLUDE_OPEN_LIBRARY && !INCLUDE_BNF) throw new Error("Active au moins une source.");
  if (INCLUDE_GOOGLE_BOOKS && !GOOGLE_BOOKS_API_KEYS.length) {
    log("Google Books activé mais aucune clé API GitHub n’est configurée : cette source sera ignorée.");
  }
  if (!INCLUDE_OPEN_LIBRARY && !INCLUDE_BNF && !(INCLUDE_GOOGLE_BOOKS && GOOGLE_BOOKS_API_KEYS.length)) {
    throw new Error("Aucune source de recherche réellement disponible.");
  }

  const startedAt = Date.now();
  const books = await readCatalogue();
  const eligibleBooks = books.filter(book => book.sourceSheet !== "A TRIER" && !!getValidBookIsbn(book));
  const excludedBooks = books.length - eligibleBooks.length;
  const queue = summaryScanQueue(eligibleBooks, RETRY_ALL);
  const selected = MAX_BOOKS > 0 ? queue.slice(0, MAX_BOOKS) : queue;
  if (!selected.length) {
    const message = RETRY_ALL
      ? "Aucun livre sans résumé à relancer."
      : "Aucun livre sans résumé en attente. Les erreurs techniques seront réessayées au prochain lancement.";
    log(message);
    await appendSummary("# Scan des résumés Reliure\n\n" + message);
    return;
  }

  const sources = {
    googleBooks: INCLUDE_GOOGLE_BOOKS && GOOGLE_BOOKS_API_KEYS.length > 0,
    openLibrary: INCLUDE_OPEN_LIBRARY,
    bnf: INCLUDE_BNF
  };
  log("Catalogue chargé : " + books.length + " livres ; " + eligibleBooks.length + " avec ISBN valide ; " + excludedBooks + " exclus (A TRIER / sans ISBN valide).");
  log("À analyser : " + queue.length + " ; sélectionnés pour cette exécution : " + selected.length + ".");
  log("Sources : Google Books " + (sources.googleBooks ? "activé" : "ignoré") +
    " ; Open Library " + (sources.openLibrary ? "activé" : "désactivé") +
    " ; BnF " + (sources.bnf ? "activé" : "désactivé") + ".");
  log("Mode : " + (DRY_RUN ? "simulation sans écriture" : "écriture Google Sheets") +
    " ; lot : " + BATCH_SIZE + " ; durée maximale : " + MAX_RUNTIME_MINUTES + " min.");
  if (RETRY_ALL) log("Relance forcée : tous les livres sans résumé, même déjà analysés sans résultat.");

  const stats = { total: selected.length, processed: 0, found: 0, missing: 0, errors: 0 };
  const batch = [];
  async function flushBatch() {
    if (!batch.length) return;
    if (!DRY_RUN) {
      await writeSheetBatch(batch.map(item => ({
        range: "'" + item.book.sourceSheet + "'!AQ" + item.book.rowNumber + ":AU" + item.book.rowNumber,
        values: [[
          item.summary,
          item.source,
          item.retrievedAt,
          item.scannedAt,
          item.result
        ]]
      })));
    }
    batch.length = 0;
    log((DRY_RUN ? "Simulation" : "Enregistré") + " : " + stats.processed + "/" + stats.total +
      " traités ; " + stats.found + " résumés trouvés ; " + stats.errors + " erreurs.");
  }

  let stoppedByRuntime = false;
  for (let index = 0; index < selected.length; index++) {
    if (Date.now() - startedAt > RUNTIME_LIMIT_MS) {
      stoppedByRuntime = true;
      log("Limite de durée atteinte : sauvegarde du lot en cours et arrêt propre. Relancer le workflow pour continuer.");
      break;
    }
    const book = selected[index];
    const errors = [];
    let match = null;
    const lookups = [
      sources.googleBooks ? ["Google Books", searchGoogleBookSummary] : null,
      sources.openLibrary ? ["Open Library", searchOpenLibraryBookSummary] : null,
      sources.bnf ? ["BnF", searchBnfBookSummary] : null
    ].filter(Boolean);

    for (const [label, lookup] of lookups) {
      if (match) break;
      try {
        match = await lookup(book);
      } catch (error) {
        errors.push(label + " : " + sanitizeError(error));
      }
    }

    const scannedAt = dateStamp();
    const item = {
      book,
      summary: match?.description || "",
      source: match?.source || "",
      retrievedAt: match ? scannedAt : "",
      scannedAt,
      result: match ? "trouvée" : (errors.length ? "à réessayer : " + errors.join(" ; ").slice(0, 400) : "introuvable")
    };
    batch.push(item);
    stats.processed++;
    if (match) stats.found++;
    else if (errors.length) stats.errors++;
    else stats.missing++;

    if (stats.processed % 10 === 0 || stats.processed === selected.length) {
      log("Progression : " + stats.processed + "/" + stats.total +
        " ; résumés trouvés : " + stats.found +
        " ; sans résultat : " + stats.missing +
        " ; erreurs : " + stats.errors + ".");
    }
    if (batch.length >= BATCH_SIZE) await flushBatch();
    if (index < selected.length - 1) await sleep(900);
  }
  if (batch.length) await flushBatch();

  const remaining = selected.length - stats.processed;
  const status = DRY_RUN ? "Simulation terminée" :
    (stoppedByRuntime || remaining > 0 ? "Arrêt propre — reprise possible" : "Scan terminé");
  log(status + " : " + stats.processed + "/" + stats.total +
    " traités ; " + stats.found + " résumés récupérés ; " +
    stats.missing + " sans résultat ; " + stats.errors + " erreurs ; " + remaining + " restants.");
  await appendSummary(
    "# Scan des résumés Reliure\n\n" +
    "- **Mode :** " + (DRY_RUN ? "simulation sans écriture" : "écriture Google Sheets") + "\n" +
    "- **État :** " + status + "\n" +
    "- **Livres exclus (A TRIER / sans ISBN valide) :** " + excludedBooks + "\n" +
    "- **Progression :** " + stats.processed + " / " + stats.total + "\n" +
    "- **Résumés récupérés :** " + stats.found + "\n" +
    "- **Sans résultat :** " + stats.missing + "\n" +
    "- **Erreurs à réessayer :** " + stats.errors + "\n" +
    "- **Restants dans cette exécution :** " + remaining + "\n" +
    "- **Sources activées :** " + [sources.googleBooks ? "Google Books" : "", sources.openLibrary ? "Open Library" : "", sources.bnf ? "BnF" : ""].filter(Boolean).join(", ") + "\n" +
    "- **Durée :** " + Math.round((Date.now() - startedAt) / 60000) + " min\n\n" +
    "Les journaux ne contiennent ni titre, ni auteur, ni ISBN."
  );
}

function runSelfTests() {
  assert.equal(isbnChecksumValid("9781604594119"), true);
  assert.equal(isbnChecksumValid("9781604594118"), false);
  assert.equal(hasMatchingIsbn(["160459411X"], { isbn: "9781604594119" }), true);
  assert.equal(strongRecordMatch({ title: "Jane Eyre", author: "Charlotte Brontë" }, "Jane Eyre", ["Charlotte Bronte"]), true);
  assert.equal(strongRecordMatch({ title: "Jane Eyre", author: "Charlotte Brontë" }, "Jane Eyre", ["Another Author"]), false);
  assert.equal(validSummaryText("Une description bibliographique suffisamment longue pour passer le contrôle de longueur minimale." ).length > 50, true);
  assert.equal(validSummaryText("Trop court."), "");
  const fields = parseUnimarcDataFields('<datafield tag="330"><subfield code="a">Résumé &amp; présentation.</subfield></datafield>');
  assert.equal(fields[0].tag, "330");
  assert.equal(fields[0].subfields[0].value, "Résumé & présentation.");
  const rows = mapSourceRows([
    ["Auteur", "Titre", "", "", "", "", "", "", "9781604594119", "", "", "", "", "", "", "", "id-1", "Titre enrichi", "Auteur enrichi"]
  ], "Bibliothèque");
  assert.equal(rows[0].title, "Titre enrichi");
  assert.equal(rows[0].author, "Auteur enrichi");
  assert.equal(rows[0].rowNumber, 2);
  assert.deepEqual(summaryScanQueue([
    { title: "A", isbn: "9781604594119", summary: "", summaryScanAt: "", summaryScanResult: "" },
    { title: "B", isbn: "9781604594119", summary: "", summaryScanAt: "2026-01-01", summaryScanResult: "introuvable" },
    { title: "C", isbn: "9781604594119", summary: "", summaryScanAt: "2026-01-01", summaryScanResult: "à réessayer : HTTP 500" },
    { title: "D", isbn: "9781604594119", summary: "Déjà là", summaryScanAt: "", summaryScanResult: "" }
  ]).map(book => book.title), ["A", "C"]);
  assert.equal(summaryScanQueue([
    { title: "B", isbn: "9781604594119", summary: "", summaryScanAt: "2026-01-01", summaryScanResult: "introuvable" }
  ], true).length, 1);
  assert.equal(summaryScanQueue([
    { title: "No ISBN", sourceSheet: "Bibliothèque", isbn: "", summary: "" },
    { title: "A trier avec ISBN", sourceSheet: "A TRIER", isbn: "9781604594119", summary: "" }
  ], true).length, 0);
  assert.equal(summaryScanQueue([
    { title: "Already has summary", sourceSheet: "Bibliothèque", isbn: "9781604594119", summary: "Résumé déjà enregistré." }
  ], true).length, 0);
  log("Auto-tests réussis : ISBN, correspondances titre/auteur, notices BnF, données Google Sheets et reprise.");
}

if (process.argv.includes("--self-test")) {
  runSelfTests();
} else {
  try {
    await main();
  } catch (error) {
    log("ÉCHEC : " + sanitizeError(error));
    await appendSummary("# Scan des résumés Reliure\n\n**Échec :** " + sanitizeError(error) + "\n");
    process.exitCode = 1;
  }
}
