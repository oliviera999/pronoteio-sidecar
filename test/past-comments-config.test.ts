import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

/*
 * 0.19.0 (lot A3) : les trois fonctions des appréciations des années précédentes déclarées dans le fichier de fonctions
 * (PRONOTEIO_FUNCTIONS_FILE), comme elles le seront après la capture : la route quitte « capture_missing ». Les noms
 * viennent de la fixture INVENTÉE (forme supposée, non validée) ; jamais de connexion à Pronote.
 */
const fixture = JSON.parse(readFileSync(new URL("./fixtures/past-comments-notvalidated.json", import.meta.url), "utf8"));
const example = JSON.parse(readFileSync(new URL("../pronote-functions.example.json", import.meta.url), "utf8"));
const file = join(mkdtempSync(join(tmpdir(), "sidecar-past-")), "pronote-functions.json");
writeFileSync(file, JSON.stringify({ ...example, ...fixture.__fixture.functions }));
process.env.PRONOTEIO_FUNCTIONS_FILE = file;

const { buildApp, createSession, get } = await import("./helpers/app.js");
const { pastCommentsCaptured } = await import("../src/teacher/pastComments.js");
const { pastSession } = await import("./helpers/past-comments-fixtures.js");

test("the three functions named in the functions file open the route (still validated: false)", async () => {
  assert.equal(pastCommentsCaptured(), true);
  const app = await buildApp({ logger: false });
  const fake = pastSession();
  const id = createSession(fake, { key: "past-config", login: { url: "https://demo.example/pronote", username: "prof-config", deviceuuid: "d" } });
  const answer = await get(app, "/reports/past-comments?year=y%3A2025-2026&class=c%3AT06&period=p%3ATrimestre%201", id);
  assert.equal(answer.statusCode, 200);
  const body = answer.json();
  assert.deepEqual([body.available, body.reason, body.validated], [true, "", false]);
  assert.deepEqual(body.years.map((item: { id: string }) => item.id), ["y:2025-2026", "y:2024-2025"]);
  assert.equal(body.items.length, 10);
  assert.deepEqual(fake.calls.map((call) => call.name), ["ListeAnneesBIA", "ListeElevesBIA", "ListeElevesBIA", "BulletinBIA"]);
  await app.close();
});
