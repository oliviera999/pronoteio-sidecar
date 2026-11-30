/**
 * 0.19.0 (lot A3): fake Pronote of the report card comments of the previous years (GET /reports/past-comments).
 *
 * NOT VALIDATED: test/fixtures/past-comments-notvalidated.json is INVENTED. No request and no answer of tab 227 was
 * ever captured on a real server; the shapes are supposed (see the note of the fixture and src/teacher/pastComments.ts).
 * Generated names ("ELEVE E01", "PROF A"), invented texts.
 */
import { readFileSync } from "node:fs";
import { rememberUserData } from "../../src/pronote/userdata.js";
import { functions, type TeacherFunction } from "../../src/teacher/functions.js";
import { PAST_COMMENT_FUNCTIONS } from "../../src/teacher/pastComments.js";
import { fakeSession, type FakeCall } from "../fake-session.js";

type Handler = (data: Record<string, any> | undefined, call: FakeCall) => Record<string, any>;

export const pastFixture = JSON.parse(readFileSync(new URL("../fixtures/past-comments-notvalidated.json", import.meta.url), "utf8"));

/** Names of the three functions as the test configuration declares them (the fixture; "ListeAnneesBIA" is invented). */
export const PAST_FUNCTIONS = pastFixture.__fixture.functions as Record<(typeof PAST_COMMENT_FUNCTIONS)[number], TeacherFunction>;

/** Runs "run" with the three functions declared, then puts back what was configured (nothing, by default). */
export const withPastFunctions = async <T>(run: () => Promise<T>, declared: Partial<typeof PAST_FUNCTIONS> = PAST_FUNCTIONS): Promise<T> => {
  const saved = Object.fromEntries(PAST_COMMENT_FUNCTIONS.map((key) => [key, functions[key]]));
  for (const key of PAST_COMMENT_FUNCTIONS) if (declared[key]) functions[key] = { ...declared[key] };
  try {
    return await run();
  } finally {
    for (const key of PAST_COMMENT_FUNCTIONS) functions[key] = saved[key];
  }
};

/** Handlers of the supposed chain, answered from the invented fixture. */
export const pastHandlers = (): Record<string, Handler> => ({
  ListeAnneesBIA: () => pastFixture.years,
  ListeElevesBIA: (data) => (data?.classe
    ? pastFixture.class[String(data.classe.L)] ?? { listePeriodes: { _T: 24, V: [] }, listeEleves: { _T: 24, V: [] } }
    : pastFixture.classes[String(data?.annee?.L)] ?? { listeClasses: { _T: 24, V: [] } }),
  BulletinBIA: (data) => (data?.annee?.L === "2025-2026" && data?.classe?.L === "T06" && data?.periode?.L === "Trimestre 1"
    ? pastFixture.reports : { listeBulletins: { _T: 24, V: [] } }),
});

/**
 * Fake session of the teacher "PROF A" (the holder named by the fixture), tab 227 open. "extra" replaces handlers;
 * "tabs" replaces the tabs of the account (null: tabs not received).
 */
export const pastSession = (extra: Record<string, Handler> = {}, tabs: number[] | null = [7, 16, 23, 105, 227]) => {
  const fake = fakeSession({ ...pastHandlers(), ...extra });
  rememberUserData(fake, { resources: [{ id: "2#t06", label: "T06", genre: 1 as const, taught: true, principal: true }], tabs,
    identity: { id: "109#profa", kind: 3, name: String(pastFixture.__fixture.holder), establishment: "" } });
  return fake;
};
