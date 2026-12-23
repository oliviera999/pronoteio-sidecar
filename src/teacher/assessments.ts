/**
 * Assessments planned by the teacher, from three sources that complete each other (see
 * docs/pronote-matrice-droits.md, "Répondre à « ai-je prévu une évaluation ? »"):
 * - notebook: contents of the lessons flagged as tests (written test, skills assessment, CCF, certifying);
 * - grades: assessments of the grade entry (PageNotes) of every service, for every period that covers the range (0.21.0:
 *   a group graded by semester has nothing in the trimester Pronote gives by default), dated in range;
 * - dslist: the school-wide written tests list (ListeDevoirSurTable, tab 154), when the profile may read it.
 */
import { ServerSideError, type SessionHandle } from "pawnote";
import { answerData, callPronote } from "../pronote/request.js";
import { listOf, parsePronoteDate } from "../pronote/encoding.js";
import { userData } from "../pronote/userdata.js";
import {
  labelKey,
  localTimes,
  matchesLabels,
  plainText,
  seconds,
  type AssessmentsResult,
  type PlannedAssessment,
  type Sources,
} from "../normalise.js";
import { requireFunction } from "./functions.js";
import { forget, type Remember } from "../partial.js";
import { assessmentIdFor, call, loadPeriods, loadServices, periodDates, periodKey, ref, resourceOf, serviceKey, type Element } from "./grades.js";
import { stableId, stableIds } from "./ids.js";
import { MAX_LESSONS, notebook } from "./notebook.js";
import { dateRange } from "./timetable.js";
import { epochToWall } from "../time.js";

