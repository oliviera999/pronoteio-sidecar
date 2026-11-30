import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/*
 * 0.19.0 (lot A3 du chantier « appréciations 0.4.0 », D48) : appréciations de bulletin des années précédentes,
 * GET /reports/past-comments?year&class&period. La requête réelle de l'onglet 227 n'a PAS été capturée : la chaîne est
 * écrite à blanc, sur une fixture INVENTÉE (test/fixtures/past-comments-notvalidated.json, forme supposée, élèves et
 * professeurs fictifs). Jamais de connexion à Pronote : session simulée (fake-session.ts).
 *
 * Le fichier de fonctions donné en exemple est chargé comme en production (PRONOTEIO_FUNCTIONS_FILE) AVANT tout import
 * du code : il ne nomme aucune des trois fonctions de la chaîne, la route doit donc rester « capture_missing ».
 */
const exampleFile = new URL("../pronote-functions.example.json", import.meta.url).pathname;
process.env.PRONOTEIO_FUNCTIONS_FILE = exampleFile;

const { buildApp, createSession, get } = await import("./helpers/app.js");
const { isWriteFunction } = await import("../src/context.js");
const { functions } = await import("../src/teacher/functions.js");
const { PAST_COMMENT_FUNCTIONS, pastComments, pastCommentsCaptured, pastItemsFromAnswer, sameTeacher } = await import("../src/teacher/pastComments.js");
const { PAST_FUNCTIONS, pastFixture, pastSession, withPastFunctions } = await import("./helpers/past-comments-fixtures.js");

type Fake = ReturnType<typeof pastSession>;

const login = (name: string) => ({ key: `past-${name}`, login: { url: "https://demo.example/pronote", username: `prof-${name}`, deviceuuid: "d" } });
const ALL = "/reports/past-comments?year=y%3A2025-2026&class=c%3AT06&period=p%3ATrimestre%201";
const MISSING = { available: false, reason: "capture_missing", validated: false, years: [], classes: [], periods: [], items: [] };
const YEARS = [{ id: "y:2025-2026", label: "2025-2026" }, { id: "y:2024-2025", label: "2024-2025" }];
const CLASSES = [{ id: "c:T06", name: "T06" }, { id: "c:T11", name: "T11" }, { id: "c:205", name: "205" }];
const PERIODS = [{ id: "p:Trimestre 1", name: "Trimestre 1" }, { id: "p:Trimestre 2", name: "Trimestre 2" }, { id: "p:Trimestre 3", name: "Trimestre 3" }];
const ES = "ENSEIGNEMENT SCIENTIFIQUE";
const ITEMS = [
  { student: "ELEVE E01", kind: "subject", subject: ES, author: "PROF A", own: true, text: "Trimestre solide, une participation régulière et pertinente." },
  { student: "ELEVE E01", kind: "subject", subject: "PHILOSOPHIE", author: "PROF B", own: false, text: "Des analyses fines, à développer davantage à l'écrit." },
  // Two teachers for one service: who wrote the comment is not known, "own" stays false.
  { student: "ELEVE E01", kind: "subject", subject: "EPS", author: "PROF A, PROF D", own: false, text: "Engagement constant dans toutes les activités." },
  { student: "ELEVE E01", kind: "general", subject: "", author: "PROF A", own: true, text: "Excellent trimestre, félicitations du conseil de classe." },
  { student: "ELEVE E02", kind: "subject", subject: ES, author: "PROF A", own: true, text: "Ensemble correct ; le travail personnel doit gagner en régularité." },
  { student: "ELEVE E02", kind: "subject", subject: "HISTOIRE-GEOGRAPHIE", author: "PROF C", own: false, text: "Bon trimestre, des connaissances solides." },
  // No teacher named by the service, no author named by the general comment: "" and own false.
  { student: "ELEVE E02", kind: "subject", subject: "ANGLAIS LV1", author: "", own: false, text: "Participation trop discrète à l'oral." },
  { student: "ELEVE E02", kind: "general", subject: "", author: "", own: false, text: "Trimestre satisfaisant, à confirmer." },
  // E03: the empty comment of its first service is left out; the council comment is the general one, the CPE one is not.
  { student: "ELEVE E03", kind: "subject", subject: "PHILOSOPHIE", author: "PROF B", own: false, text: "Résultats fragiles, il faut reprendre les méthodes." },
  { student: "ELEVE E03", kind: "general", subject: "", author: "PROF B", own: false, text: "Le conseil attend un sursaut au prochain trimestre." },
];

