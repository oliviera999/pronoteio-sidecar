import type { Assignment, TimetableClassActivity, TimetableClassDetention, TimetableClassLesson } from "pawnote";
import type { GradeStatus } from "./pronote/encoding.js";
import { localString, wallToEpoch } from "./time.js";

/**
 * Wall-clock times of an item, as Pronote shows them ("2026-11-12 17:10"), keyed by the name of the timestamp field
 * they belong to: { start: "2026-11-12 17:10", end: "2026-11-12 18:05" }. Sidecar 0.9.0, no time zone conversion:
 * local_pronoteio converts them with Moodle's time zone database. Absent fields are null timestamps.
 */
export type LocalTimes = Record<string, string>;

/** LocalTimes of the given wall Dates (null and undefined left out). */
export const localTimes = (dates: Record<string, Date | null | undefined>): LocalTimes => {
  const result: LocalTimes = {};
  for (const [key, date] of Object.entries(dates)) {
    if (date instanceof Date && !Number.isNaN(date.getTime())) result[key] = localString(date);
  }
  return result;
};

/** Shapes documented in plugin/classes/connector/connector_interface.php (timestamps in seconds). */
export type Lesson = {
  id: string;
  subject: string;
  teacher: string;
  rooms: string[];
  groups: string[];
  start: number;
  end: number;
  cancelled: boolean;
  status: string;
  /** 0.9.0: wall-clock start and end ("2026-11-12 17:10"), see LocalTimes. */
  local?: LocalTimes;
};

export type Homework = {
  id: string;
  subject: string;
  description: string;
  due: number;
  groups: string[];
  attachments: { name: string; url: string }[];
  /** 0.9.0: wall-clock due date, see LocalTimes. */
  local?: LocalTimes;
};

export type Resource = { id: string; name: string; type: "class" | "group" };

export type Student = {
  id: string;
  /**
   * Opaque key of the Pronote student, the same in every class and group of the session: tells two homonyms apart
   * (the stable id only depends on the name).
   */
  key: string;
  firstname: string;
  lastname: string;
  email: string | null;
  birthdate: number | null;
};

/** Absence (Pronote genre 13) or late arrival (genre 14) read in a call sheet. */
export type Absence = {
  id: string;
  studentid: string;
  start: number;
  end: number;
  justified: boolean;
  reason: string;
  kind: "absence" | "late";
  /** 0.9.0: wall-clock times of the timestamp fields, see LocalTimes. */
  local?: LocalTimes;
};

export type Grade = { studentid: string; value: number | null; status: GradeStatus };

/** Assessment options, all settable from Moodle. */
export type Assessment = {
  /** Existing Pronote assessment to update, null to create one. */
  id: string | null;
  title: string;
  /** Assessment date (seconds). */
  date: number;
  /** Date from which students and parents see the grade (seconds), null for immediately. */
  publication: number | null;
  /** Scale ("barème"). */
  max: number;
  coefficient: number;
  /** "Ramener sur 20". */
  scaleTo20: boolean;
  /** "Devoir facultatif": only counted if it raises the average. */
  optional: boolean;
  /** "Bonus": only points above the average count. */
  bonus: boolean;
  comment: string;
};

/**
 * Period of the grade context. Since 0.11.0, "start" and "end" give its first and last day as wall-clock dates
 * ("2026-09-01"), read in the instance parameters (absent when Pronote does not give them).
 */
export type Period = { id: string; name: string; current: boolean; start?: string; end?: string };

/** Tab a service comes from: grade entry (tab 23) and/or skills assessments (tab 65). */
export type ServiceKind = "grades" | "competencies";

export type Service = {
  id: string;
  name: string;
  subject: string;
  resourceid: string;
  resourcename: string;
  type: "class" | "group";
  /** Periods (stable ids) in which the service is graded: a group may be graded by semester only. */
  periods: string[];
  /** 0.8.0: tabs listing the service (absent from GET /grades/context, whose services are the grade ones). */
  kinds?: ServiceKind[];
};

export type GradeContext = {
  periods: Period[];
  services: Service[];
  /** Largest scale accepted by the school, null when unknown. */
  maxScale: number | null;
};

export type PushResult = {
  assessmentid: string | null;
  written: number;
  rejected: { studentid: string; reason: string }[];
  dryRun: boolean;
};

/** One subject line of a report card. Averages as Pronote shows them (usually out of 20). */
/** Part of a report card subject taught separately ("sous-service"): its own teachers and averages. */
export type ReportSubservice = {
  subject: string;
  teachers: string[];
  coefficient: number | null;
  average: number | null;
  classAverage: number | null;
  min: number | null;
  max: number | null;
  status: string;
};

