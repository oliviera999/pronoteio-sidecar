import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import forge from "node-forge";
import { deflateRaw } from "pako";
import type { SessionHandle } from "pawnote";
import { decodePayload, encrypt } from "../src/pronote/request.js";
import { rememberUserData } from "../src/pronote/userdata.js";
import { commentsFromPage, generalFromPage, reportComments } from "../src/teacher/comments.js";
import { reportFromAnswer } from "../src/teacher/reports.js";
import { fakeSession, type FakeCall } from "./fake-session.js";
import "./helpers/app.js";

const { buildApp, createSession, get } = await import("./helpers/app.js");

/*
 * Lot A2 (mood_prod, chantier 0.4.0) : « première lettre perdue à la lecture ». Le 29/11/2026, quatre appréciations de
 * collègues sont revenues sans leur première lettre (« lia fait preuve… », « lève volontaire… », « … confiance. lève
 * investi… »). Chaque texte ci-dessous commence comme un cas suspect : majuscule accentuée, retour à la ligne, <br>,
 * espace insécable, U+FEFF, forme décomposée, entité HTML, lettre simple, « É » après un point. Il est suivi de bout en
 * bout : charge utile chiffrée et compressée de Pronote → onglet 25 (PageApprBulletin), onglet 27
 * (PageAppreciationsGenerales), pied et matières de PageBulletins → route GET /reports/comments. Textes inventés, noms
 * générés (ELEVE E01…). Le fichier fixtures/first-letter-comments.json est la réponse de la route : il sert aussi
 * d'entrée aux tests PHP de mood_prod (local_olutionmcp, test de get_pronote_report_comments).
 */
export const CASES: { key: string; text: string }[] = [
  { key: "upper-e-acute", text: "Élève sérieux et investi." },
  { key: "upper-a-grave", text: "À noter, des progrès réguliers." },
  { key: "upper-c-cedilla", text: "Ça progresse nettement." },
  { key: "upper-e-grave", text: "Ère nouvelle pour cet élève." },
  { key: "upper-e-circumflex", text: "Être plus régulier serait utile." },
  { key: "after-lf", text: "\nÉlève attentif." },
  { key: "after-crlf", text: "\r\nÉlève attentif." },
  { key: "after-br", text: "<br>Élève attentif." },
  { key: "after-br-slash", text: "Bon trimestre.<br/>Élève attentif." },
  { key: "after-nbsp", text: " Élève attentif." },
  { key: "after-bom", text: "﻿Élève attentif." },
  { key: "after-zwsp", text: "​Élève attentif." },
  { key: "decomposed", text: "Élève attentif." },
  { key: "entity", text: "&Eacute;l&egrave;ve s&eacute;rieux." },
  { key: "plain-letter", text: "Bon trimestre, continuez ainsi." },
  { key: "after-period", text: "Nous vous faisons confiance.\nÉlève investi dans son rôle de délégué." },
  { key: "after-period-space", text: "Nous vous faisons confiance. Élève investi dans son rôle de délégué." },
];

const label = (index: number) => `ELEVE E${String(index + 1).padStart(2, "0")}`;
const typed = <T>(items: T[]) => ({ _T: 24, V: items });
const student = (index: number) => ({ _T: 24, V: { N: `46#e${index + 1}`, G: 4, L: label(index) } });
const cell = (text: string) => ({ _T: 24, V: { N: "17#a", G: 1, L: text, editable: true, cloture: false } });
const period = { N: "1#t1", L: "Trimestre 1", G: 2 };

/** Onglet 25 : une ligne par cas, et l'appréciation de classe sur le cas « É après un point ». */
const servicePage = {
  strInfoCloture: "",
  appreciationClasse: { _T: 24, V: { N: "17#c", G: 1, titre: "Classe", appreciation: CASES[15].text, editable: true } },
  listeLignes: typed(CASES.map((item, index) => ({ eleve: student(index), appA: cell(item.text) }))),
};

/** Onglet 27 : générale de chaque élève ; le cas pair dans « L », le cas impair dans « appreciation » (forme réelle). */
const generalPage = {
  listeLignes: typed(CASES.map((item, index) => ({
    eleve: student(index),
    appreciationGle: { _T: 24, V: index % 2 === 0 ? { N: "17#g", G: 2, L: item.text, editable: true }
      : { N: "17#g", G: 2, titre: "Appréciation générale", appreciation: item.text, editable: true } },
  }))),
};

/** PageBulletins d'un élève : appréciation de la matière (collègue) et pied (générale, conseil). */
const bulletin = (index: number) => ({
  ListeServices: typed([{ L: "PHILOSOPHIE", MoyenneEleve: { _T: 10, V: "12,00" },
    ListeAppreciations: typed([{ N: "1#p", L: CASES[index].text }]) }]),
  ObjetListeAppreciations: { _T: 24, V: { ListeAppreciations: typed([
    { G: 0, Intitule: "Appréciation générale", L: CASES[index].text },
    { G: 1, Intitule: "Conseil de classe", L: CASES[index].text },
  ]) } },
});