/** Every call recorded by the fake sessions of this file: none may be a write (last test). */
const everyCall: { name: string }[] = [];
const session = (...args: Parameters<typeof pastSession>): Fake => {
  const fake = pastSession(...args);
  const record = fake.calls.push.bind(fake.calls);
  fake.calls.push = (...items) => {
    everyCall.push(...items);
    return record(...items);
  };
  return fake;
};

test("(a) capture missing: capture_missing and not one request to Pronote, with the functions file of the example", async () => {
  // The example file is the one loaded, and it names none of the three functions.
  const example = JSON.parse(readFileSync(exampleFile, "utf8"));
  assert.equal(functions.pastReports.name, example.pastReports.name);
  for (const key of PAST_COMMENT_FUNCTIONS) {
    assert.equal(key in example, false, `${key} must not be declared in pronote-functions.example.json before the capture`);
    assert.equal(functions[key].name, "");
  }
  assert.equal(pastCommentsCaptured(), false);

  const app = await buildApp({ logger: false });
  const fake = session();
  const id = createSession(fake, login("a"));
  for (const url of ["/reports/past-comments", "/reports/past-comments?year=y%3A2025-2026", "/reports/past-comments?year=y%3A2025-2026&class=c%3AT06", ALL,
    "/reports/past-comments?year=y%3Ainconnue&class=c%3AInconnue&period=p%3AInconnue"]) {
    const answer = await get(app, url, id);
    assert.equal(answer.statusCode, 200, url);
    assert.deepEqual(answer.json(), MISSING, url);
  }
  assert.equal(fake.calls.length, 0, "no request to Pronote");
  assert.deepEqual(await pastComments(fake, {}), MISSING);

  // Two functions out of three declared: still missing, still nothing sent.
  await withPastFunctions(async () => {
    assert.equal(pastCommentsCaptured(), false);
    assert.deepEqual((await get(app, ALL, id)).json(), MISSING);
  }, { pastYearsList: PAST_FUNCTIONS.pastYearsList, pastStudentsList: PAST_FUNCTIONS.pastStudentsList });
  // A key named after a function that writes is not a capture of a read: still missing, nothing sent.
  await withPastFunctions(async () => {
    assert.equal(pastCommentsCaptured(), false);
    assert.deepEqual((await get(app, ALL, id)).json(), MISSING);
  }, { ...PAST_FUNCTIONS, pastReportCard: { name: "SaisieAppreciation", onglet: 227 } });
  assert.equal(fake.calls.length, 0, "no request to Pronote");
  // After the helper, nothing stays declared.
  assert.equal(pastCommentsCaptured(), false);

  // Same authentication as the other read routes: a session, a signature.
  const noSession = await get(app, ALL);
  assert.deepEqual([noSession.statusCode, noSession.json().code], [401, "session_expired"]);
  const unsigned = await app.inject({ method: "GET", url: ALL, headers: { "x-pronoteio-session": id } });
  assert.equal(unsigned.statusCode, 401);
  assert.equal(fake.calls.length, 0);
  await app.close();
});

