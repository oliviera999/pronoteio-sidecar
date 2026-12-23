/**
 * Content of the received information and surveys (audit of 22/12/2026): the list of PageActualites carries neither the
 * text nor the questions; the web client reads them with a second PageActualites (genreRequeteActualite 1, the mode of
 * the list and the whole item) when an item is opened. The fake server below answers in that shape (names of the
 * members read in the client 2026.2.9 of the demonstration), with generated data.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RateLimitedError } from "../src/errors.js";
import { news, newsDetails, newsResults } from "../src/teacher/news.js";
import { writeNews, writeNewsResponse } from "../src/teacher/newsWrite.js";
import { rememberUserData } from "../src/pronote/userdata.js";
import { fakeSession } from "./fake-session.js";

const list = (items: any[]) => ({ _T: 24, V: items });
const html = (text: string) => ({ _T: 21, V: text });
const question = (rank: number, genre: number, text: string, more: Record<string, unknown> = {}) => ({
  N: `66#q${rank}`, L: `Question ${rank}`, rang: rank, genreReponse: genre, texte: html(text),
  listeChoix: list([]), listePiecesJointes: list([]), reponse: { _T: 24, V: { N: "0", avecReponse: false } }, ...more,
});
const choices = list([{ L: "Oui", rang: 1 }, { L: "Non", rang: 2 }, { L: "Autre", rang: 3, estReponseLibre: true }]);

/** Item as the list gives it: no listeQuestions, only informationListeContenu. */
const listed = (key: string, title: string, survey = false, more: Record<string, unknown> = {}) => ({
  L: title, N: `65#${key}`, reponseAnonyme: false, estInformation: !survey, estSondage: survey, lue: false,
  dateDebut: { _T: 7, V: "10/12/2026" }, dateFin: { _T: 7, V: "31/12/2099" }, auteur: "DIRECTION",
  informationListeContenu: { avecPJ: false, aToutRepondu: false, avecCommandeVisuResultat: false }, ...more,
});

const DETAILS: Record<string, any> = {
  "65#a": { listeQuestions: list([question(1, 4, "<p>Réunion en salle 12.</p>")]) },
  "65#b": { listeQuestions: list([question(1, 0, "<p>Note de service</p>", { listePiecesJointes: list([{ L: "note.pdf", N: "67#d1", G: 1 }]) })]) },
  "65#c": { listeQuestions: list([
    question(1, 2, "<p>Présent ?</p>", { listeChoix: choices, reponse: { _T: 24, V: { N: "68#1", avecReponse: true, valeurReponse: { _T: 8, V: "[1]" } } } }),
    question(2, 3, "<p>Quels jours ?</p>", { listeChoix: choices }),
    question(3, 1, "<p>Remarques</p>", { tailleReponse: 200 }),
  ]) },
};

/** Server with a state: only SaisieActualites changes "lue", as the client does it in a separate write. */
const server = (over: Record<string, any> = {}) => {
  const items = [listed("a", "Réunion"), listed("b", "Note"), listed("c", "Sondage", true)];
  const fake = fakeSession({
    PageActualites: (data: any) => {
      if (data.genreRequeteActualite === 1) {
        assert.equal(data.modeAffActu, 0, "the mode the item was listed in");
        assert.equal(data.actualite.estSondage !== undefined && data.actualite.L !== undefined, true, "the whole item, not { N }");
        return { genreRequeteActualite: 1, detailsActualite: structuredClone(DETAILS[data.actualite.N]) };
      }
      return { listeModesAff: [{ G: 0, listeActualites: list(structuredClone(items)) }] };
    },
    SaisieActualites: (data: any) => {
      for (const sent of data.listeActualites) items.find((item) => item.N === sent.N)!.lue = sent.lue;
      return {};
    },
    ...over,
  });
  return fake;
};
const idsOf = async (fake: any) => (await news(fake)).items.map((item) => item.id);

test("the list says that the content was not read instead of giving an empty text as if it were the content", async () => {
  const items = (await news(server())).items;
  assert.deepEqual(items.map((item) => item.contentRead), [false, false, false]);
});

