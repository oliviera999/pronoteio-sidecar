import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { rememberUserData } from "../src/pronote/userdata.js";
import { fakeSession } from "./fake-session.js";
import { buildApp, createSession, get, post } from "./helpers/app.js";

const { callFunction } = await import("../src/teacher/functions.js");
const { checkFormat, correctiveOf, isValidated, noteVersion, resetDrifts, validatedVersions, writability } = await import("../src/pronote/formats.js");
const { config } = await import("../src/config.js");
const { readCache } = await import("../src/cache.js");

const page = JSON.parse(readFileSync(new URL("./fixtures/timetable-page.json", import.meta.url), "utf8"));

test("a renamed member of a Pronote answer gives pronote_format_changed with the function and the member", async () => {
  const { ListeCours, ...rest } = page;
  const renamed = { ...rest, ListeDesCours: ListeCours };
  const session = fakeSession({ PageEmploiDuTemps: () => renamed });
  await assert.rejects(callFunction(session, "timetablePage", {}), (error: any) => {
    assert.equal(error.status, 502);
    assert.equal(error.code, "pronote_format_changed:PageEmploiDuTemps:ListeCours");
    assert.equal(error.extra.function, "PageEmploiDuTemps");
    assert.equal(error.extra.field, "ListeCours");
    return true;
  });
  // The real format and an empty answer pass.
  assert.ok(await callFunction(fakeSession({ PageEmploiDuTemps: () => page }), "timetablePage", {}));
  assert.deepEqual(await callFunction(fakeSession({ PageEmploiDuTemps: () => ({}) }), "timetablePage", {}), {});
  assert.doesNotThrow(() => checkFormat("FonctionInconnue", { x: 1 }));
  assert.doesNotThrow(() => checkFormat("PageEmploiDuTemps", { autre: 1 }, { PRONOTEIO_FORMAT_CHECK: "off" }));
});

test("unknown Pronote version: reads allowed with a warning header, writes refused unless allowed", async () => {
  readCache.clear();
  const app = await buildApp({ logger: false });
  const session = fakeSession({ ListeEleves: () => ({ listeEleves: { _T: 24, V: [] } }) });
  (session as any).instance.version = [2026, 3, 1];
  rememberUserData(session, { resources: [{ id: "1#c1", label: "T06", genre: 1 as const, taught: true, principal: false }], tabs: [16] });
  const id = createSession(session);

  const read = await get(app, "/roster?resource=c%3AT06", id);
  assert.equal(read.statusCode, 200);
  assert.equal(read.headers["x-pronoteio-pronote-version"], "2026.3.1");
  assert.equal(read.headers["x-pronoteio-pronote-validated"], "false");

  const write = await post(app, "/timetable/lesson", { lesson: "l:2026-11-12 17:10|T06|AP", memo: "x" }, id);
  assert.equal(write.statusCode, 409);
  // 0.20.0: a local refusal of the sidecar, said as such (until 0.19.0: pronote_format_changed).
  assert.equal(write.json().error, "pronote_version_unvalidated");
  assert.equal(write.json().code, "pronote_version_unvalidated");
  assert.equal(write.json().reason, "unvalidated_version");
  assert.deepEqual(write.json().validated, ["2026.2.8"]);
  assert.equal(write.json().pronoteversion, "2026.3.1");
  assert.equal(session.calls.length, 1, "no call for the refused write");

  // A simulation is still allowed (nothing is written).
  const simulated = await post(app, "/timetable/lesson", { lesson: "l:2026-11-12 17:10|T06|AP", memo: "x", dryRun: true }, id);
  assert.notEqual(simulated.statusCode, 409);

  process.env.PRONOTEIO_ALLOW_UNVALIDATED_WRITES = "true";
  const allowed = await post(app, "/timetable/lesson", { lesson: "l:2026-11-12 17:10|T06|AP", memo: "x" }, id);
  delete process.env.PRONOTEIO_ALLOW_UNVALIDATED_WRITES;
  assert.equal(allowed.json().error, "write_mode_simulate", "passes the version check, stopped by the write mode");
  await app.close();
});

test("validated versions", () => {
  assert.deepEqual(validatedVersions({}), ["2026.2.8"]);
  assert.equal(isValidated("2026.2.8", {}), true);
  assert.equal(isValidated("2026.2.9", {}), false);
  assert.equal(isValidated("2026.2.9", { PRONOTEIO_VALIDATED_VERSIONS: "2026.2.8, 2026.2.9" }), true);
});