/** Assessment of a transcript ("relevé de notes", PageReleve): only with source=transcript. */
export type ReportAssessment = {
  /** "YYYY-MM-DD", "" when unknown. */
  date: string;
  title: string;
  grade: number | null;
  /** Annotation written instead of the grade ("Abs", "Disp"...), "" otherwise. */
  status: string;
  scale: number | null;
  coefficient: number | null;
  classAverage: number | null;
};

export type ReportSubject = {
  subject: string;
  teachers: string[];
  coefficient: number | null;
  average: number | null;
  classAverage: number | null;
  min: number | null;
  max: number | null;
  /** Annotation written instead of the average ("Abs", "Disp"...), "" otherwise. */
  status: string;
  comments: string[];
  /** 0.12.0: rank of the student in the subject, null when Pronote does not give it. */
  rank: number | null;
  /** 0.12.0: label of the group of a group service (speciality, language, option), "" otherwise. */
  group: string;
  /** 0.12.0: sub-services, [] when the service has none. */
  subservices: ReportSubservice[];
  /** 0.12.0: assessments of the subject (transcript only, [] for a report card). */
  assessments: ReportAssessment[];
};

/** General comment of a report card: kind from its Pronote genre (0 general, 1-3/8 class council, 4-6 comment, 7 CPE). */
export type ReportComment = { kind: "general" | "council" | "comment" | "cpe" | "other"; title: string; text: string };

/** Report card ("bulletin") of a student for a period, read in the teacher space (PageBulletins). */
export type Report = {
  studentid: string;
  lastname: string;
  firstname: string;
  period: string;
  /** 0.12.0: "published" (subjects present), "unpublished" (only a message of Pronote), "empty" (nothing). */
  state: "published" | "unpublished" | "empty";
  average: number | null;
  classAverage: number | null;
  /** 0.12.0: general rank of the student and size of the class, null when Pronote does not give them. */
  rank: number | null;
  classSize: number | null;
  subjects: ReportSubject[];
  comments: ReportComment[];
  /** Summaries written by Pronote in the footer ("3 demi-journées dont 1 non justifiée"...). */
  attendance: { absences: string; lates: string; punishments: string; sanctions: string };
  /** 0.12.0: publication notice of Pronote (strInfoDatePublication), "" otherwise. */
  publication: string;
  /** Message of Pronote when there is no report card to show (not published, no grade...), "" otherwise. */
  message: string;
};

export type ReportContext = {
  /** Whether the account may open the report card tab, null when unknown. */
  allowed: boolean | null;
  classes: { id: string; name: string; principal: boolean; taught: boolean }[];
  periods: Period[];
};

/**
 * Timestamp (seconds) of a wall Date read from Pronote, in the school's time zone (time.ts). Until 0.8.0 the host's
 * time zone was used: one hour too early on a host in UTC+1 while Casablanca is in UTC+0.
 */
export const seconds = (date: Date): number => wallToEpoch(date);

export const lessonFromPawnote = (
  item: TimetableClassLesson | TimetableClassActivity | TimetableClassDetention,
): Lesson | null => {
  if (item.is !== "lesson") return null;
  return {
    id: item.id,
    subject: item.subject?.name ?? "",
    teacher: item.teacherNames.join(", "),
    rooms: [...item.classrooms],
    groups: [...item.groupNames],
    start: seconds(item.startDate),
    end: seconds(item.endDate),
    cancelled: item.canceled,
    status: item.status ?? "",
    local: localTimes({ start: item.startDate, end: item.endDate }),
  };
};

export const homeworkFromPawnote = (item: Assignment): Homework => ({
  id: item.id,
  subject: item.subject.name,
  description: item.description,
  due: seconds(item.deadline),
  // TODO: Pawnote does not expose the target groups of an assignment; resolve them via item.resourceID.
  groups: [],
  attachments: item.attachments.map((file) => ({ name: file.name, url: file.url })),
  local: localTimes({ due: item.deadline }),
});

/** Splits a Pronote display name "NOM Prénom" (upper-case words form the last name). */
export const splitDisplayName = (label: string): { lastname: string; firstname: string } => {
  const words = label.trim().split(/\s+/);
  let index = 0;
  while (index < words.length - 1 && /\p{L}/u.test(words[index]) && words[index] === words[index].toLocaleUpperCase("fr")) {
    index++;
  }
  if (index === 0) index = 1;
  return { lastname: words.slice(0, index).join(" "), firstname: words.slice(index).join(" ") };
};

