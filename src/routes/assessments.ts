import type { FastifyInstance } from "fastify";
import { requireSession } from "../session.js";
import * as teacher from "../teacher/index.js";
import { classesOf, type NotebookQuery } from "./notebook.js";
import { intervalQuery } from "./schemas.js";
import { epochToWall } from "../time.js";
import { partialReads } from "../partial.js";

const assessmentsQuery = {
  type: "object",
  required: ["from", "to"],
  properties: { ...intervalQuery.properties, classes: { type: "string", maxLength: 2000 }, exams: { type: "boolean" } },
} as const;

export default async function assessmentsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: NotebookQuery & { exams?: boolean } }>("/assessments", { schema: { querystring: assessmentsQuery } }, async (request) => {
    const { from, to, classes, exams } = request.query;
    // 0.21.0: the main session names the pieces already read, also when the request runs on the web session.
    const main = String(request.headers["x-pronoteio-session"] ?? "");
    const key = `assessments|${from}|${to}|${classes ?? ""}|${exams === true}`;
    const result = await teacher.assessments(requireSession(request), epochToWall(from), epochToWall(to), classesOf(classes),
      { exams: exams === true, remember: partialReads.of(main, key) });
    partialReads.done(main, key);
    return result;
  });
}