test("details: text, attachment, acknowledgement, single, multiple and free questions, answer already given", async () => {
  const fake = server();
  const result = await newsDetails(fake, await idsOf(fake));
  assert.deepEqual(result.items.map((item) => item.contentRead), [true, true, true]);
  const [plain, note, survey] = result.items;
  assert.equal(plain.text, "<p>Réunion en salle 12.</p>");
  assert.equal(plain.questions[0].kind, "none");
  assert.equal(note.questions[0].kind, "ack");
  assert.equal(note.attachments[0].name, "note.pdf");
  assert.deepEqual(survey.questions.map((item) => item.kind), ["single", "multiple", "text"]);
  assert.deepEqual(survey.questions[0].choices.map((choice) => [choice.rank, choice.label, choice.free]), [[1, "Oui", false], [2, "Non", false], [3, "Autre", true]]);
  assert.deepEqual(survey.questions[0].answer?.choices, [1]);
  assert.equal(survey.questions[1].answer, null);
  assert.equal(survey.questions[2].maxLength, 200);
  assert.ok(!JSON.stringify(result.items.map((item) => ({ ...item, attachments: [] }))).includes("65#"), "no raw id");
});

test("reading a content never marks the item as read: no write sent, state read again unchanged", async () => {
  const fake = server();
  const ids = await idsOf(fake);
  const result = await newsDetails(fake, ids);
  assert.ok(fake.calls.every((call) => call.name === "PageActualites"));
  assert.deepEqual((await news(fake)).items.map((item) => item.read), [false, false, false]);
  assert.equal(result.readStateChecked, true);
  assert.deepEqual(result.markedRead, []);
});

test("an item that Pronote itself marks as read when it is opened is announced", async () => {
  let opened = false;
  const fake = fakeSession({ PageActualites: (data: any) => {
    if (data.genreRequeteActualite === 1) {
      opened = true;
      return { genreRequeteActualite: 1, detailsActualite: DETAILS["65#a"] };
    }
    return { listeModesAff: [{ G: 0, listeActualites: list([{ ...listed("a", "Réunion"), lue: opened }]) }] };
  } });
  const ids = await idsOf(fake);
  const result = await newsDetails(fake, ids);
  assert.deepEqual(result.markedRead, ids);
});

test("a content that cannot be read is given with its reason, the others are kept", async () => {
  const base = server();
  const ids = await idsOf(base);
  const fake = fakeSession({ PageActualites: (data: any) => {
    if (data.genreRequeteActualite !== 1) return { listeModesAff: [{ G: 0, listeActualites: list([listed("a", "Réunion"), listed("b", "Note"), listed("c", "Sondage", true)]) }] };
    if (data.actualite.N === "65#a") return { Erreur: { Titre: "Vos droits sont insuffisants" } };
    if (data.actualite.N === "65#b") return { genreRequeteActualite: 1 };
    return { genreRequeteActualite: 1, detailsActualite: DETAILS["65#c"] };
  } });
  const result = await newsDetails(fake, [...ids, "n:absente"]);
  assert.deepEqual(result.items.map((item) => item.id), [ids[2]]);
  assert.deepEqual(result.failed, [
    { id: ids[0], reason: "access_denied" }, { id: ids[1], reason: "format" }, { id: "n:absente", reason: "not_found" },
  ]);
});

test("limited by the queue: the contents read are given with the remaining ids", async () => {
  let count = 0;
  const fake = server();
  const ids = await idsOf(fake);
  const limited = server({ PageActualites: (data: any) => {
    if (data.genreRequeteActualite === 1) {
      if (++count > 1) throw new RateLimitedError(3);
      return { genreRequeteActualite: 1, detailsActualite: DETAILS[data.actualite.N] };
    }
    return { listeModesAff: [{ G: 0, listeActualites: list([listed("a", "Réunion"), listed("b", "Note"), listed("c", "Sondage", true)]) }] };
  } });
  const result = await newsDetails(limited, ids);
  assert.equal(result.items.length, 1);
  assert.deepEqual(result.remaining, ids.slice(1));
  assert.ok(result.retry_after >= 3);
});