/** Lesson of the teacher read in the teacher space (PageEmploiDuTemps), with its notebook flags. */
export type TeacherLesson = Lesson & {
  /** The lesson has a notebook entry ("cahier de textes"). */
  hasNotebook: boolean;
  /** The notebook entry is published to students and families. */
  notebookPublished: boolean;
  /** The call sheet has been done. */
  attendanceDone: boolean;
  /** The teacher may modify this lesson (Pronote "modifiable": rights of the profile and lock of the week). */
  editable: boolean;
  /** The rooms and equipment of this lesson may be changed (Pronote "ressourcesModifiables"). */
  roomsEditable: boolean;
  /**
   * Stable id without discriminant ('l:<Y-m-d H:i>|<class or group>|<subject>'), equal to "id" unless several lessons
   * share it (cancelled lesson and moved lesson after a change of room, split lesson): "id" then ends with "|r:<room>"
   * or "|n:<rank>" (sidecar 0.7.0).
   */
  baseId: string;
  /** Number of lessons sharing baseId (1: no ambiguity). */
  duplicates: number;
};

/** File or link attached to a notebook content or homework. The file URL is bound to the current session. */
export type Attachment = { name: string; kind: "file" | "link"; url: string | null };

/** Category kinds of a notebook content (PageSaisieCahierDeTextes_General.ListeCategories[].G). */
export const CONTENT_KIND = {
  custom: 0,
  lesson: 1,
  correction: 2,
  writtenTest: 3,
  oralTest: 4,
  td: 5,
  tp: 6,
  skillsAssessment: 7,
  epi: 8,
  ap: 9,
  visio: 12,
  ccf: 13,
  certifyingAssessment: 14,
} as const;

/** Content kinds that flag an assessment. */
export const ASSESSMENT_KINDS: number[] = [
  CONTENT_KIND.writtenTest,
  CONTENT_KIND.skillsAssessment,
  CONTENT_KIND.ccf,
  CONTENT_KIND.certifyingAssessment,
];

export type NotebookContent = {
  id: string;
  title: string;
  /** HTML. */
  description: string;
  /** HTML. */
  objectives: string;
  category: { name: string; kind: number };
  /** Written test, skills assessment, CCF, certifying assessment, or linked to a graded assessment. */
  isAssessment: boolean;
  attachments: Attachment[];
  themes: string[];
};

export type NotebookHomework = {
  id: string;
  /** HTML. */
  description: string;
  /** Due date (seconds). */
  due: number;
  /** Date given (seconds), null when unknown. */
  given: number | null;
  /** Estimated duration in minutes, null when unset. */
  minutes: number | null;
  /** 0 unset, 1 easy, 2 medium, 3 hard. */
  difficulty: number;
  /** 0 none, 1 paper, 2 online (Pronote), 3 kiosk, 4 audio recording. */
  returnKind: number;
  forAll: boolean;
  /** "NOM Prénom" of the targeted students, only when not for all. */
  students: string[];
  attachments: Attachment[];
  /** 0.9.0: wall-clock due and given dates, see LocalTimes. */
  local?: LocalTimes;
};

/** Notebook entry ("cahier de textes") of one lesson. */
export type Notebook = {
  lesson: TeacherLesson;
  locked: boolean;
  published: boolean;
  /** Publication date (seconds), null when unknown. */
  publication: number | null;
  /** Note for the next lesson: teacher only, never shown to students. */
  noteForNext: string;
  /** Private comment: teacher only. */
  privateComment: string;
  contents: NotebookContent[];
  homework: NotebookHomework[];
  /** 0.9.0: wall-clock publication date, see LocalTimes. */
  local?: LocalTimes;
};

export type NotebookResult = { items: Notebook[]; lessons: number; truncated: boolean };

/** Assessment planned in the teacher's notebook, in the grade entry or in the school written tests list. */
export type PlannedAssessment = {
  id: string;
  source: "notebook" | "grades" | "dslist";
  date: number;
  end: number | null;
  subject: string;
  groups: string[];
  title: string;
  /** Notebook: category name; grades: "graded"; dslist: "written test". */
  kind: string;
  published: boolean | null;
  publication: number | null;
  coefficient: number | null;
  max: number | null;
  details: string;
  /** 0.9.0: wall-clock times of the timestamp fields, see LocalTimes. */
  local?: LocalTimes;
  /** 0.21.0: every source that gives this assessment, the first one being "source" (see PlannedReference). */
  references?: PlannedReference[];
};

