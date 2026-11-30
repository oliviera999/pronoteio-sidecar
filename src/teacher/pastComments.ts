/**
 * Report card comments of the PREVIOUS school years (0.19.0, lot A3 of the chantier "appréciations 0.4.0", D48 of
 * docs/olutionsuivi/DECISIONS.md in mood_prod): GET /reports/past-comments?year&class&period. Read only.
 *
 * NOT CAPTURED. The Espace Professeurs shows the report cards of the previous years in tab 227 (ListeElevesBIA and
 * BulletinBIA, seen on the demo server on 21/11/2026, empty there). How a year, a class of that year and a period are
 * chosen was never captured: everything below is SUPPOSED, written "à blanc" so that the whole chain (route, connector,
 * MCP tool, corpus) exists before the capture. Consequences:
 * - the three functions (pastYearsList, pastStudentsList, pastReportCard) have NO default name (functions.ts). While one
 *   of them is not named in PRONOTEIO_FUNCTIONS_FILE, the route answers available: false, reason: "capture_missing"
 *   WITHOUT any call to Pronote. This is what production answers;
 * - "validated" is always false;
 * - an answer whose shape is not the supposed one gives available: false, reason: "format_unknown" with "shape" (names
 *   and types of the members, never a value), as every tolerant decoder of the sidecar (contract 7.6); never a 500.
 *
 * Supposed chain (one call per level, each signed with the tab of its function, 227):
 * 1. pastYearsList {} → { listeAnnees: [{ N, L: "2025-2026" }] };
 * 2. pastStudentsList { annee } → { listeClasses: [{ N, G: 1, L: "T06" }] };
 * 3. pastStudentsList { annee, classe } → { listePeriodes: [{ N, G, L }], listeEleves: [{ N, G: 4, L }] };
 * 4. pastReportCard { annee, classe, periode, avecNotes: false, avecCompetences: false, listeElevesBIA: [eleve…] }
 *    → { listeBulletins: [{ eleve, ListeServices, ObjetListeAppreciations }] }, each report card in the shape of
 *    PageBulletins (reports.ts). "avecNotes", "avecCompetences" and "listeElevesBIA" are the members the web client
 *    sends to BulletinBIA (docs/pronote-matrice/4-9-bulletins-divers.md in mood_prod); the others are invented.
 * Only functions that read are ever called: a key named after a write function ("Saisie…") is refused before any call.
 */
import { ServerSideError, type SessionHandle } from "pawnote";
import { isWriteFunction } from "../context.js";
import { HttpError } from "../errors.js";
import { labelKey } from "../normalise.js";
import { listOf } from "../pronote/encoding.js";
import { userData } from "../pronote/userdata.js";
import { callFunctionAt, functions, isTabClosed, type FunctionKey } from "./functions.js";
import { schoolYearOf } from "./history.js";
import { resolve, stableIds } from "./ids.js";
import { commentKind, subjectLabel, teachersOf } from "./reports.js";
import { shapeOf } from "./shape.js";
import { deniedWhere, isAccessDenied, isPlain, member, textOf, unwrap } from "./tolerant.js";

const GENRE_CLASS = 1;
const GENRE_STUDENT = 4;
const TYPE_LIST = 24;

/** Functions of the chain, all optional: the route is "capture_missing" while one of them has no name. */
export const PAST_COMMENT_FUNCTIONS = ["pastYearsList", "pastStudentsList", "pastReportCard"] as const satisfies readonly FunctionKey[];

export type PastCommentItem = {
  /** "NOM Prénom", as Pronote gives it. */
  student: string;
  kind: "subject" | "general";
  /** Subject in clear, "" for a general comment. */
  subject: string;
  /** Teacher as Pronote names it ("M. DURAND P."), several joined by ", "; "" when unknown. */
  author: string;
  /** The one author is the holder of the account of the session (sameTeacher); false when unknown or shared. */
  own: boolean;
  text: string;
};