const pad = (value: number) => String(value).padStart(2, "0");
const dayOf = (time: number) => {
  const date = epochToWall(time);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export const plannedIdFor = (date: number, groups: string[], title: string): string =>
  stableId("planned", `${dayOf(date)}|${groups.join("+")}|${title.trim()}`);

const number = (value: unknown): number | null => {
  const raw = value !== null && typeof value === "object" && "V" in (value as object) ? (value as { V: unknown }).V : value;
  const parsed = Number.parseFloat(String(raw ?? "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
};

const isAccessDenied = (error: unknown): boolean =>
  error instanceof ServerSideError && /droits|insuffisant/i.test(error.message);

/** Timestamp in [from, to) (wall Dates, read in the school's zone). */
const inRange = (time: number, from: Date, to: Date): boolean => time >= seconds(from) && time < seconds(to);

const matchesClasses = (groups: string[], classes: string[]): boolean => matchesLabels(groups, classes);

/** Assessments flagged in the notebook of the lessons in range. */
export const fromNotebook = async (session: SessionHandle, from: Date, to: Date, classes: string[], remember: Remember = forget) => {
  const { items, truncated } = await notebook(session, from, to, classes, false, remember);
  const result: PlannedAssessment[] = [];
  for (const entry of items) {
    for (const content of entry.contents) {
      if (!content.isAssessment) continue;
      const title = content.title || content.category.name;
      result.push({
        id: plannedIdFor(entry.lesson.start, entry.lesson.groups, title),
        source: "notebook",
        date: entry.lesson.start,
        end: entry.lesson.end,
        subject: entry.lesson.subject,
        groups: entry.lesson.groups,
        title,
        kind: content.category.name,
        published: entry.published,
        publication: entry.publication,
        coefficient: null,
        max: null,
        details: plainText(content.description),
        local: { ...(entry.lesson.local?.start ? { date: entry.lesson.local.start } : {}), ...(entry.lesson.local?.end ? { end: entry.lesson.local.end } : {}),
          ...(entry.local?.publication ? { publication: entry.local.publication } : {}) },
      });
    }
  }
  return { items: result, truncated, readTo: truncated ? items[items.length - 1]?.lesson.end : undefined };
};

/** Graded assessments of a PageNotes answer ("data" member) dated in [from, to) and matching the classes. */
export const gradedFromPage = (
  service: Element,
  page: Record<string, any>,
  from: Date,
  to: Date,
  classes: string[],
  now = new Date(),
  ids: { service: string; period: string } | null = null,
): PlannedAssessment[] => {
  const resource = resourceOf(service);
  const serviceGroups = resource?.L ? [String(resource.L)] : [];
  const subject = String(service.matiere?.V?.L ?? service.L ?? "");
  const result: PlannedAssessment[] = [];
  for (const devoir of listOf<Element>(page.listeDevoirs)) {
    const date = parsePronoteDate(devoir.date?.V);
    if (!date || !inRange(seconds(date), from, to)) continue;
    const groups = listOf<Element>(devoir.listeClasses).map((item) => String(item.L ?? "")).filter(Boolean);
    const finalGroups = groups.length ? groups : serviceGroups;
    if (!matchesClasses(finalGroups, classes)) continue;
    const publication = parsePronoteDate(devoir.datePublication?.V);
    const title = String(devoir.commentaire ?? "").trim() || subject;
    result.push({
      id: plannedIdFor(seconds(date), finalGroups, title),
      source: "grades",
      date: seconds(date),
      end: null,
      subject,
      groups: finalGroups,
      title,
      kind: "graded",
      published: publication ? seconds(publication) * 1000 <= now.getTime() : null,
      publication: publication ? seconds(publication) : null,
      coefficient: number(devoir.coefficient),
      max: number(devoir.bareme),
      details: [devoir.verrouille === true ? "verrouillé" : "", devoir.existesDesNotes === true ? "notes saisies" : ""]
        .filter(Boolean)
        .join(", "),
      local: localTimes({ date, publication }),
      ...(ids ? { references: [{ source: "grades" as const, id: assessmentIdFor(date, String(devoir.commentaire ?? "")), title, ...ids }] } : {}),
    });
  }
  return result;
};

/** Names of the exam periods (mock exams, CCF…), read on request only (same rule as local_pronoteio). */
const EXAM_PERIODS = /\b(bac\s*blanc|brevet\s*blanc|dnb\s*blanc|ccf|examens?|partiels?)\b/iu;

/**
 * Periods whose dates cover the range [from, to). A period without dates cannot be left out: it is read. No period at
 * all: the one Pronote gives by default. Exam periods aside ("skipped"), unless asked.
 */
export const periodsOfRange = (session: SessionHandle, periods: Element[], current: Element | null, from: Date, to: Date, exams = false) => {
  const first = dayOf(seconds(from));
  const last = dayOf(seconds(to) - 1);
  const covering = periods.filter((period) => {
    const { start, end } = periodDates(session, period);
    return !start || !end || (start <= last && end >= first);
  });
  const isExam = (period: Element) => EXAM_PERIODS.test(periodKey(period));
  const kept = exams ? covering : covering.filter((period) => !isExam(period));
  return { kept: kept.length === 0 && current && !isExam(current) ? [current] : kept, skipped: exams ? [] : covering.filter(isExam) };
};

/** Graded assessments dated in range, for every period that covers it (PageNotes of every service). */
export const fromGrades = async (
  session: SessionHandle,
  from: Date,
  to: Date,
  classes: string[],
  options: { exams?: boolean; remember?: Remember; now?: Date } = {},
): Promise<{ items: PlannedAssessment[]; periods: string[]; skippedPeriods: string[] }> => {
  const { remember = forget, now = new Date() } = options;
  const { periods, current } = await loadPeriods(session);
  const periodIds = stableIds("period", periods, periodKey);
  const idOf = (period: Element) => periodIds[periods.indexOf(period)];
  const { kept, skipped } = periodsOfRange(session, periods, current, from, to, options.exams);
  const items: PlannedAssessment[] = [];
  for (const period of periods.length ? kept : [null]) {
    const services = await loadServices(session, period);
    const serviceIds = stableIds("service", services, serviceKey);
    for (const [index, service] of services.entries()) {
      const resource = resourceOf(service);
      if (!matchesClasses(resource?.L ? [String(resource.L)] : [], classes)) continue;
      const ids = { service: serviceIds[index], period: period ? idOf(period) : "" };
      items.push(...await remember(`grades|${ids.service}|${ids.period}`, async () => {
        const page = await call(session, "gradesPage", {
          service: { N: service.N, ...(service.L ? { L: service.L } : {}) },
          ...(period ? { periode: ref(period) } : {}),
        });
        return gradedFromPage(service, page, from, to, classes, now, ids);
      }));
    }
  }
  return { items, periods: kept.map(idOf), skippedPeriods: skipped.map(idOf) };
};

/** Written tests of a ListeDevoirSurTable answer ("data" member) dated in [from, to). */
export const writtenTestsFromAnswer = (data: Record<string, any>, from: Date, to: Date): PlannedAssessment[] =>
  listOf<any>(data?.liste).flatMap((item) => {
    const date = parsePronoteDate(item?.date?.V);
    if (!date || !inRange(seconds(date), from, to)) return [];
    const groups = String(item?.strPublic ?? "").split(/\s*[,;]\s*/).map((value) => value.trim()).filter(Boolean);
    const subject = String(item?.strMatiere ?? "").trim();
    const title = String(item?.strInfosLien ?? "").trim() || subject;
    const details = [item?.strProfesseurs, item?.strSalle ? `salle ${item.strSalle}` : "", item?.strInfosLien]
      .map((value) => String(value ?? "").trim())
      .filter(Boolean)
      .join(", ");
    return [{
      id: plannedIdFor(seconds(date), groups, title),
      source: "dslist" as const,
      date: seconds(date),
      end: null,
      subject,
      groups,
      title,
      kind: "written test",
      published: null,
      publication: null,
      coefficient: null,
      max: null,
      details,
      local: localTimes({ date }),
    }];
  });

/** Written tests of the taught classes (school-wide list), or null when the profile may not read it. */
export const fromWrittenTests = async (session: SessionHandle, from: Date, to: Date, classes: string[]): Promise<PlannedAssessment[] | null> => {
  const fn = requireFunction("writtenTestsList");
  const taught = userData(session).resources.filter((item) => item.genre === 1 && item.taught && matchesClasses([item.label], classes));
  if (taught.length === 0) return [];
  let data: Record<string, any>;
  try {
    const answer = await callPronote(session, {
      name: fn.name,
      data: {
        ...dateRange(from, to),
        listeClasses: taught.map((item) => ({ N: item.id, G: 1, L: item.label })),
        mesDonnees: false,
      },
      signature: fn.onglet !== null ? { onglet: fn.onglet } : undefined,
    });
    data = answerData(session, answer);
  } catch (error) {
    if (isAccessDenied(error)) return null;
    throw error;
  }
  // An empty answer is how Pronote refuses a function it does not open to the profile.
  if (!data || Object.keys(data).length === 0) return null;
  return writtenTestsFromAnswer(data, from, to);
};

/** Words that say "this is a test" without naming it. */
const GENERIC_WORDS = new Set(["ds", "devoir", "devoirs", "sur", "table", "evaluation", "evaluations", "controle", "interrogation", "interro",
  "test", "note", "de", "des", "du", "d", "la", "le", "les", "l", "en", "et", "competence", "competences"]);

const wordsOf = (title: string): string[] => labelKey(title).split(" ").filter((word) => word !== "" && !GENERIC_WORDS.has(word));

/** The title says nothing more than the subject or the category ("DS", "Evaluation", "SVT"). */
const isUntitled = (item: PlannedAssessment): boolean => {
  const known = new Set([...wordsOf(item.subject), ...wordsOf(item.source === "grades" ? "" : item.kind)]);
  return wordsOf(item.title).every((word) => known.has(word));
};

/** Equivalent titles: same words, or every word of the shorter one in the longer one ("DS n°1", "DS n°1 : génétique"). */
export const sameTitle = (a: string, b: string): boolean => {
  if (labelKey(a) === labelKey(b)) return true;
  const [short, long] = [wordsOf(a), wordsOf(b)].sort((x, y) => x.length - y.length);
  return short.length > 0 && short.every((word) => long.includes(word));
};

const dayAndClasses = (item: PlannedAssessment): string => `${dayOf(item.date)}|${item.groups.map(labelKey).sort().join("+")}`;

/**
 * Merges the sources: the notebook entry wins over the graded assessment, which wins over the list entry.
 *
 * 0.21.0: two assessments are the same one only when they come from two sources, for the same day and classes, with
 * equivalent titles; or when one of them has no title of its own, for the same subject, and nothing else could match.
 * Until 0.20.0 the day, the classes and the subject were enough: of two graded assessments of a class on the same day,
 * the second one was swallowed. An item keeps the references of all its sources.
 */
export const merge = (lists: PlannedAssessment[][]): PlannedAssessment[] => {
  const result: PlannedAssessment[] = [];
  const referencesOf = (item: PlannedAssessment) => item.references ?? [{ source: item.source, id: item.id, title: item.title }];
  for (const list of lists) {
    const known = [...result];
    const taken = new Set<PlannedAssessment>();
    const attach = (item: PlannedAssessment, target: PlannedAssessment) => {
      taken.add(target);
      const extra = [item.kind, item.title !== target.title ? item.title : "", item.details].filter(Boolean).join(" : ");
      target.details = [target.details, extra ? `${item.source} : ${extra}` : ""].filter(Boolean).join(" | ");
      target.coefficient ??= item.coefficient;
      target.max ??= item.max;
      target.publication ??= item.publication;
      if (target.published === null) target.published = item.published;
      target.references = [...referencesOf(target), ...referencesOf(item)];
    };
    const free = (item: PlannedAssessment) => known.filter((other) => !taken.has(other) && dayAndClasses(other) === dayAndClasses(item));
    // Titles first (the same title before a longer one), then the untitled entries, when a single pair is possible.
    let left = [...list];
    for (const test of [
      (a: PlannedAssessment, b: PlannedAssessment) => labelKey(a.title) === labelKey(b.title),
      (a: PlannedAssessment, b: PlannedAssessment) => sameTitle(a.title, b.title),
    ]) {
      left = left.filter((item) => {
        const target = free(item).find((other) => test(item, other));
        if (target) attach(item, target);
        return !target;
      });
    }
    const alone = left;
    left = left.filter((item) => {
      const candidates = free(item).filter((other) => labelKey(other.subject) === labelKey(item.subject));
      const rivals = alone.filter((other) => dayAndClasses(other) === dayAndClasses(item) && labelKey(other.subject) === labelKey(item.subject));
      if (candidates.length !== 1 || rivals.length !== 1 || !(isUntitled(item) || isUntitled(candidates[0]))) return true;
      attach(item, candidates[0]);
      return false;
    });
    result.push(...left.map((item) => ({ ...item, references: referencesOf(item) })));
  }
  result.sort((a, b) => a.date - b.date || a.id.localeCompare(b.id));
  // Two assessments with the same day, classes and title: distinct ids ("~2"), like every list of stable ids.
  const seen = new Map<string, number>();
  for (const item of result) {
    const count = (seen.get(item.id) ?? 0) + 1;
    seen.set(item.id, count);
    if (count > 1) item.id = `${item.id}~${count}`;
  }
  return result;
};

export const assessments = async (
  session: SessionHandle,
  from: Date,
  to: Date,
  classes: string[] = [],
  options: { exams?: boolean; remember?: Remember } = {},
): Promise<AssessmentsResult> => {
  const remember = options.remember ?? forget;
  const nb = await fromNotebook(session, from, to, classes, remember);
  const gr = await fromGrades(session, from, to, classes, options);
  const ds = await remember("dslist", () => fromWrittenTests(session, from, to, classes));
  const items = merge([nb.items, gr.items, ds ?? []]);
  const counts = (source: PlannedAssessment["source"], count: number) => {
    const listed = items.filter((item) => item.source === source).length;
    return { count, listed, merged: count - listed };
  };
  const sources: Sources = {
    notebook: { available: true, reason: nb.truncated ? `too_many_lessons:${MAX_LESSONS}` : "", ...counts("notebook", nb.items.length),
      ...(nb.truncated ? { truncated: true, readTo: nb.readTo } : {}) },
    grades: { available: true, reason: "", ...counts("grades", gr.items.length), periods: gr.periods, skippedPeriods: gr.skippedPeriods },
    dslist: ds === null
      ? { available: false, reason: "access_denied", ...counts("dslist", 0) }
      : { available: true, reason: "", ...counts("dslist", ds.length) },
  };
  return { items, sources };
};
