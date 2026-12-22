import { requireSession } from "../session.js";
import * as teacher from "../teacher/index.js";
import { classesOf } from "./notebook.js";
import { intervalQuery } from "./schemas.js";
import { epochToWall } from "../time.js";
import { partialReads } from "../partial.js";
const assessmentsQuery = {
    type: "object",
    required: ["from", "to"],
    properties: { ...intervalQuery.properties, classes: { type: "string", maxLength: 2000 }, exams: { type: "boolean" } },
};
export default async function assessmentsRoutes(app) {
    app.get("/assessments", { schema: { querystring: assessmentsQuery } }, async (request) => {
        const { from, to, classes, exams } = request.query;
        // 0.21.0: the main session names the pieces already read, also when the request runs on the web session.
        const main = String(request.headers["x-pronoteio-session"] ?? "");
        const key = `assessments|${from}|${to}|${classes ?? ""}|${exams === true}`;
        const result = await teacher.assessments(requireSession(request), epochToWall(from), epochToWall(to), classesOf(classes), { exams: exams === true, remember: partialReads.of(main, key) });
        partialReads.done(main, key);
        return result;
    });
}
//# sourceMappingURL=assessments.js.map