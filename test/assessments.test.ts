import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SessionHandle } from "pawnote";
import { ServerSideError } from "pawnote";
import { rememberUserData } from "../src/pronote/userdata.js";
import { PartialReads } from "../src/partial.js";
import { assessments, fromWrittenTests, gradedFromPage, merge, plannedIdFor, writtenTestsFromAnswer } from "../src/teacher/assessments.js";
import type { PlannedAssessment } from "../src/normalise.js";
import { fakeSession as fakeTeacher } from "./fake-session.js";

const page = JSON.parse(readFileSync(new URL("./fixtures/grades-page.json", import.meta.url), "utf8"));
const from = new Date(2026, 10, 1);
const to = new Date(2026, 10, 30);

test("graded assessments of PageNotes dated in range", () => {
  const service = page.service.V;
  const items = gradedFromPage(service, page, from, to, [], new Date(2026, 10, 7));
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.source, "grades");
  assert.equal(item.title, "1er devoir");
  assert.deepEqual(item.groups, ["3A"]);
  assert.equal(item.subject, "MATHÉMATIQUES");
  assert.equal(item.coefficient, 1);
  assert.equal(item.max, 20);
  assert.equal(item.published, false, "published on 10/11, read on 07/11");
  assert.equal(item.kind, "graded");
  assert.equal(item.id, plannedIdFor(item.date, ["3A"], "1er devoir"));
  assert.equal(gradedFromPage(service, page, from, to, ["3B"]).length, 0);
  assert.equal(gradedFromPage(service, page, new Date(2026, 9, 1), to, ["3a"]).length, 3);
});

test("written tests of ListeDevoirSurTable", () => {
  const data = {
    liste: {
      _T: 24,
      V: [
        { date: { _T: 7, V: "12/11/2026 10:00:00" }, strProfesseurs: "M. DUPONT", strPublic: "3A, 3B", strMatiere: "HISTOIRE", strSalle: "12", strInfosLien: "Contrôle chap. 2", G: 0 },
        { date: { _T: 7, V: "12/12/2026 10:00:00" }, strPublic: "3A", strMatiere: "SVT" },
      ],
    },
  };
  const items = writtenTestsFromAnswer(data, from, to);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "written test");
  assert.deepEqual(items[0].groups, ["3A", "3B"]);
  assert.equal(items[0].details, "M. DUPONT, salle 12, Contrôle chap. 2");
});

const planned = (overrides: Partial<PlannedAssessment>): PlannedAssessment => ({
  id: "ev:x",
  source: "notebook",
  date: Math.floor(new Date(2026, 10, 12, 10).getTime() / 1000),
  end: null,
  subject: "MATHÉMATIQUES",
  groups: ["3A"],
  title: "DS n°1",
  kind: "Devoir sur table",
  published: true,
  publication: null,
  coefficient: null,
  max: null,
  details: "Chapitre 2",
  ...overrides,
});

test("the same test seen by several sources is one item with every reference", () => {
  const notebook = planned({ id: "ev:nb", title: "DS n°1 : génétique", groups: ["[3A]"] });
  const graded = planned({ id: "ev:gr", source: "grades", kind: "graded", title: "DS n°1", coefficient: 2, max: 20, published: false, details: "",
    references: [{ source: "grades", id: "d:12/11/2026|DS n°1", title: "DS n°1", service: "s:MATHÉMATIQUES|3A", period: "p:Trimestre 1" }] });
  const list = planned({ id: "ev:ds", source: "dslist", kind: "written test", title: "MATHÉMATIQUES", details: "M. PROFESSEUR, salle 207" });
  const other = planned({ source: "grades", groups: ["3B"], title: "Interro" });
  const items = merge([[notebook], [graded], [list, other]]);
  assert.equal(items.length, 2);
  assert.equal(items[0].source, "notebook");
  assert.equal(items[0].coefficient, 2);
  assert.equal(items[0].published, true);
  assert.deepEqual(items[0].references?.map((item) => [item.source, item.id]), [["notebook", "ev:nb"], ["grades", "d:12/11/2026|DS n°1"], ["dslist", "ev:ds"]]);
  assert.match(items[0].details, /dslist : written test : MATHÉMATIQUES : M\. PROFESSEUR, salle 207/);
  assert.equal(items[1].title, "Interro");
});