export type PastComments = {
  available: boolean;
  /** "", capture_missing, access_denied, pronote_refused, format_unknown. */
  reason: string;
  /** Always false: nothing of this chain was seen on a real server. */
  validated: false;
  years: { id: string; label: string }[];
  classes: { id: string; name: string }[];
  periods: { id: string; name: string }[];
  items: PastCommentItem[];
  /** Shape of the answer that was not understood (format_unknown): names and types, never a value. */
  shape?: string[];
  /** Tab and space of a refusal (access_denied). */
  onglet?: number;
  space?: string;
};

export type PastCommentsQuery = { year?: string; class?: string; period?: string };

/**
 * Whether the three functions are named (PRONOTEIO_FUNCTIONS_FILE): false until the capture is done. A key named after a
 * function that writes ("Saisie…") is not a capture of a read: the route stays capture_missing and nothing is sent.
 */
export const pastCommentsCaptured = (): boolean =>
  PAST_COMMENT_FUNCTIONS.every((key) => {
    const name = String(functions[key]?.name ?? "").trim();
    return name !== "" && !isWriteFunction(name);
  });

const CIVILITY = /^(m|mr|mme|mlle|monsieur|madame|mademoiselle)\s+/;

/** Comparable name of a person: labelKey (accents, case, punctuation ignored) without its civility. */
const personKey = (name: string): string => labelKey(name).replace(CIVILITY, "");

/**
 * Whether two labels name the same teacher: same comparable name ("M. DURAND Paul" and "DURAND Paul"), or one of them
 * abbreviates the first name to its initial as the report cards do ("M. DURAND P." for "DURAND Paul"): same words
 * before the initial, and a next word that starts with it. Two teachers with the same surname and the same initial
 * cannot be told apart from such a label. NOT VALIDATED: how a past report card names its teachers was never seen.
 */
export const sameTeacher = (first: string, second: string): boolean => {
  const a = personKey(first);
  const b = personKey(second);
  if (a === "" || b === "") return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a.split(" "), b.split(" ")] : [b.split(" "), a.split(" ")];
  const initial = short[short.length - 1];
  if (short.length < 2 || initial.length !== 1 || long.length < short.length) return false;
  return short.slice(0, -1).every((word, index) => long[index] === word) && long[short.length - 1].startsWith(initial);
};

/** Names of the holder of the account: identity of the login, then the user of the session. */
const holderNames = (session: SessionHandle): string[] =>
  [userData(session).identity?.name, session.user?.name, session.user?.resources?.[0]?.name]
    .map((name) => String(name ?? "").trim())
    .filter(Boolean);

const YEAR_LISTS = ["listeAnnees", "listeAnneesScolaires", "annees", "listeBases"];
const CLASS_LISTS = ["listeClasses", "classes", "listeRessources"];
const PERIOD_LISTS = ["listePeriodes", "periodes"];
const STUDENT_LISTS = ["listeEleves", "listeElevesBIA", "eleves"];
const REPORT_LISTS = ["listeBulletins", "bulletins", "listeBulletinsBIA", "listeElevesBIA", "listeEleves"];
const SERVICE_LISTS = ["ListeServices", "listeServices"];
const FOOT = ["ObjetListeAppreciations"];
const COMMENT_LISTS = ["ListeAppreciations", "listeAppreciations"];
const AUTHOR = ["auteur", "professeur", "signataire", "strAuteur"];

type Element = Record<string, any>;

/**
 * Elements with a label of a list member. null when the shape is not understood: the member is missing, is not a list,
 * or holds elements none of which is an element with a label. An empty list is understood (nothing to list).
 */
const elementsOf = (data: unknown, names: string[]): Element[] | null => {
  const raw = member(data, names);
  if (raw === undefined || !Array.isArray(unwrap(raw))) return null;
  const all = listOf<unknown>(raw);
  const elements = all.map(unwrap).filter(isPlain).filter((item) => textOf(item.L) !== "");
  return all.length > 0 && elements.length === 0 ? null : elements;
};