test("(b) functions declared, invented fixture: years, then classes, then periods, then the comments", async () => {
  assert.equal(pastFixture.__fixture.validated, false);
  assert.equal(pastFixture.__fixture.notvalidated, true);
  const app = await buildApp({ logger: false });
  const fake = session();
  const id = createSession(fake, login("b"));
  await withPastFunctions(async () => {
    assert.equal(pastCommentsCaptured(), true);
    const base = { available: true, reason: "", validated: false };

    const years = await get(app, "/reports/past-comments", id);
    assert.equal(years.statusCode, 200);
    assert.deepEqual(years.json(), { ...base, years: YEARS, classes: [], periods: [], items: [] });
    assert.deepEqual(fake.calls.map((call) => [call.name, call.onglet, call.data]), [["ListeAnneesBIA", 227, {}]]);

    fake.calls.length = 0;
    const classes = await get(app, "/reports/past-comments?year=y%3A2025-2026", id);
    assert.deepEqual(classes.json(), { ...base, years: YEARS, classes: CLASSES, periods: [], items: [] });
    assert.deepEqual(fake.calls.map((call) => call.name), ["ListeAnneesBIA", "ListeElevesBIA"]);
    assert.deepEqual(fake.calls[1].data, { annee: { N: "300#a2025", L: "2025-2026" } });
    // The other year has its own classes.
    const older = await get(app, "/reports/past-comments?year=y%3A2024-2025", id);
    assert.deepEqual(older.json().classes, [{ id: "c:T06", name: "T06" }, { id: "c:205", name: "205" }]);

    fake.calls.length = 0;
    const periods = await get(app, "/reports/past-comments?year=y%3A2025-2026&class=c%3AT06", id);
    assert.deepEqual(periods.json(), { ...base, years: YEARS, classes: CLASSES, periods: PERIODS, items: [] });
    assert.deepEqual(fake.calls.map((call) => call.name), ["ListeAnneesBIA", "ListeElevesBIA", "ListeElevesBIA"]);
    assert.deepEqual(fake.calls[2].data, { annee: { N: "300#a2025", L: "2025-2026" }, classe: { N: "23#bt06", G: 1, L: "T06" } });

    fake.calls.length = 0;
    const all = await get(app, ALL, id);
    assert.equal(all.statusCode, 200);
    assert.deepEqual(all.json(), { ...base, years: YEARS, classes: CLASSES, periods: PERIODS, items: ITEMS });
    assert.deepEqual(fake.calls.map((call) => [call.name, call.onglet]), [["ListeAnneesBIA", 227], ["ListeElevesBIA", 227], ["ListeElevesBIA", 227], ["BulletinBIA", 227]]);
    assert.deepEqual(fake.calls[3].data, {
      annee: { N: "300#a2025", L: "2025-2026" }, classe: { N: "23#bt06", G: 1, L: "T06" }, periode: { N: "105#bt1", G: 2, L: "Trimestre 1" },
      avecNotes: false, avecCompetences: false,
      listeElevesBIA: { _T: 24, V: [1, 2, 3, 4].map((n) => ({ N: `4#bia${n}`, G: 4, L: `ELEVE E0${n}` })) },
    });
    // own true and false, a general comment, and nothing but the two kinds.
    const items = all.json().items as typeof ITEMS;
    assert.equal(items.some((item) => item.own && item.kind === "subject"), true);
    assert.equal(items.some((item) => item.own && item.kind === "general"), true);
    assert.equal(items.some((item) => !item.own && item.author !== ""), true);
    assert.deepEqual([...new Set(items.map((item) => item.kind))].sort(), ["general", "subject"]);
    assert.equal(items.filter((item) => item.kind === "general").every((item) => item.subject === ""), true);
    assert.equal(JSON.stringify(items).includes("retards"), false, "the CPE comment is not a general comment");

    // A period without report card, a class without student (no BulletinBIA asked): available, nothing.
    const empty = await get(app, "/reports/past-comments?year=y%3A2025-2026&class=c%3AT06&period=p%3ATrimestre%202", id);
    assert.deepEqual([empty.statusCode, empty.json().available, empty.json().items], [200, true, []]);
    fake.calls.length = 0;
    const nobody = await get(app, "/reports/past-comments?year=y%3A2025-2026&class=c%3AT11&period=p%3ATrimestre%201", id);
    assert.deepEqual([nobody.json().available, nobody.json().items], [true, []]);
    assert.equal(fake.calls.some((call) => call.name === "BulletinBIA"), false);

    // Unknown identifiers and missing levels: the errors of the other routes (404 <kind>_not_found, 400 <level>_required).
    const errors: [string, number, string, string][] = [
      ["/reports/past-comments?year=y%3A2019-2020", 404, "year_not_found", "not_found"],
      ["/reports/past-comments?year=y%3A2025-2026&class=c%3AT99", 404, "class_not_found", "not_found"],
      ["/reports/past-comments?year=y%3A2025-2026&class=c%3AT06&period=p%3ASemestre%201", 404, "period_not_found", "not_found"],
      ["/reports/past-comments?class=c%3AT06", 400, "year_required", "validation_failed"],
      ["/reports/past-comments?year=y%3A2025-2026&period=p%3ATrimestre%201", 400, "class_required", "validation_failed"],
      [`/reports/past-comments?year=${"x".repeat(101)}`, 400, "invalid_request", "validation_failed"],
    ];
    for (const [url, status, error, code] of errors) {
      const answer = await get(app, url, id);
      assert.deepEqual([answer.statusCode, answer.json().error, answer.json().code], [status, error, code], url);
    }
  });
  await app.close();
});