const session = (extra: Record<string, (data: any, call: FakeCall) => any> = {}) => {
  const fake = fakeSession({
    ListePeriodes: () => ({ listePeriodes: typed([period]), periodeParDefaut: { _T: 24, V: period } }),
    ListeServices: () => ({ services: typed([{ N: "5#es", matiere: { _T: 24, V: { N: "9#es", L: "ENSEIGNEMENT SCIENTIFIQUE" } },
      classe: { _T: 24, V: { N: "2#t06", L: "T06", G: 1 } } }]) }),
    PageApprBulletin: () => servicePage,
    ListeAppreciations: () => ({ liste: typed([{ N: "50#k2", G: 2, L: "Appréciation générale" }]) }),
    PageAppreciationsGenerales: () => generalPage,
    ListeEleves: () => ({ listeEleves: typed(CASES.map((_, index) => student(index).V)) }),
    PageBulletins: (data) => bulletin(Number(String(data?.eleve?.N ?? "").replace("46#e", "")) - 1),
    ...extra,
  });
  rememberUserData(fake, { resources: [{ id: "2#t06", label: "T06", genre: 1 as const, taught: true, principal: true }],
    tabs: [13, 23, 25, 27] });
  return fake;
};

test("A2 : les quatre modes de décodage de Pronote rendent chaque texte octet pour octet", () => {
  const answer = { data: servicePage };
  const json = JSON.stringify(answer);
  const toBytes = (array: Uint8Array) => Array.from(array, (byte) => String.fromCharCode(byte)).join("");
  const handle = (skipCompression: boolean, skipEncryption: boolean) => ({
    instance: { version: [2026, 2, 8] },
    information: { aesKey: "0123456789abcdef", aesIV: "fedcba9876543210", skipCompression, skipEncryption, order: 0 },
  }) as unknown as SessionHandle;
  const md5 = (bytes: string) => forge.md.md5.create().update(bytes).digest().bytes();
  const deflated = toBytes(deflateRaw(new TextEncoder().encode(json)));
  const utf8 = forge.util.encodeUtf8(json);
  const modes: [string, SessionHandle, unknown][] = [
    ["chiffré et compressé", handle(false, false), encrypt(deflated, md5("0123456789abcdef"), md5("fedcba9876543210"))],
    ["compressé seulement", handle(false, true), forge.util.bytesToHex(deflated)],
    ["chiffré seulement", handle(true, false), encrypt(utf8, md5("0123456789abcdef"), md5("fedcba9876543210"))],
    ["en clair", handle(true, true), json],
  ];
  for (const [name, session, secure] of modes) {
    assert.deepEqual(decodePayload(session, secure), answer, name);
  }
});

test("A2 : onglets 25 et 27, chaque texte rendu tel que Pronote l'envoie (aucune lettre perdue)", () => {
  const service = commentsFromPage(servicePage);
  assert.deepEqual(service.students.map((line) => line.comment), CASES.map((item) => item.text));
  assert.equal(service.classComment, CASES[15].text);
  const general = generalFromPage(generalPage);
  assert.deepEqual(CASES.map((_, index) => general.get(label(index))), CASES.map((item) => item.text));
});

test("A2 : pied et matières de PageBulletins, chaque texte rendu (blancs de tête et de fin seuls retirés)", () => {
  CASES.forEach((item, index) => {
    const report = reportFromAnswer(bulletin(index), { id: `e:${label(index)}`, label: label(index) }, "Trimestre 1");
    assert.deepEqual(report.comments.map((comment) => comment.text), [item.text.trim(), item.text.trim()], item.key);
    assert.deepEqual(report.subjects[0].comments, [item.text.trim()], item.key);
    // La première lettre visible est toujours là : rien d'autre que des blancs (au sens de String.trim) n'est retiré.
    assert.ok(item.text.endsWith(report.comments[0].text), item.key);
  });
});

test("A2 : reportComments, rubriques et bulletins, rend chaque texte intact", async () => {
  const kinds = await reportComments(session(), "c:T06", "p:Trimestre 1");
  assert.deepEqual(kinds.students.map((row) => [row.comment, row.general]), CASES.map((item) => [item.text, item.text]));
  assert.equal(kinds.classComment, CASES[15].text);
  const fromReports = await reportComments(session({ ListeAppreciations: () => ({ liste: typed([]) }) }), "c:T06", "p:Trimestre 1",
    { offset: 0, limit: 20 });
  assert.equal(fromReports.general.source, "reportcards");
  assert.deepEqual(fromReports.students.map((row) => row.general), CASES.map((item) => item.text.trim()));
});

test("A2 : route GET /reports/comments, la réponse JSON est la fixture partagée avec mood_prod", async () => {
  const app = await buildApp({ logger: false });
  const id = createSession(session(), { key: "route-a2", login: { url: "https://demo.example/pronote", username: "prof-a2", deviceuuid: "d" } });
  const answer = await get(app, "/reports/comments?resource=c%3AT06&period=p%3ATrimestre%201", id);
  assert.equal(answer.statusCode, 200);
  const body = answer.json();
  assert.deepEqual(body.students.map((row: { comment: string }) => row.comment), CASES.map((item) => item.text));
  // Octets de la réponse HTTP : « É » part en UTF-8 (C3 89), jamais échappé ni coupé.
  assert.ok(answer.rawPayload.includes(Buffer.from("Élève sérieux", "utf8")));
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/first-letter-comments.json", import.meta.url), "utf8"));
  assert.deepEqual(body, fixture);
  await app.close();
});