/** Label of a year: the school year it names ("Année 2025-2026" → "2025-2026"), else the label of Pronote. */
const yearLabel = (item: Element): string => schoolYearOf(textOf(item.L)) || textOf(item.L);
const labelOf = (item: Element): string => textOf(item.L);

const ref = (item: Element, genre?: number): Element => ({ N: item.N, ...(item.G !== undefined || genre !== undefined ? { G: item.G ?? genre } : {}), L: item.L });

/** Text of a comment element: "L", else "appreciation" (as the grids of tabs 25 and 27 carry it); trimmed. */
const commentText = (item: unknown): string => {
  const raw = unwrap(item);
  if (typeof raw === "string") return raw.trim();
  if (!isPlain(raw)) return "";
  return textOf(raw.L) || textOf(member(raw, ["appreciation"]));
};

/**
 * Comments of the report cards of a BulletinBIA answer ("data" member), null when no report card is recognised.
 * Each report card is read as a PageBulletins answer: one item per comment of each service (kind "subject", author: the
 * teachers of the service) and one per general or council comment of its foot (kind "general"; the CPE and the other
 * kinds of the foot are not general comments and are left out; author: the member that names one, else "").
 */
export const pastItemsFromAnswer = (data: unknown, holders: string[]): PastCommentItem[] | null => {
  const listed = member(data, REPORT_LISTS);
  const cards = listed !== undefined && Array.isArray(unwrap(listed))
    ? listOf<unknown>(listed).map(unwrap).filter(isPlain)
    // One report card alone, not in a list (one student asked).
    : isPlain(data) && member(data, SERVICE_LISTS) !== undefined ? [data] : null;
  if (cards === null) return null;
  const own = (authors: string[]): boolean => authors.length === 1 && holders.some((holder) => sameTeacher(authors[0], holder));
  const items: PastCommentItem[] = [];
  let understood = cards.length === 0;
  for (const card of cards) {
    const student = textOf(member(card, ["eleve"])) || textOf(card.L);
    const services = member(card, SERVICE_LISTS);
    const foot = unwrap(member(card, FOOT));
    if (student === "" || (services === undefined && foot === undefined)) continue;
    understood = true;
    for (const service of listOf<unknown>(services).map(unwrap).filter(isPlain)) {
      const subject = subjectLabel(service);
      if (subject === "") continue;
      const elements = listOf<any>(member(service, ["ListeElements", "listeElements"]));
      const fromElements = elements.flatMap(teachersOf);
      const authors = [...new Set(fromElements.length ? fromElements : teachersOf(service))];
      for (const comment of listOf<unknown>(member(service, COMMENT_LISTS))) {
        const text = commentText(comment);
        if (text !== "") items.push({ student, kind: "subject", subject, author: authors.join(", "), own: own(authors), text });
      }
    }
    for (const comment of listOf<unknown>(member(foot, COMMENT_LISTS)).map(unwrap).filter(isPlain)) {
      const kind = commentKind(comment.G);
      const text = commentText(comment);
      if (text === "" || (kind !== "general" && kind !== "council")) continue;
      const author = textOf(member(comment, AUTHOR));
      items.push({ student, kind: "general", subject: "", author, own: own(author === "" ? [] : [author]), text });
    }
  }
  return understood ? items : null;
};

const unknown = (data: unknown): Pick<PastComments, "reason" | "shape"> => ({ reason: "format_unknown", shape: shapeOf(data) });

type Asked = { data: Record<string, any> } | { stop: Pick<PastComments, "reason" | "shape" | "onglet" | "space"> };