test("results of a survey: wording and choices of the content, counts of the cumulated lines of Pronote", async () => {
  // Shape read by the client: listeRepondant holds cumulated lines (valeurCumul by rank, nbRecue, nbAttendue), and the
  // question of the results carries neither its wording nor its choices.
  const fake = server({ PageActualitesResultats: (data: any) => {
    assert.ok(data.actualite.listeQuestions, "the item with its content, as the client sends it");
    return { listeQuestions: list([
      { N: "66#q2", L: "Question 2", listeRepondant: list([
        { L: "3A", estCumul: true, NumeroArticleLigne: 1, NumeroArticlePere: 0, nbRecue: 3, nbAttendue: 5, valeurCumul: [0, 2, 1, 1] },
        { L: "Répondant A", estCumul: false, NumeroArticleLigne: 2, NumeroArticlePere: 1, repondu: true, domaineReponse: { _T: 8, V: "[1,3]" }, texteReponse: "Le lundi", libelleClasse: "3A" },
        { L: "Répondant B", estCumul: false, NumeroArticleLigne: 3, NumeroArticlePere: 1, repondu: false },
        { L: "3B", estCumul: true, NumeroArticleLigne: 4, NumeroArticlePere: 0, nbRecue: 1, nbAttendue: 2, valeurCumul: [0, 0, 1, 0] },
      ]) },
      { N: "66#q3", L: "Question 3", listeRepondant: list([
        { L: "3A", estCumul: true, NumeroArticleLigne: 1, NumeroArticlePere: 0, nbRecue: 1, nbAttendue: 5, valeurCumul: [] },
        { L: "Répondant A", NumeroArticleLigne: 2, NumeroArticlePere: 1, repondu: true, texteReponse: "Rien à signaler" },
      ]) },
    ]) };
  } });
  const ids = await idsOf(fake);
  const results = await newsResults(fake, ids[2]);
  const [days, notes] = results.questions;
  assert.equal(days.id, "q2", "matched by its number, not by its position");
  assert.equal(days.text, "<p>Quels jours ?</p>");
  assert.equal(days.kind, "multiple");
  assert.deepEqual(days.choices, [{ rank: 1, label: "Oui", count: 2 }, { rank: 2, label: "Non", count: 2 }, { rank: 3, label: "Autre", count: 1 }]);
  assert.equal(days.total, 7);
  assert.equal(days.answered, 4);
  assert.deepEqual(notes.texts, ["Rien à signaler"]);
  assert.equal(notes.kind, "text");
  assert.ok(!JSON.stringify(results).includes("Répondant"), "no name without nominative");
  const named = await newsResults(fake, ids[2], true);
  assert.deepEqual(named.questions[0].respondents.map((who) => [who.label, who.class, who.answer?.choices]), [["Répondant A", "3A", [1, 3]]]);
});

test("the answer to a survey is planned with the questions of the content, and proved by reading them again", async () => {
  const answered = structuredClone(DETAILS["65#c"]);
  let saved = false;
  const fake = server({
    PageActualites: (data: any) => (data.genreRequeteActualite === 1
      ? { genreRequeteActualite: 1, detailsActualite: saved ? answered : DETAILS["65#c"] }
      : { listeModesAff: [{ G: 0, listeActualites: list([listed("c", "Sondage", true, { lue: saved })]) }] }),
    SaisieActualites: () => { saved = true; return {}; },
  });
  rememberUserData(fake, { tabs: null });
  const [id] = await idsOf(fake);
  const plan = await writeNewsResponse(fake, id, { answers: [{ question: "q2", choices: [1, 2] }] }, true);
  assert.equal(plan.before.questions.length, 3);
  assert.deepEqual(plan.after.questions[1].answer?.choices, [1, 2]);
  answered.listeQuestions.V[1].reponse.V = { N: "68#2", avecReponse: true, valeurReponse: { _T: 8, V: "[1,2]" } };
  const done = await writeNewsResponse(fake, id, { answers: [{ question: "q2", choices: [1, 2] }] }, false);
  assert.equal(done.written, true);
});

test("changing the title of a draft keeps its content: it is read before the write", async () => {
  const draft = listed("d", "Brouillon", false, { estAuteur: true, publie: false, etatPublication: 3 });
  const fake = fakeSession({
    PageActualites: (data: any) => {
      if (data.genreRequeteActualite === 1) {
        assert.equal(data.modeAffActu, 2);
        return { genreRequeteActualite: 1, detailsActualite: { listeQuestions: list([question(1, 4, "<p>Texte gardé</p>")]) } };
      }
      return { listeModesAff: [{ G: 2, listeActualites: list([draft]) }] };
    },
    DonneesEditionInformation: () => ({ tailleMaxTitre: 200, tailleMaxReponse: 500 }),
  });
  rememberUserData(fake, { tabs: null });
  const id = (await news(fake, "drafts")).items[0].id;
  const plan = await writeNews(fake, { mode: "update", id, title: "Nouveau titre" }, true);
  assert.equal((plan.request.listeActualites as any[])[0].listeQuestions[0].texte.V, "<p>Texte gardé</p>");
  assert.equal(plan.before?.text, "<p>Texte gardé</p>");
});