test("two graded assessments of the same class on the same day stay two items", () => {
  // 14/12/2026: "SNT - internet 209" was swallowed by "Evaluation chapitre 2" (same day, class and subject).
  const first = planned({ id: "ev:1", source: "grades", kind: "graded", title: "Evaluation chapitre 2" });
  const second = planned({ id: "ev:2", source: "grades", kind: "graded", title: "SNT - internet 209" });
  assert.deepEqual(merge([[], [first, second], []]).map((item) => item.title), ["Evaluation chapitre 2", "SNT - internet 209"]);
  // Same titles too: two assessments of one source are never the same one.
  assert.equal(merge([[], [first, { ...second, title: first.title }], []]).length, 2);
  // Different titles in two sources: two items. A list entry without title joins an assessment only when it is alone.
  assert.equal(merge([[planned({ title: "Contrôle chapitre 1" })], [first], []]).length, 2);
  const untitled = planned({ id: "ev:3", source: "dslist", kind: "written test", title: "MATHÉMATIQUES" });
  assert.equal(merge([[], [first, second], [untitled]]).length, 3);
  assert.equal(merge([[], [first], [untitled]]).length, 1);
});

/** Session of a teacher with a class in trimesters and a group in semesters (generated data). */
const schoolSession = (options: { failAfter?: () => boolean } = {}) => {
  const element = (id: string, label: string) => ({ N: id, L: label });
  const service = (id: string, subject: string, resource: string) => ({ N: id, G: 0, L: subject, matiere: { V: { L: subject } }, classe: { V: element(`r#${id}`, resource) } });
  const list = (V: unknown[]) => ({ _T: 24, V });
  const devoir = (id: string, date: string, title: string) => ({ N: id, date: { _T: 7, V: date }, commentaire: title, bareme: { _T: 10, V: "20" }, coefficient: { _T: 10, V: "1" } });
  const periods = ["Trimestre 1", "Trimestre 2", "Semestre 1", "Semestre 2", "BAC BLANC"].map((label, index) => element(`p#${index}`, label));
  const services: Record<string, unknown[]> = {
    "Trimestre 1": [service("s#209", "SNT", "209")], "Trimestre 2": [service("s#209", "SNT", "209")],
    "Semestre 1": [service("s#spe", "SPE SVT", "1-SPE SVT-10")], "Semestre 2": [service("s#spe", "SPE SVT", "1-SPE SVT-10")],
    "BAC BLANC": [service("s#spe", "SPE SVT", "1-SPE SVT-10")],
  };
  const pages: Record<string, unknown[]> = {
    "s#209|Trimestre 2": [devoir("a1", "14/12/2026", "Evaluation chapitre 2"), devoir("a2", "14/12/2026", "SNT - internet 209")],
    "s#spe|Semestre 1": [devoir("b1", "02/12/2026", "TP - 1"), devoir("b2", "08/12/2026", "TP - 2"), devoir("b3", "08/12/2026", "TP - 3")],
    "s#spe|BAC BLANC": [devoir("c1", "15/12/2026", "Bac blanc")],
  };
  const session = fakeTeacher({
    ListePeriodes: () => ({ listePeriodes: list(periods), periodeParDefaut: { V: periods[1] } }),
    ListeServices: (data) => ({ services: list(services[String(data?.Periode?.L)] ?? []) }),
    PageNotes: (data) => (options.failAfter?.() ? { Erreur: { Titre: "Server Error" } }
      : { listeDevoirs: list(pages[`${data?.service?.N}|${data?.periode?.L}`] ?? []) }),
    PageEmploiDuTemps: () => ({ ListeCours: [] }),
  });
  const day = (year: number, month: number, date: number) => new Date(year, month - 1, date);
  (session.instance as any).periods = [
    { id: "x", name: "Trimestre 1", startDate: day(2026, 9, 1), endDate: day(2026, 11, 30) },
    { id: "x", name: "Trimestre 2", startDate: day(2026, 12, 1), endDate: day(2027, 3, 1) },
    { id: "x", name: "Semestre 1", startDate: day(2026, 9, 1), endDate: day(2027, 1, 22) },
    { id: "x", name: "Semestre 2", startDate: day(2027, 1, 23), endDate: day(2027, 6, 30) },
    { id: "x", name: "BAC BLANC", startDate: day(2026, 12, 14), endDate: day(2026, 12, 18) },
  ];
  (session.instance as any).firstMonday = day(2026, 8, 31);
  rememberUserData(session, { resources: [], tabs: [16, 23, 28, 154] });
  return session;
};