/** Assessment in one source. "id": assessment id of the grade entry (d:…) with its service and period, else planned id. */
export type PlannedReference = { source: PlannedAssessment["source"]; id: string; title: string; service?: string; period?: string };

export type SourceState = {
  available: boolean;
  reason: string;
  /** Assessments read in the source. 0.21.0: count = listed + merged. */
  count: number;
  /** Items given under this source. */
  listed?: number;
  /** Assessments of this source attached to an item of another source (the same test, see "references"). */
  merged?: number;
  /** Grades: periods read (stable ids), and exam periods of the range left aside. */
  periods?: string[];
  skippedPeriods?: string[];
  /** Notebook: too many lessons, those after "readTo" (timestamp) were not read. */
  truncated?: boolean;
  readTo?: number;
};
export type Sources = Record<string, SourceState>;
export type AssessmentsResult = { items: PlannedAssessment[]; sources: Sources };

/** Information on the open session, for the health check. */
export type SessionInfo = {
  displayname: string;
  version: string;
  tabs: number[];
  rights: Record<string, unknown>;
  maxScale: number | null;
  /** 0.13.0: whether the skills levels of the school were read at login ("school") or not ("fallback"). */
  levelsSource?: "school" | "fallback";
  functions: Record<string, { name: string; onglet: number | null; configured: boolean }>;
  writeMode: "simulate" | "live";
  /** 0.9.0: version of the Pronote server and whether it is validated (writes refused otherwise, see formats.ts). */
  pronoteversion?: string;
  validated?: boolean;
  classes: { id: string; name: string; type: "class" | "group"; taught: boolean; principal: boolean }[];
  /** 0.10.0: space of the session (mobile: Pawnote login; web: Espace Professeurs) and how it was opened. */
  space?: "mobile" | "web";
  login?: "token" | "credentials";
  /** 0.10.0: tabs of the web session sent in X-Pronoteio-Web-Session. */
  webtabs?: number[];
};