test("corrective version of a validated one: writable, unless strict or a format drift was seen", () => {
  resetDrifts();
  assert.equal(correctiveOf("2026.2.9", {}), "2026.2.8");
  assert.equal(correctiveOf("2026.2.7", {}), null, "an older version is not a corrective one");
  assert.equal(correctiveOf("2026.3.0", {}), null);
  assert.equal(correctiveOf("2027.2.9", {}), null);
  assert.equal(correctiveOf("2026.2.x", {}), null);
  assert.deepEqual(writability("2026.2.9", {}), { pronoteversion: "2026.2.9", validated: ["2026.2.8"], writable: true,
    reason: "corrective", base: "2026.2.8" });
  assert.equal(writability("2026.2.8", {}).reason, "validated");
  assert.equal(writability("", {}).reason, "unknown");
  assert.equal(writability("2026.3.1", {}).writable, false);
  assert.equal(writability("2026.3.1", { PRONOTEIO_ALLOW_UNVALIDATED_WRITES: "true" }).reason, "allowed");
  assert.deepEqual(writability("2026.2.9", { PRONOTEIO_STRICT_VERSIONS: "true" }).reason, "strict");
  // A drift seen on 2026.2.9 stops its writes; reads keep failing clearly.
  noteVersion("2026.2.9");
  assert.throws(() => checkFormat("PageNotes", { autre: 1 }, {}), (error: any) => error.extra.pronoteversion === "2026.2.9");
  assert.equal(writability("2026.2.9", {}).reason, "drift");
  assert.equal(writability("2026.2.9", {}).writable, false);
  resetDrifts();
});

/**
 * Reproduction of the refusal of 6/12/2026 (POST /grades from apply_plan, 409 pronote_format_changed, calls=0, 1 to 5 ms),
 * anonymised: creation of an assessment with a later publication, 3 students. Pronote had moved from 2026.2.8 to
 * 2026.2.9 (version check of P6), the request itself was valid.
 */
const request0612 = {
  service: "s:ENSEIGNEMENT SCIENTIFIQUE|T06",
  period: "p:Trimestre 1",
  assessment: { id: null, title: "Évaluation chapitre 3", date: 1796169600, publication: 1796774400, max: 20, coefficient: 1,
    scaleTo20: false, optional: false, bonus: false, comment: "" },
  grades: [
    { studentid: "e:ELEVE A|2008-01-01", value: 12.5, status: "" },
    { studentid: "e:ELEVE B|2008-02-02", value: null, status: "abs" },
    { studentid: "e:ELEVE C|2008-03-03", value: 17, status: "" },
  ],
  dryRun: false,
};

test("6/12 request on Pronote 2026.2.9: valid, sent to Pronote (corrective version), checkOnly without any call", async () => {
  resetDrifts();
  readCache.clear();
  const app = await buildApp({ logger: false });
  const session = fakeSession({});
  (session as any).instance.version = [2026, 2, 9];
  const id = createSession(session);
  const mode = config.writeMode;
  (config as any).writeMode = "live";
  try {
    // Blank write: schema, write mode and version checked, nothing asked of Pronote.
    const check = await post(app, "/grades", { ...request0612, checkOnly: true }, id);
    assert.equal(check.statusCode, 200);
    assert.deepEqual({ ...(check.json() as Record<string, unknown>), validated: undefined }, { checked: true, writable: true, refusal: "", code: "",
      writeMode: "live", pronoteversion: "2026.2.9", versionReason: "corrective", validated: undefined, base: "2026.2.8" });
    assert.equal(session.calls.length, 0);

    // Strict versions: the refusal of 6/12, now named for what it is, still before any call.
    process.env.PRONOTEIO_STRICT_VERSIONS = "true";
    const strict = await post(app, "/grades", request0612, id);
    const strictCheck = await post(app, "/grades", { ...request0612, checkOnly: true }, id);
    delete process.env.PRONOTEIO_STRICT_VERSIONS;
    assert.equal(strict.statusCode, 409);
    assert.equal(strict.json().code, "pronote_version_unvalidated");
    assert.equal(strict.json().reason, "strict");
    assert.equal(strict.json().pronoteversion, "2026.2.9");
    assert.match(strict.json().message, /avant tout appel à Pronote/);
    assert.equal(strictCheck.json().writable, false);
    assert.equal(strictCheck.json().code, "pronote_version_unvalidated");
    assert.equal(session.calls.length, 0, "no call for the refused write");

    // Default: the version check passes, the write goes to Pronote (here refused by the fake session, which knows nothing).
    const sent = await post(app, "/grades", request0612, id);
    assert.notEqual(sent.json().code, "pronote_version_unvalidated");
    assert.notEqual(sent.json().code, "pronote_format_changed");
    assert.ok(session.calls.length > 0, "the write reached Pronote");
  } finally {
    (config as any).writeMode = mode;
    await app.close();
  }
});

test("POST /grades: a malformed request is refused by the sidecar as validation_failed with the field", async () => {
  const app = await buildApp({ logger: false });
  const session = fakeSession({});
  const id = createSession(session);
  const bad = await post(app, "/grades", { ...request0612, assessment: { ...request0612.assessment, date: "2026-12-02" } }, id);
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().code, "validation_failed");
  assert.deepEqual(bad.json().fields, ["assessment.date"]);
  assert.equal(session.calls.length, 0);
  await app.close();
});
