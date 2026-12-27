#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

const [html, worker, isbnSources, manifestRaw, packageRaw] = await Promise.all([
  read("index.html"),
  read("service-worker.js"),
  read("isbn-sources.js"),
  read("manifest.webmanifest"),
  read("package.json")
]);

// Parse the application scripts without evaluating browser-dependent code.
const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(match => !/\bsrc\s*=/.test(match[1]));
assert.equal(inlineScripts.length, 1, "L'application doit avoir un seul script inline principal.");
new Function(inlineScripts[0][2]);
new Function(worker);
new Function(isbnSources);
JSON.parse(manifestRaw);
JSON.parse(packageRaw);

// IDs must be unique, and every literal getElementById reference must exist.
const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]);
const idSet = new Set(ids);
const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
assert.deepEqual(duplicates, [], "Identifiants HTML dupliqués : " + duplicates.join(", "));

const referencedIds = [...new Set(
  [...inlineScripts[0][2].matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(match => match[1])
)];
const missingIds = referencedIds.filter(id => !idSet.has(id));
assert.deepEqual(missingIds, [], "Références getElementById sans élément : " + missingIds.join(", "));

// Le filtre auteur doit proposer les auteurs existants et participer au filtrage/réinitialisation.
assert.ok(idSet.has("author-filter") && html.includes('<select id="author-filter"'),
  "Le filtre auteur doit être un menu déroulant.");
assert.ok(inlineScripts[0][2].includes("books.map(b=>String(b.author||'').trim())") &&
  inlineScripts[0][2].includes("authors.map(name=>'<option value=\"'+esc(name)+'\">'+esc(name)+'</option>')") &&
  inlineScripts[0][2].includes("String(b.author||'').trim()===author"),
  "Le menu auteur doit lister les auteurs existants et filtrer par auteur exact.");
assert.ok(inlineScripts[0][2].includes("author-filter').addEventListener('change'") &&
  inlineScripts[0][2].includes("'author-filter'].forEach"),
  "Le filtre auteur doit réagir au choix et être réinitialisable.");

assert.ok(inlineScripts[0][2].includes("author-filter") &&
  html.includes(".toolbar-left{display:grid;width:100%;grid-template-columns:repeat(2,minmax(0,1fr))") &&
  html.includes(".toolbar-left .select-wrap select{display:block;width:100%;min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis"),
  "Les filtres doivent rester dans la largeur disponible sur mobile.");
// Navigation must point to an existing page; three quick views intentionally reuse the library page.
for (const match of html.matchAll(/data-page=["']([^"']+)["']/g)) {
  const page = match[1];
  const target = ["reading", "wishlist", "finished"].includes(page) ? "library" : page;
  assert.ok(idSet.has("page-" + target), "Page de navigation absente : " + target);
}

// Every static event assignment must resolve to a real element.
for (const match of inlineScripts[0][2].matchAll(/getElementById\(['"]([^'"]+)['"]\)\.(?:onclick|onchange|oninput|onsubmit)\s*=/g)) {
  assert.ok(idSet.has(match[1]), "Gestionnaire d'événement sans élément : " + match[1]);
}

// The installed PWA must request the same version as the service-worker cache.
const registration = html.match(/serviceWorker\.register\(['"]\.\/service-worker\.js\?v=(\d+)['"]/);
const cache = worker.match(/const CACHE_NAME = ['"]reliure-shell-v(\d+)['"]/);
assert.ok(registration, "Enregistrement du service worker introuvable.");
assert.ok(cache, "Nom du cache du service worker introuvable.");
assert.equal(registration[1], cache[1], "Version du service worker différente entre index.html et service-worker.js.");
assert.ok(worker.includes("./index.html"), "Le shell PWA doit mettre index.html en cache.");

// La suppression définitive doit être isolée visuellement des actions de groupe.
const bulkStart = html.indexOf('<div id="bulk-actions"');
const filteredStart = html.indexOf('<div id="filtered-group-actions"', bulkStart);
assert.ok(bulkStart >= 0 && filteredStart > bulkStart, "La barre de sélection groupée est introuvable.");
const bulkMarkup = html.slice(bulkStart, filteredStart);
assert.match(bulkMarkup, /<div class="bulk-danger-zone"[^>]*>[\s\S]*?<button class="danger-btn bulk-danger-button" id="bulk-delete-selected"/,
  "Le bouton de suppression doit être contenu dans une zone dangereuse distincte.");
assert.ok(bulkMarkup.indexOf('class="bulk-danger-zone"') > bulkMarkup.indexOf('class="bulk-main-buttons"'),
  "La zone de suppression doit venir après les actions ordinaires.");
assert.ok(html.includes(".bulk-danger-zone{") && html.includes("border:2px solid #c45b50"),
  "La zone de suppression doit avoir un cadre rouge renforcé.");

// Sur mobile, les actions de genre sont repliées et la barre de sélection ne reste pas collée à l'écran.
assert.ok(idSet.has("bulk-genre-disclosure"), "Le panneau de genres doit être repliable.");
assert.ok(html.includes('<details class="bulk-genre-disclosure" id="bulk-genre-disclosure">'),
  "Le panneau de genres doit être fermé par défaut.");
assert.ok(html.includes("#bulk-actions{position:relative;bottom:auto;z-index:1"),
  "Sur téléphone, la barre de sélection ne doit pas recouvrir durablement la navigation.");

// Les opérations groupées de genres doivent être reliées et utiliser les genres normalisés.
for (const id of ["bulk-genre-target", "bulk-add-genre", "bulk-remove-genre"]) {
  assert.ok(idSet.has(id), "Action groupée sur les genres absente : " + id);
}
assert.ok(inlineScripts[0][2].includes("bulk-genre-target').onchange") &&
  inlineScripts[0][2].includes("bulk-add-genre').disabled=!ready") &&
  inlineScripts[0][2].includes("bulk-remove-genre').disabled=!ready"),
  "Les boutons groupés de genre doivent s'activer dès qu'un genre est choisi.");
assert.ok(inlineScripts[0][2].includes("function applyGenreToSelectedBooks(action)") &&
  inlineScripts[0][2].includes("bookGenreValues(book)") &&
  inlineScripts[0][2].includes("normalizeGenreLabels([...current,label])"),
  "Les modifications groupées doivent réutiliser la taxonomie et la normalisation existantes.");
assert.ok(inlineScripts[0][2].includes("dirtyBooks.add(book.id)") &&
  inlineScripts[0][2].includes("book.genreSource=source"),
  "Les changements de genres doivent être enregistrés dans les métadonnées Google Sheets.");

// The book-edit refresh actions and all maintenance workflows must stay wired.
for (const id of ["bulk-delete-selected", "bulk-remove-from-group", "filtered-group-actions", "filtered-group-count", "filtered-group-target", "filtered-add-to-group", "group-remove-books-wrap", "group-remove-books-count", "remove-group-books", "group-delete-books-wrap", "group-delete-books-count", "delete-group-books"]) {
  assert.ok(idSet.has(id), "Action de tri groupé absente : " + id);
}
assert.ok(inlineScripts[0][2].includes("function removeBooksFromGroup") &&
  inlineScripts[0][2].includes("function removeSelectedFromActiveGroup"),
  "Le retrait des livres d’un groupe doit uniquement modifier leur appartenance au groupe.");
assert.ok(inlineScripts[0][2].includes("function addFilteredBooksToGroup") &&
  inlineScripts[0][2].includes("function deleteSelectedBooks") &&
  inlineScripts[0][2].includes("function permanentlyDeleteBooks"),
  "Les actions groupées de filtrage et de suppression doivent être implémentées.");
for (const id of ["book-refresh-isbn", "book-refresh-cover", "book-refresh-summary", "book-refresh-themes", "book-refresh-global", "book-refresh-global-status"]) {
  assert.ok(idSet.has(id), "Action de relance absente : " + id);
}
for (const id of ["isbn-match-start", "isbn-group-classify", "cover-scan-start", "summary-scan-start", "sheet-audit-run", "genre-scan-start"]) {
  assert.ok(idSet.has(id), "Outil de maintenance absent : " + id);
}
assert.ok(inlineScripts[0][2].includes("refreshBookThemes"), "La relance des thèmes n'est pas branchée.");
assert.ok(inlineScripts[0][2].includes("runBookGlobalScan") && inlineScripts[0][2].includes("searchGoogleBookGlobal") && inlineScripts[0][2].includes("searchOpenLibraryGlobal") && inlineScripts[0][2].includes("searchBnfBookGlobal"), "Le scan global individuel doit réutiliser les réponses combinées Google Books, Open Library et BnF.");
assert.ok(inlineScripts[0][2].includes("renderSummaryScanUI"), "L'interface du scan des résumés n'est pas reliée.");
assert.ok(!html.includes('id="page-summaries"'), "L'ancienne page autonome des résumés ne doit plus exister.");
assert.ok(inlineScripts[0][2].includes("const bookSearchTextCache=new WeakMap()"), "Le cache de recherche a disparu.");
assert.ok(inlineScripts[0][2].includes("function libraryOperationRunning()") &&
  inlineScripts[0][2].includes("if(blockLogoutDuringOperation())return;"),
  "La déconnexion doit être bloquée pendant un traitement en cours.");
assert.ok(inlineScripts[0][2].includes("renderBooks({refreshFilters:false})"), "La recherche doit éviter de reconstruire les filtres à chaque frappe.");
assert.ok(inlineScripts[0][2].includes("function getBooksInSortOrder(sort)") && inlineScripts[0][2].includes("invalidateBooksOrder()"),
  "Le tri du catalogue doit être mis en cache et invalidé à chaque modification.");
assert.ok(inlineScripts[0][2].includes("keptIsbn10=") && inlineScripts[0][2].includes("keptIsbn13="),
  "Les deux variantes ISBN ne doivent pas être perdues lors de l'enregistrement d'un livre.");
assert.ok(inlineScripts[0][2].includes("configured.openLibrary?[['Open Library',searchOpenLibraryBookSummary]]") &&
  inlineScripts[0][2].includes("configured.bnf?[['BnF',searchBnfBookSummary]]"),
  "La recherche de résumé individuelle doit respecter les sources activées.");
assert.ok(inlineScripts[0][2].includes("result.successfulSources>0&&mappedGenres.length"), "Un scan sans thème reconnu ne doit pas effacer les thèmes existants.");
assert.ok(inlineScripts[0][2].includes("searchGoogleBookGenreSubjects(queryBook)") &&
  inlineScripts[0][2].includes("searchOpenLibraryGenreSubjects(queryBook)") &&
  inlineScripts[0][2].includes("searchBnfGenreSubjects(queryBook)"),
  "La relance individuelle des thèmes doit réutiliser les trois moteurs de classement.");
assert.ok(worker.includes("const COVER_CACHE = 'reliure-covers-v1'") && worker.includes("MAX_CACHED_COVERS = 300"),
  "Le cache local des couvertures est absent ou sa limite a changé.");

console.log("Contrôle Reliure réussi : scripts valides, HTML cohérent, navigation et actions présentes, cache PWA synchronisé.");