test("(b) own: the holder of the account, compared without civility, accents nor case, initial of the first name allowed", () => {
  assert.equal(sameTeacher("PROF A", "PROF A"), true);
  assert.equal(sameTeacher("M. PROF A", "prof a"), true);
  assert.equal(sameTeacher("PROF A", "PROF B"), false);
  // As the report cards name the teachers ("M. DUPONT J."), fictitious names.
  assert.equal(sameTeacher("M. DUPONT J.", "DUPONT Jean"), true);
  assert.equal(sameTeacher("DUPONT Jean", "Mme DUPONT J."), true);
  assert.equal(sameTeacher("M. DUPONT J.", "DUPONT Paul"), false);
  assert.equal(sameTeacher("M. DUPONT J.", "DURAND Jean"), false);
  assert.equal(sameTeacher("Mme LEFÈVRE-MARTIN É.", "LEFEVRE MARTIN Élise"), true);
  assert.equal(sameTeacher("DUPONT", "DUPONT Jean"), false);
  assert.equal(sameTeacher("", "DUPONT Jean"), false);
  assert.equal(sameTeacher("M.", "Mme"), false);

  // One report card alone (not in a list); the holder named with its first name, the card with an initial.
  const card = { eleve: { _T: 24, V: { L: "ELEVE E09" } }, ListeServices: { _T: 24, V: [{ L: "SVT", ListeProfesseurs: { _T: 24, V: [{ L: "Mme DUPONT J." }] },
    ListeAppreciations: { _T: 24, V: [{ L: " Bon trimestre. " }, { L: "" }] } }] } };
  assert.deepEqual(pastItemsFromAnswer(card, ["DUPONT Jeanne"]), [{ student: "ELEVE E09", kind: "subject", subject: "SVT", author: "Mme DUPONT J.", own: true, text: "Bon trimestre." }]);
  assert.deepEqual(pastItemsFromAnswer(card, [])?.[0].own, false);
  assert.deepEqual(pastItemsFromAnswer({ listeBulletins: { _T: 24, V: [] } }, []), []);
  assert.equal(pastItemsFromAnswer({ listeBulletins: { _T: 24, V: [{ nom: "Secret" }] } }, []), null);
  assert.equal(pastItemsFromAnswer({ autre: 1 }, []), null);
  assert.equal(pastItemsFromAnswer(null, []), null);
});