/** One read of the chain: a refusal or an error of Pronote is a reason, never an exception; the rest is thrown. */
const ask = async (session: SessionHandle, key: FunctionKey, data: Record<string, unknown>): Promise<Asked> => {
  const onglet = functions[key].onglet;
  // A tab the account does not have (tabs received at login): no call (WebSessionRequired is thrown when the web space can be tried).
  if (isTabClosed(session, key)) return { stop: { reason: "access_denied", ...deniedWhere(session, onglet) } };
  let answer: Record<string, any>;
  try {
    // callFunctionAt refuses a function that writes before any call (500 internal, read_call_of_a_write_function).
    answer = await callFunctionAt(session, key, onglet, data);
  } catch (error) {
    if (isAccessDenied(error)) return { stop: { reason: "access_denied", ...deniedWhere(session, onglet) } };
    if (error instanceof ServerSideError) return { stop: { reason: "pronote_refused" } };
    throw error;
  }
  if (!isPlain(answer)) return { stop: unknown(answer) };
  // An empty answer is a refusal, as for the other reads of the main teacher view (reports.ts classResults).
  if (Object.keys(answer).length === 0) return { stop: { reason: "access_denied", ...deniedWhere(session, onglet) } };
  return { data: answer };
};

/**
 * GET /reports/past-comments. Without "year": the years; with "year": the classes of that year; with "class": its
 * periods; with "period": the comments of every student of the class. An unknown identifier is a 404
 * (year_not_found, class_not_found, period_not_found), a level asked without the one above a 400 (year_required,
 * class_required). What was read before a refusal or an unknown shape is returned with available: false.
 */
export const pastComments = async (session: SessionHandle, query: PastCommentsQuery = {}): Promise<PastComments> => {
  const yearId = (query.year ?? "").trim();
  const classId = (query.class ?? "").trim();
  const periodId = (query.period ?? "").trim();
  if (yearId === "" && (classId !== "" || periodId !== "")) throw new HttpError(400, "year_required");
  if (classId === "" && periodId !== "") throw new HttpError(400, "class_required");
  const result: PastComments = { available: false, reason: "", validated: false, years: [], classes: [], periods: [], items: [] };
  // Capture not done: nothing is asked to Pronote.
  if (!pastCommentsCaptured()) return { ...result, reason: "capture_missing" };

  const first = await ask(session, "pastYearsList", {});
  if ("stop" in first) return { ...result, ...first.stop };
  const years = elementsOf(first.data, YEAR_LISTS);
  if (years === null) return { ...result, ...unknown(first.data) };
  const yearIds = stableIds("year", years, yearLabel);
  result.years = years.map((item, index) => ({ id: yearIds[index], label: yearLabel(item) }));
  if (yearId === "") return { ...result, available: true };
  const annee = ref(resolve("year", yearId, years, yearLabel));

  const second = await ask(session, "pastStudentsList", { annee });
  if ("stop" in second) return { ...result, ...second.stop };
  const classes = elementsOf(second.data, CLASS_LISTS);
  if (classes === null) return { ...result, ...unknown(second.data) };
  const classIds = stableIds("class", classes, labelOf);
  result.classes = classes.map((item, index) => ({ id: classIds[index], name: labelOf(item) }));
  if (classId === "") return { ...result, available: true };
  const classe = ref(resolve("class", classId, classes, labelOf), GENRE_CLASS);

  const third = await ask(session, "pastStudentsList", { annee, classe });
  if ("stop" in third) return { ...result, ...third.stop };
  const periods = elementsOf(third.data, PERIOD_LISTS);
  const students = elementsOf(third.data, STUDENT_LISTS);
  if (periods === null || students === null) return { ...result, ...unknown(third.data) };
  const periodIds = stableIds("period", periods, labelOf);
  result.periods = periods.map((item, index) => ({ id: periodIds[index], name: labelOf(item) }));
  if (periodId === "") return { ...result, available: true };
  const periode = ref(resolve("period", periodId, periods, labelOf));
  // A class without student: nothing to ask.
  if (students.length === 0) return { ...result, available: true };

  const fourth = await ask(session, "pastReportCard", { annee, classe, periode, avecNotes: false, avecCompetences: false,
    listeElevesBIA: { _T: TYPE_LIST, V: students.map((item) => ref(item, GENRE_STUDENT)) } });
  if ("stop" in fourth) return { ...result, ...fourth.stop };
  const items = pastItemsFromAnswer(fourth.data, holderNames(session));
  if (items === null) return { ...result, ...unknown(fourth.data) };
  return { ...result, available: true, items };
};