/** Comparable form of a label: lower case, no accents, single spaces. */
export const normalise = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Plain text of an HTML fragment, whitespace collapsed, truncated. */
export const plainText = (html: string, max = 300): string => {
  const text = html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

/* ---- Lot 2 (0.7.0): grades overview, skills, report comments, messaging, news, locker, quizzes ---- */

/**
 * Comparable form of a class or group label: normalise(), then brackets, dashes and any other punctuation become
 * single spaces ("[T06AP ORIENT]" → "t06ap orient", "[1-SPE SVT-10]" → "1 spe svt 10"). Same rule as
 * get_pronote_classes::normalise() in local_olutionmcp.
 */
export const labelKey = (value: string): string => normalise(value).replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Does a class or group label match a wanted label? Both sides go through labelKey(); the wanted label matches when
 * equal, or when it is a prefix that ends at a word boundary: followed by a space ("T06AP" keeps "[T06AP ORIENT]"),
 * or by a digit when the wanted label ends with a letter ("1G" keeps "1G3"). A wanted label ending with a digit never
 * catches a longer number ("T11" does not keep "T110").
 */
export const labelMatches = (label: string, wanted: string): boolean => {
  const key = labelKey(label);
  const want = labelKey(wanted);
  if (want === "" || key === "") return false;
  if (key === want) return true;
  if (!key.startsWith(want)) return false;
  const next = key.charAt(want.length);
  return next === " " || (/[0-9]/.test(next) && /[a-z]/.test(want.charAt(want.length - 1)));
};

/** Label filter: a group is kept when one of the wanted labels matches it (labelMatches), all kept when none. */
export const matchesLabels = (groups: string[], wanted: string[]): boolean => {
  const filter = wanted.filter((label) => labelKey(label) !== "");
  if (filter.length === 0) return true;
  return filter.some((label) => groups.some((group) => labelMatches(group, label)));
};

export type OverviewGrade = {
  /** "NOM Prénom". */
  student: string;
  value: number | null;
  status: GradeStatus;
  comment: string;
};

export type OverviewAssessment = {
  id: string;
  title: string;
  date: number;
  publication: number | null;
  max: number | null;
  coefficient: number | null;
  optional: boolean;
  bonus: boolean;
  locked: boolean;
  hasGrades: boolean;
  classAverage: number | null;
  /** Sub-service ("Écrit", "Oral") the assessment belongs to, "" when the service has none. */
  subservice: string;
  grades: OverviewGrade[];
  /** 0.9.0: wall-clock times of the timestamp fields, see LocalTimes. */
  local?: LocalTimes;
};

export type OverviewService = Service & { assessments: OverviewAssessment[] };

export type GradeOverview = {
  periods: Period[];
  period: { id: string; name: string };
  services: OverviewService[];
};

export type Unavailable = { available: false; reason: string };

export type CompetencyRating = { student: string; skill: string; level: number | null; observation: string };

/**
 * Skill of an assessment. 0.8.0: domainCode ("D2"), number ("4.1"), code ("D2/4.1"), cycle ("Cycle 3"); "name" no
 * longer carries the number when Pronote writes it at the start of the label.
 */
export type CompetencySkill = {
  id: string;
  name: string;
  domain: string;
  domainCode: string;
  number: string;
  code: string;
  cycle: string;
};

export type CompetencyItem = {
  id: string;
  title: string;
  date: number | null;
  publication: number | null;
  /** 0.8.0: publication to parents (Pronote's date, else publication + parentsDelayDays), null when unknown. */
  publicationParents: number | null;
  coefficient: number | null;
  /** 0.8.0: taken into account in the "bilans de cycle" (priseEnCompteDansBilan). */
  cycleReport: boolean;
  subject: string;
  resourcename: string;
  type: "class" | "group";
  /** 0.8.0: stable id of the service (s:…). */
  serviceid: string;
  /** 0.21.0: period of the assessment itself ("p:Trimestre 1"), null when Pronote does not give it. */
  period: string | null;
  skills: CompetencySkill[];
  ratings: CompetencyRating[];
  /** 0.9.0: wall-clock times of the timestamp fields, see LocalTimes. */
  local?: LocalTimes;
};

/**
 * Mastery level or annotation of the school (0.13.0, General.ListeNiveauxDAcquisitions): "code" is the genre the client
 * sends (1 to 6 mastery levels, 7 absent, 8 not assessed, 9 exempted, 10 not handed in); "active": the school lets it be
 * used in assessments; "status": an annotation, not a mastery level; "points": weighting of the level; "positions":
 * labels of the LSU positionings.
 */
export type AcquisitionLevel = {
  code: number;
  name: string;
  abbreviation: string;
  color: string;
  active: boolean;
  status: boolean;
  points: number | null;
  brevetPoints: number | null;
  positions: { kind: number; name: string; abbreviation: string }[];
};

export type CompetencyOverview = {
  available: boolean;
  reason: string;
  /** 0.13.0: the ACTIVE mastery levels only (the school's when levelsSource is "school"). */
  levels: AcquisitionLevel[];
  /** 0.13.0: the active annotations (absent, not assessed, exempted, not handed in). */
  statuses: AcquisitionLevel[];
  /** 0.13.0: "school" (read at login), or "fallback" (client enumeration: no level may be written). */
  levelsSource: "school" | "fallback";
  period: { id: string; name: string };
  /** 0.21.0: "notapplied" when an assessment came without its period: it is kept, and may belong to another one. */
  periodFilter: "applied" | "notapplied";
  /** 0.8.0: days between the publication to students and to parents, null when unknown. */
  parentsDelayDays: number | null;
  /** 0.8.0: services of the period (both tabs, filtered by classes) with their kinds. */
  services: Service[];
  items: CompetencyItem[];
};

/** Item of the skills referential of a service (0.8.0). */
export type ReferentialItem = {
  id: string;
  cycle: string;
  domain: string;
  domainCode: string;
  element: string;
  number: string;
  code: string;
  name: string;
};

/** 0.12.0: general comments of the main teacher (tab 27): why nothing came back, and the kinds read. */
export type GeneralComments = {
  available: boolean;
  /** "", "access_denied", "pronote_refused" (0.17.0), "no_kind" or "format_unknown" ("not_principal" until 0.16.x). */
  reason: string;
  /** Kind used for students[].general (the global/general one, else the first read). */
  kind: string;
  kinds: { name: string; rubric: boolean }[];
  /** Member paths and types of the answer that was not understood (never a value). */
  shape?: string[];
  /**
   * 0.14.0: where the general comments come from: "kinds" (PageAppreciationsGenerales, one call per kind) or
   * "reportcards" (report card of each student, when no kind comes back: "reason" keeps the first cause).
   */
  source?: "kinds" | "reportcards";
  /** Request that gave the kinds (see comments.ts kindRequests). */
  variant?: string;
  /** reportcards: page of students read (one report card each), as the other per-student routes. */
  page?: { total: number; offset: number; read: string[]; remaining: string[]; partial: boolean; retry_after: number };
};

export type ReportComments = {
  available: boolean;
  reason: string;
  class: { id: string; name: string };
  period: { id: string; name: string };
  /** null (0.12.0) when the account is main teacher of the class without teaching a service in it. */
  service: { id: string; name: string } | null;
  closed: boolean;
  maxLength: number | null;
  classComment: string | null;
  /** 0.18.0 (lot A1): main teacher's general comment of the class, null when empty or not read (see the reason). */
  generalClassComment?: string | null;
  /** 0.18.0: "" when read, "capture_missing" when no page carried it (shape never captured, D51), "not_main_teacher". */
  generalClassCommentReason?: string;
  general: GeneralComments;
  students: { student: string; comment: string | null; general: string | null; generals: { kind: string; text: string }[] }[];
};

export type DiscussionFolder = "inbox" | "sent" | "drafts" | "archive" | "trash";

/** Kind of a messaging participant or recipient, from its TypeHttpRessource (1, 2, 3, 4, 5, 34). */
export type ParticipantKind = "class" | "group" | "teacher" | "student" | "parent" | "staff" | "unknown";

export type Participant = { label: string; kind: ParticipantKind };

export type Discussion = {
  id: string;
  subject: string;
  participants: string[];
  lastDate: number;
  unread: boolean;
  count: number;
  folder: DiscussionFolder;
  /** Participants read with SaisiePublicMessage ([] in listings and when the call fails). */
  participantsDetail: Participant[];
  canReply: boolean;
  /** Discussion of the "drafts" folder. */
  draft: boolean;
};

export type DiscussionsResult = { available: boolean; reason: string; disabled: boolean; items: Discussion[] };

export type Message = { id: string; author: string; date: number; text: string; attachments: Attachment[]; draft: boolean };

/* ---- Communication (0.2.0), docs/pronoteio/communication.md section 4 ---- */

export type RecipientKind = "class" | "group" | "teacher" | "student" | "parent" | "staff";

/** Possible recipient of a message (ListePublics), minimised: label, nature, classes and children only. */
export type Recipient = {
  /** "r:<kind>|<label>". */
  id: string;
  kind: RecipientKind;
  label: string;
  /** Student: his or her classes; class or group: []. */
  classes: string[];
  /** Refuses messages (discussionInterdit / refusMess). */
  refuses: boolean;
  /** Parent only: label and class of each child. */
  children: { label: string; class: string }[];
  /** Teacher: "main" | "tutor" | ""; staff: function label; otherwise "". */
  role: string;
  /** Student, class or group taught by the account. */
  taught: boolean;
};

export type RecipientsResult = {
  available: boolean;
  reason: string;
  disabled: boolean;
  items: Recipient[];
  total: number;
  truncated: boolean;
};

export type MessagingPrefs = {
  disabled: boolean;
  onlyParentsStudents: boolean;
  /** Hour from which messages are sent, null when unknown. */
  hourBefore: number | null;
  /** Hour until which messages are sent, null when unknown. */
  hourAfter: number | null;
  /** 1 Monday … 7 Sunday. */
  workingDays: { day: number; active: boolean }[];
  nonWorkingDays: { day: number; active: boolean; holiday: boolean }[];
  autoReply: string;
  /** Next opening computed from the ranges (seconds), null when open or unknown. */
  reopensAt: number | null;
};

export type NewsScope = "received" | "sent" | "drafts" | "templates" | "library";

export type NewsQuestionKind = "ack" | "text" | "single" | "multiple" | "none" | "noanswer";

export type NewsAnswer = { choices: number[]; text: string; acknowledged: boolean };

export type NewsQuestion = {
  /** "q1", "q2"… */
  id: string;
  /** HTML. */
  text: string;
  kind: NewsQuestionKind;
  choices: { rank: number; label: string; free: boolean }[];
  maxLength: number | null;
  answer: NewsAnswer | null;
};

export type NewsItem = {
  id: string;
  title: string;
  date: number;
  author: string;
  category: string;
  read: boolean;
  survey: boolean;
  /** HTML (texts of the questions, kept for compatibility). */
  text: string;
  attachments: Attachment[];
  kind: "information" | "survey";
  scope: NewsScope;
  published: boolean;
  state: "published" | "future" | "past" | "draft" | "template";
  start: number | null;
  end: number | null;
  /** detailPublicSuccinct. */
  publicSummary: string;
  sharedWith: string[];
  locked: boolean;
  anonymous: boolean;
  /** estAuteur. */
  mine: boolean;
  withoutAnswer: number | null;
  answeredPercent: number | null;
  questions: NewsQuestion[];
  /** Audience read from the raw members (sent and draft items), null when Pronote does not send them. */
  audience: NewsAudienceDetail | null;
  /** 0.21.0: false when the item comes from the list without its content (text and questions unknown, not empty). */
  contentRead: boolean;
};

/** Contents of some items (GET /news/details, 0.21.0). */
export type NewsDetails = {
  items: NewsItem[];
  /** Contents that could not be read: not_found, access_denied, refused, format. */
  failed: { id: string; reason: "not_found" | "access_denied" | "refused" | "format" }[];
  /** Ids not read (deadline of the queue reached): ask them again after retry_after seconds. */
  remaining: string[];
  retry_after: number;
  /** Whether the read state of the items was read again after the contents. */
  readStateChecked: boolean;
  /** Items unread before and read after, without any write of the sidecar. */
  markedRead: string[];
};

/** Audience of an item as read (labels only): what POST /news needs to recreate it. */
export type NewsAudienceDetail = {
  classes: string[];
  groups: string[];
  students: boolean;
  parents: "none" | "one" | "all";
  mainTeachers: boolean;
  tutors: boolean;
  individuals: Participant[];
};

export type NewsResults = {
  news: { id: string; title: string; kind: "information" | "survey"; anonymous: boolean; recipients: number | null; answered: number | null };
  nominative: boolean;
  questions: {
    id: string;
    /** Raw text (HTML as Pronote sends it). */
    text: string;
    kind: NewsQuestionKind;
    total: number | null;
    answered: number | null;
    choices: { rank: number; label: string; count: number }[];
    /** Free answers, without names. */
    texts: string[];
    /** [] unless nominative. */
    respondents: { label: string; class: string; date: number | null; answer: NewsAnswer }[];
  }[];
};

export type DistributionList = {
  /** "dl:<label>". */
  id: string;
  label: string;
  public: boolean;
  mine: boolean;
  author: string;
  members: Participant[];
  count: number;
};

export type Notification = {
  id: string;
  /** Label of the notification group. */
  group: string;
  /** Raw "type". */
  kind: string;
  action: string;
  date: number;
  title: string;
  text: string;
  count: number | null;
};

export type MeetingWish = {
  /** "w<n>". */
  id: string;
  /** Label of the parent. */
  with: string;
  student: string;
  class: string;
  duration: number | null;
  wish: number | null;
  validated: boolean | null;
};

export type MeetingPart = "wishes" | "unavailability" | "planning";

export type MeetingSession = {
  /** "mt:<label>|<date>". */
  id: string;
  label: string;
  date: number;
  /** "HH:MM". */
  start: string;
  end: string;
  entryFrom: number | null;
  entryTo: number | null;
  /** 0.21.0: null when the session read cannot tell (tab 92 or 91 closed there), see unverified. */
  canEnterWishes: boolean | null;
  canEnterUnavailability: boolean | null;
  /** 0.21.0: parts that the session read could not give (their tab is closed to it): an empty list there proves nothing. */
  unverified: MeetingPart[];
  wishOptions: { code: number; label: string }[];
  wishes: MeetingWish[];
  unavailability: { slotStart: number | null; slotMinutes: number | null; session: number[]; mine: number[] };
  planningVisible: boolean;
  planning: {
    start: number;
    end: number | null;
    with: string;
    student: string;
    room: string;
    happened: boolean | null;
    visio: boolean;
    local?: LocalTimes;
  }[];
  /** 0.9.0: wall-clock times of the timestamp fields, see LocalTimes. */
  local?: LocalTimes;
};

export type Appointment = {
  /** "rdv:<date>|<subject>". */
  id: string;
  date: number;
  end: number | null;
  subject: string;
  /** Raw description. */
  description: string;
  participants: string[];
  place: string;
  status: string;
  mode: string;
  /** 0.9.0: wall-clock times of the timestamp fields, see LocalTimes. */
  local?: LocalTimes;
};

export type ForumTopic = {
  /** "ft:<title>|<date>". */
  id: string;
  title: string;
  author: string;
  subject: string;
  themes: string[];
  state: string;
  moderated: boolean;
  unread: number;
  members: number;
  toModerate: number;
  excluded: number;
  date: number;
};

export type ForumPost = {
  id: string;
  author: string;
  date: number;
  /** HTML. */
  text: string;
  important: boolean;
  state: string;
};

/* ---- Write inputs and results of the communication lot ---- */

export type WriteAttachmentRef = { name: string; fileId?: string; url?: string };

export type MessageRecipientKind = RecipientKind | "list";

export type MessageWrite = {
  mode: "new" | "reply" | "draft" | "draft_update" | "draft_delete";
  subject?: string;
  /** Plain text: lines become paragraphs. */
  text?: string;
  /** "list": distribution list, replaced by its members. */
  recipients?: { kind: MessageRecipientKind; label: string }[];
  /** Reply: id of the discussion; draft update or deletion: id of the discussion of the "drafts" folder. */
  discussion?: string;
  attachments?: WriteAttachmentRef[];
  dryRun: boolean;
};

export type MessageWriteResult = {
  /** Draft modes add the draft text and attachment names, so that Moodle can restore it (or report lost files). */
  before: (Discussion & { text?: string; attachments?: string[] }) | null;
  after: { subject: string; recipients: string[]; text: string; attachments: string[]; discussion: Discussion | null; deleted: boolean };
  /** True for new and reply, false for drafts. */
  irreversible: boolean;
  written: boolean;
  dryRun: boolean;
  request: Record<string, unknown>;
  validated: false;
};

export type MailboxAction = "read" | "unread" | "archive" | "unarchive" | "trash" | "restore";

export type MailboxState = { id: string; subject: string; folder: DiscussionFolder; unread: boolean };

export type MailboxResult = {
  before: MailboxState[];
  after: MailboxState[];
  written: boolean;
  dryRun: boolean;
  requests: Record<string, unknown>[];
  validated: false;
};

export type DistributionListWrite = {
  action: "create" | "update" | "delete";
  /** update, delete: "dl:<label>". */
  id?: string;
  label?: string;
  public?: boolean;
  members?: { kind: RecipientKind; label: string }[];
};

export type DistributionListWriteResult = {
  before: DistributionList | null;
  after: DistributionList | null;
  written: boolean;
  dryRun: boolean;
  request: Record<string, unknown>;
  validated: false;
};

export type NewsResponseWrite = {
  read?: boolean | null;
  acknowledge?: boolean | null;
  answers?: { question: string; choices?: number[]; text?: string }[];
  remove?: boolean;
};

export type NewsResponseResult = {
  before: NewsItem;
  after: NewsItem;
  written: boolean;
  dryRun: boolean;
  request: Record<string, unknown>;
  irreversible: boolean;
  validated: false;
};

export type NewsAudience = {
  classes?: string[];
  groups?: string[];
  students?: boolean;
  /** avecResp1 / avecResp2. */
  parents?: "none" | "one" | "all";
  mainTeachers?: boolean;
  tutors?: boolean;
  individuals?: { kind: RecipientKind; label: string }[];
};

export type NewsWrite = {
  mode: "create" | "update" | "delete" | "publish" | "unpublish";
  id?: string;
  kind?: "information" | "survey";
  title?: string;
  /** Nature label. */
  category?: string;
  /** HTML: content of an information, optional introduction of a survey. */
  text?: string;
  start?: number;
  end?: number | null;
  anonymous?: boolean;
  template?: boolean;
  audience?: NewsAudience;
  questions?: { text: string; kind: "ack" | "text" | "single" | "multiple" | "none"; choices?: { label: string; free?: boolean }[]; maxLength?: number | null }[];
  attachments?: WriteAttachmentRef[];
};

export type NewsWriteResult = {
  before: NewsItem | null;
  after: NewsItem | null;
  written: boolean;
  dryRun: boolean;
  request: Record<string, unknown>;
  irreversible: boolean;
  limits: { maxTitle: number | null; maxAnswer: number | null };
  audienceCount: { parents: number | null; mainTeachers: number | null; tutors: number | null };
  validated: false;
};

export type MeetingWishesWrite = {
  wishes?: { id: string; duration?: number | null; wish?: number | null }[];
  unavailability?: number[] | null;
};

export type MeetingWishesResult = {
  before: MeetingSession;
  after: MeetingSession;
  written: boolean;
  dryRun: boolean;
  requests: Record<string, unknown>[];
  validated: false;
};

export type LockerItem = {
  id: string;
  name: string;
  date: number;
  from: string;
  read: boolean;
  category: string;
  files: Attachment[];
};

export type Quiz = {
  id: string;
  name: string;
  subject: string;
  level: string;
  questions: number;
  tags: string[];
  executions: number;
};