test("(c) unexpected shape, refusal, closed tab: unavailable with a reason, never a 500", async () => {
  const app = await buildApp({ logger: false });
  let seen = 0;
  const run = async (extra: Parameters<typeof pastSession>[0], url = ALL, tabs?: number[] | null) => {
    const fake = tabs === undefined ? session(extra) : session(extra, tabs);
    const id = createSession(fake, login(`c${seen++}`));
    const answer = await withPastFunctions(() => get(app, url, id));
    return { status: answer.statusCode, body: answer.json(), calls: fake.calls.map((call) => call.name) };
  };
  const secret = "Valeur secrète";

  // Years: another member, a member that is not a list, a list of anything.
  for (const answer of [{ anneesScolaires: [{ nom: secret }] }, { listeAnnees: secret }, { listeAnnees: { _T: 24, V: [secret, 12, null, { N: "300#x" }] } }]) {
    const read = await run({ ListeAnneesBIA: () => answer });
    assert.equal(read.status, 200);
    assert.deepEqual([read.body.available, read.body.reason, read.body.validated], [false, "format_unknown", false]);
    assert.deepEqual([read.body.years, read.body.classes, read.body.periods, read.body.items], [[], [], [], []]);
    assert.ok(Array.isArray(read.body.shape) && read.body.shape.length > 0);
    assert.equal(JSON.stringify(read.body).includes(secret), false, "a shape never carries a value");
    assert.deepEqual(read.calls, ["ListeAnneesBIA"], "nothing else is tried");
  }
  assert.deepEqual((await run({ ListeAnneesBIA: () => ({ anneesScolaires: [{ nom: secret }] }) })).body.shape,
    ["anneesScolaires: list[1]", "anneesScolaires[]: object", "anneesScolaires[].nom: string"]);
  // An empty list of years is understood (the demo server): available, nothing.
  const none = await run({ ListeAnneesBIA: () => ({ listeAnnees: { _T: 24, V: [] } }) }, "/reports/past-comments");
  assert.deepEqual([none.status, none.body.available, none.body.reason, none.body.years], [200, true, "", []]);

  // Classes, periods and students, report cards: what was read before is kept, the level not understood says so.
  const classes = await run({ ListeElevesBIA: (data) => (data?.classe ? pastFixture.class.T06 : { divisions: [{ L: secret }] }) });
  assert.deepEqual([classes.status, classes.body.available, classes.body.reason, classes.body.years, classes.body.classes], [200, false, "format_unknown", YEARS, []]);
  assert.deepEqual(classes.calls, ["ListeAnneesBIA", "ListeElevesBIA"]);
  const periods = await run({ ListeElevesBIA: (data) => (data?.classe ? { listePeriodes: pastFixture.class.T06.listePeriodes, inscrits: 4 } : pastFixture.classes["2025-2026"]) });
  assert.deepEqual([periods.status, periods.body.reason, periods.body.classes, periods.body.periods], [200, "format_unknown", CLASSES, []]);
  for (const answer of [{ bulletins: secret }, { listeBulletins: { _T: 24, V: [{ nom: secret, lignes: [] }] } }, { resultat: { texte: secret } }]) {
    const cards = await run({ BulletinBIA: () => answer });
    assert.deepEqual([cards.status, cards.body.available, cards.body.reason, cards.body.periods, cards.body.items], [200, false, "format_unknown", PERIODS, []]);
    assert.equal(JSON.stringify(cards.body).includes(secret), false);
    assert.equal(cards.calls.length, 4);
  }

  // Refusals of Pronote: rights (with the tab), any other error, an empty answer.
  const denied = await run({ ListeAnneesBIA: () => ({ Erreur: { Titre: "Vos droits sont insuffisants pour effectuer cette opération" } }) });
  assert.deepEqual([denied.status, denied.body.available, denied.body.reason, denied.body.onglet], [200, false, "access_denied", 227]);
  const refused = await run({ BulletinBIA: () => ({ Erreur: { Titre: `Erreur inattendue pour ${secret}` } }) });
  assert.deepEqual([refused.status, refused.body.available, refused.body.reason, refused.body.periods], [200, false, "pronote_refused", PERIODS]);
  assert.equal(JSON.stringify(refused.body).includes(secret), false, "never a message of Pronote");
  const hollow = await run({ ListeElevesBIA: () => ({}) });
  assert.deepEqual([hollow.status, hollow.body.reason, hollow.body.years], [200, "access_denied", YEARS]);
  // Tab 227 not among the tabs of the account: refused without any request; tabs not received: Pronote decides.
  const closed = await run({}, ALL, [7, 16, 23, 105]);
  assert.deepEqual([closed.status, closed.body.available, closed.body.reason, closed.body.onglet, closed.calls], [200, false, "access_denied", 227, []]);
  const unknownTabs = await run({}, ALL, null);
  assert.deepEqual([unknownTabs.status, unknownTabs.body.available, unknownTabs.body.items.length], [200, true, ITEMS.length]);
  await app.close();
});

test("(d) read only: not one write request, whatever the path", async () => {
  // The names declared by the test configuration are reads, and the route knows no write function.
  for (const key of PAST_COMMENT_FUNCTIONS) assert.equal(isWriteFunction(PAST_FUNCTIONS[key].name), false, key);
  const source = readFileSync(new URL("../src/teacher/pastComments.ts", import.meta.url), "utf8");
  assert.equal(/callPronote|sendWrite|Save"/.test(source), false, "pastComments.ts only calls read functions");
  // A fake Pronote that would accept any write: none is sent by the whole chain.
  const app = await buildApp({ logger: false });
  const fake = session({ SaisieAppreciation: () => ({ RapportSaisie: {} }) });
  const id = createSession(fake, login("d"));
  await withPastFunctions(async () => {
    for (const url of ["/reports/past-comments", "/reports/past-comments?year=y%3A2025-2026", "/reports/past-comments?year=y%3A2025-2026&class=c%3AT06", ALL]) {
      assert.equal((await get(app, url, id)).statusCode, 200);
    }
  });
  await app.close();
  assert.ok(everyCall.length > 20, "the calls of every test of this file were recorded");
  assert.deepEqual([...new Set(everyCall.map((call) => call.name))].sort(), ["BulletinBIA", "ListeAnneesBIA", "ListeElevesBIA"]);
  assert.equal(everyCall.some((call) => isWriteFunction(call.name)), false);
});