const december = [new Date(2026, 11, 1), new Date(2027, 0, 20)] as const;

test("a class in trimesters and a group in semesters: every period that covers the range is read", async () => {
  const session = schoolSession();
  const { items, sources } = await assessments(session, ...december);
  assert.deepEqual(items.map((item) => item.title), ["TP - 1", "TP - 2", "TP - 3", "Evaluation chapitre 2", "SNT - internet 209"]);
  assert.deepEqual([sources.grades.count, sources.grades.listed, sources.grades.merged], [5, 5, 0]);
  assert.deepEqual(sources.grades.periods, ["p:Trimestre 2", "p:Semestre 1"]);
  assert.deepEqual(sources.grades.skippedPeriods, ["p:BAC BLANC"], "exam periods are not read, and said");
  assert.deepEqual(items[0].references, [{ source: "grades", id: "d:02/12/2026|TP - 1", title: "TP - 1", service: "s:SPE SVT|1-SPE SVT-10", period: "p:Semestre 1" }]);
  // One class asked: its own periods still.
  const filtered = await assessments(schoolSession(), ...december, ["1-SPE SVT-10"]);
  assert.equal(filtered.sources.grades.count, 3);
  // Exam periods on request.
  const exams = await assessments(schoolSession(), ...december, [], { exams: true });
  assert.ok(exams.items.some((item) => item.title === "Bac blanc"));
  assert.deepEqual(exams.sources.grades.skippedPeriods, []);
});

test("a read stopped by the queue goes on where it stopped when asked again", async () => {
  let fail = true;
  let pages = 0;
  const session = schoolSession({ failAfter: () => fail && ++pages > 1 });
  const partial = new PartialReads();
  const read = () => assessments(session, ...december, [], { remember: partial.of("session", "query") });
  await assert.rejects(read());
  const before = session.calls.filter((call) => call.name === "PageNotes").length;
  assert.equal(before, 2);
  fail = false;
  assert.equal((await read()).items.length, 5);
  assert.equal(session.calls.filter((call) => call.name === "PageNotes").length, 3, "the page already read is not asked again");
  partial.dropSession("session");
  await read();
  assert.equal(session.calls.filter((call) => call.name === "PageNotes").length, 5);
});

/** Session whose Pronote calls answer with a given envelope (no encryption, no compression). */
const fakeSession = (answer: () => string): SessionHandle =>
  ({
    instance: { version: [2026, 2, 8] },
    user: { name: "Prof", resources: [{ id: "109#p", name: "Prof" }] },
    information: { url: "https://demo.example/pronote", id: "s", accountKind: 3, aesKey: "0123456789abcdef", aesIV: "fedcba9876543210", skipCompression: true, skipEncryption: true, order: 0 },
    queue: { push: (fn: () => Promise<unknown>) => fn() },
    fetcher: async () => ({ content: answer(), headers: {}, status: 200 }),
  }) as unknown as SessionHandle;

test("the written tests list is reported unavailable when Pronote refuses it", async () => {
  const session = fakeSession(() => JSON.stringify({ Erreur: { Titre: "Vos droits sont insuffisants pour effectuer cette opération" } }));
  rememberUserData(session, { resources: [{ id: "23#a", label: "3A", genre: 1, taught: true, principal: false }] });
  assert.equal(await fromWrittenTests(session, from, to, []), null);
});

test("an empty answer to the written tests list means unavailable too", async () => {
  const session = fakeSession(() => JSON.stringify({ dataSec: JSON.stringify({ data: {} }) }));
  rememberUserData(session, { resources: [{ id: "23#a", label: "3A", genre: 1, taught: true, principal: false }] });
  assert.equal(await fromWrittenTests(session, from, to, []), null);
});

test("other Pronote errors are propagated", async () => {
  const session = fakeSession(() => JSON.stringify({ Erreur: { Titre: "Server Error" } }));
  rememberUserData(session, { resources: [{ id: "23#a", label: "3A", genre: 1, taught: true, principal: false }] });
  await assert.rejects(fromWrittenTests(session, from, to, []), ServerSideError);
});

test("no taught class means an empty list without any call", async () => {
  const session = fakeSession(() => { throw new Error("must not be called"); });
  rememberUserData(session, { resources: [] });
  assert.deepEqual(await fromWrittenTests(session, from, to, []), []);
});
