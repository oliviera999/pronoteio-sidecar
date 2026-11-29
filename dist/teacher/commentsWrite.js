import { HttpError } from "../errors.js";
import { listOf } from "../pronote/encoding.js";
import { normalise } from "../normalise.js";
import { isAccessDenied, } from "./competencies.js";
import { commentResource, findCommentService, maxLengthOf, readKinds } from "./comments.js";
import { call, pickPeriod, ref } from "./grades.js";
import { reportMessages, sendWrite } from "./write.js";
import { currentContext } from "../context.js";
import { matchStudent } from "./ids.js";
import { findGridService } from "./reportGrid.js";
/**
 * 0.16.5: shape of a SaisieAppreciation request for the access log: for each member, its sub-members, the genre (G)
 * and whether N and L are present. No identifier, name or text: e.g. "classe{N,G=1,L}|periode{N,G=2,L}|...".
 */
export const requestShape = (request) => Object.keys(request).sort().map((key) => {
    const value = request[key];
    if (value === null || typeof value !== "object")
        return `${key}=${typeof value === "number" ? value : typeof value}`;
    const element = value;
    // 0.17.1 (lot N9s): the genre of "positionnement" is the value entered (the level), so only its name is kept.
    const valueGenre = VALUE_GENRE_MEMBERS.has(key);
    const parts = Object.keys(element).sort().map((member) => (member === "G" && !valueGenre) || member === "E" ? `${member}=${String(element[member])}` : member);
    return `${key}{${parts.join(",")}}`;
}).join("|");
/** Members whose genre (G) is the value entered, not a kind: SaisiePositionnement.positionnement (genre of the level). */
const VALUE_GENRE_MEMBERS = new Set(["positionnement"]);
/** Member names of an object (never its values), for the access log of a write Pronote did not keep. */
const memberNames = (value) => value && typeof value === "object" ? Object.keys(value).filter((key) => /^[\w$]{1,40}$/.test(key)).sort().slice(0, 20).join(",") : "-";
const GENRE_CLASS = 1;
const GENRE_PERIOD = 2;
const GENRE_STUDENT = 4;
const STATE_CREATED = 1;
const STATE_MODIFIED = 2;
/**
 * TypeGenreAppreciation: 0 teacher's bulletin comment (GA_Bulletin_Professeur), 1 general bulletin comment
 * (GA_Bulletin_Generale). 0.16.1: the class comment of a service is a teacher's comment too: the client sends 0
 * (interfacesaisieapprbulletin.js, _saisirAppreciationClasse), where 1 was sent until 0.16.0.
 */
const KIND_SUBJECT = 0;
const KIND_GENERAL = 1;
const editableOf = (app) => app.editable !== false && app.estEditable !== false;
/**
 * Identifier of an appreciation as the client sends it back (0.16.1, real grid of 23/11/2026). The client reads "N"
 * with ObjetElement.fromJSON ("0" becomes the number 0) and writes it with toJSON (an absent N is left out): an empty
 * cell of PageApprBulletin carries no N at all ({ G, estEditable }), an empty general comment carries "0". Until 0.16.0
 * the sidecar sent the string "0" in both cases and Pronote ignored the write silently (HTTP 200, nothing saved).
 */
export const numberOf = (value) => {
    if (value === undefined || value === null || value === "")
        return null;
    if (value === "0" || value === 0)
        return 0;
    return String(value);
};
/** Text of an appreciation element: "L", else "appreciation" (class comment and general comments carry it there). */
const textOf = (app) => typeof app.L === "string" ? app.L : typeof app.appreciation === "string" ? app.appreciation : "";
/** 0.16.5: { L } when the element carries a libellé, else nothing. */
const labelOf = (element) => typeof element?.L === "string" && element.L !== "" ? { L: element.L } : {};
const elementOf = (value) => {
    const raw = value !== null && typeof value === "object" && "V" in value ? value.V : value;
    return raw !== null && typeof raw === "object" ? raw : null;
};
/**
 * Comment of the teacher in a line: the first of appA, appB, appC that is not marked editable=false (0.16.1; appA only
 * until 0.16.0). The rank ("G", 1 to 3) is kept: Pronote stores the text in the column of that rank.
 */
const ownComment = (line) => {
    const candidates = [line?.appA, line?.appB, line?.appC].map(elementOf).filter((item) => item !== null);
    return candidates.find((item) => item.editable !== false && item.estEditable !== false) ?? candidates[0] ?? null;
};
const text = (value) => {
    const raw = value !== null && typeof value === "object" && "V" in value ? value.V : value;
    if (raw !== null && typeof raw === "object")
        return text(raw.L);
    return typeof raw === "string" ? raw : null;
};
/** Cells of a PageApprBulletin answer with their identifiers (subject comments, then the class comment). */
export const subjectCells = (page) => {
    const cells = [];
    for (const line of listOf(page?.listeLignes)) {
        const student = line?.eleve?.V ?? line?.eleve;
        const app = ownComment(line);
        if (!student || !app)
            continue;
        const classe = elementOf(line?.classe);
        const service = elementOf(line?.service);
        cells.push({
            // 0.16.5: the libellés are kept, as the client sends them back (ObjetElement.toJSON: N, G, L).
            student: { N: String(student.N), L: String(student.L ?? "").trim(), ...(student.G !== undefined ? { G: Number(student.G) } : {}) },
            appreciation: { N: numberOf(app.N), G: Number(app.G ?? 1), L: textOf(app) },
            ...(editableOf(app) ? {} : { editable: false }),
            ...(classe?.N !== undefined && classe.N !== "" ? { classe: { N: String(classe.N), G: Number(classe.G ?? GENRE_CLASS), ...labelOf(classe) } } : {}),
            ...(service?.N !== undefined && service.N !== "" ? { service: { N: String(service.N), ...labelOf(service) } } : {}),
        });
    }
    const classApp = page?.appreciationClasse?.V ?? page?.appreciationClasse;
    const classCell = classApp && typeof classApp === "object"
        ? { student: null, appreciation: { N: numberOf(classApp.N), G: Number(classApp.G ?? 1), L: textOf(classApp) },
            ...(editableOf(classApp) ? {} : { editable: false }) }
        : null;
    const closed = String(page?.strInfoCloture ?? "").trim() !== ""
        || listOf(page?.listeLignes).some((line) => line?.appA?.cloture === true || line?.appA?.V?.cloture === true);
    return { cells, classCell, closed };
};
/** Cells of a PageAppreciationsGenerales answer (general comment of each student). */
export const generalCells = (page) => {
    const cells = [];
    let closed = false;
    for (const line of listOf(page?.listeLignes)) {
        if (line?.estPere === true)
            continue;
        const student = line?.eleve?.V ?? line?.eleve;
        const app = line?.appreciationGle?.V ?? line?.appreciationGle;
        if (!student || !app)
            continue;
        if (app.cloture === true)
            closed = true;
        cells.push({
            student: { N: String(student.N), L: String(student.L ?? "").trim(), ...(student.G !== undefined ? { G: Number(student.G) } : {}) },
            // 0.14.1: the real element has no "L" while nothing is entered (its text is then in "appreciation", empty).
            appreciation: { N: numberOf(app.N), G: Number(app.G ?? 0), L: textOf(app) },
            ...(editableOf(app) ? {} : { editable: false }),
        });
    }
    return { cells, closed };
};
/**
 * Kind of general comment to write (0.14.0): the same kinds as the read (comments.ts readKinds, every request variant,
 * member "liste"), rubrics left out. Until 0.13.0 the kind was looked for by the label "globale" or the genre 0, and
 * failed on a school that names it otherwise. With "wanted": the kind of that name (accents and case ignored). Without:
 * the only kind, else the only one named global or general, else (0.18.0) the only one named after the council, else 409
 * general_kind_ambiguous with the candidates.
 * No kind: 404 no_kind.
 */
export const generalKindFor = (kinds, wanted = "") => {
    const usable = kinds.filter((item) => !item.rubric && item.name !== "");
    if (usable.length === 0)
        throw new HttpError(404, "no_kind");
    const candidates = usable.map((item) => item.name);
    if (wanted !== "") {
        const found = usable.filter((item) => normalise(item.name) === normalise(wanted));
        if (found.length !== 1)
            throw new HttpError(404, "general_kind_not_found", { candidates });
        return found[0].element;
    }
    if (usable.length === 1)
        return usable[0].element;
    const main = usable.filter((item) => /global|general/.test(normalise(item.name)));
    if (main.length === 1)
        return main[0].element;
    // 0.18.0: a school names it after the council ("APPRECIATION DU CONSEIL DE CLASSE" in T06).
    const council = usable.filter((item) => /conseil/.test(normalise(item.name)));
    if (main.length === 0 && council.length === 1)
        return council[0].element;
    throw new HttpError(409, "general_kind_ambiguous", { candidates });
};
/** SaisieAppreciation JSON for one cell. */
export const commentRequest = (classe, period, service, cell, textValue, kind) => ({
    // 0.16.5: every element is sent with its libellé, as the web client serialises it (ObjetElement.toJSON: N, G, L,
    // _interfacesaisieapprrelevebulletin.js _saisirAppreciation). Until 0.16.4 only N and G were sent, and Pronote
    // answered "erreur modification libellé appréciation" on every class tried (24/11/2026).
    classe: kind === "subject" && cell.classe
        ? { N: cell.classe.N, G: cell.classe.G, ...(cell.classe.L ? { L: cell.classe.L } : {}) }
        : { N: classe.N, G: classe.G, ...(classe.L ? { L: classe.L } : {}) },
    // 0.16.1: the period element as Pronote gave it (genre included), as the client and the skills writes send it.
    periode: { N: period.N, G: period.G ?? GENRE_PERIOD, ...labelOf(period) },
    ...(cell.student ? { eleve: { N: cell.student.N, G: cell.student.G ?? GENRE_STUDENT, ...(cell.student.L ? { L: cell.student.L } : {}) } } : {}),
    ...(kind === "subject" && (cell.service || service)
        ? { service: cell.service ? { N: cell.service.N, ...(cell.service.L ? { L: cell.service.L } : {}) } : { N: service.N, ...labelOf(service) } }
        : {}),
    // 0.16.6: the class comment sends "eleve": null, as the client does (capture of 24/11/2026, scenario D).
    ...(!cell.student && kind === "subject" ? { eleve: null } : {}),
    appreciation: appreciationMember(cell.appreciation.N, cell.appreciation.G, textValue),
    typeGenreAppreciation: kind === "general" ? KIND_GENERAL : KIND_SUBJECT,
});
/**
 * 0.16.6: the appreciation element as the web client sends it, from a capture on the real server (24/11/2026,
 * docs/pronoteio/prompt_capture_navigateur.md in mood_prod):
 * - an empty subject or class comment (no N in the grid) is CREATED: a negative provisional N (the client's
 *   ObjetElement.getNumeroCreation, -1001, -1002…) and E 1. Until 0.16.5 the sidecar sent a modification (E 2)
 *   without N, and Pronote answered "erreur modification libellé appréciation" on every class;
 * - an empty general comment (N "0" in the grid) is created with the number 0 and E 1;
 * - an existing comment (N "10#…") is modified with E 2; to clear it, L is left out (not sent empty).
 * The server answers the real N in RapportSaisie.appreciation.
 */
export const appreciationMember = (N, G, textValue) => {
    const creating = N === null || N === 0;
    if (creating)
        return { N: N === 0 ? 0 : creationNumber(), G, L: textValue, E: STATE_CREATED };
    return { N, G, ...(textValue !== "" ? { L: textValue } : {}), E: STATE_MODIFIED };
};
let lastCreationNumber = -1000;
/** Provisional N of an element being created, as the client numbers them (-1001, -1002…). */
export const creationNumber = () => {
    lastCreationNumber -= 1;
    if (lastCreationNumber < -1_000_000)
        lastCreationNumber = -1001;
    return lastCreationNumber;
};
/** Cell of a student named by its name or its stable id (matchStudent); the class comment is not among them. */
const findCell = (cells, student) => matchStudent(cells.filter((cell) => cell.student !== null), student, (cell) => cell.student.L);
/* non validé sur la démo : onglets 25 et 27 fermés au profil de démonstration */
export const writeComments = async (session, write) => {
    const { resource, genre } = commentResource(session, write.class);
    const picked = await pickPeriod(session, write.period);
    const maxLength = maxLengthOf(session);
    for (const item of write.items) {
        if (maxLength !== null && item.text.length > maxLength)
            throw new HttpError(409, `comment_too_long:${maxLength}`);
    }
    const needsSubject = write.items.some((item) => item.kind === "subject");
    const needsGeneral = write.items.some((item) => item.kind === "general");
    // 0.17.1: a service named by its stable id is looked for like the grid's (findGridService), and must exist.
    const chosen = write.service ? (await findGridService(session, picked.period, resource, write.service)).service : null;
    const service = chosen ?? (needsSubject ? (await findCommentService(session, picked.period, resource))?.service ?? null : null);
    if (needsSubject && !service)
        throw new HttpError(404, "service_not_found");
    if (needsGeneral && !resource.principal)
        throw new HttpError(403, "not_main_teacher");
    // 0.18.0 (lot A1, D51): a general comment without a student is the main teacher's general comment of the CLASS, whose
    // Pronote request was never captured (the "class comment" written since 0.16.6 is the class comment of the teacher's
    // service: subject without a student, tab 25). Refused clearly until the capture (prompt_capture_generale_classe.md);
    // until 0.17.1 it was a misleading 400 general_comment_without_student.
    if (write.items.some((item) => item.kind === "general" && !item.student)) {
        throw new HttpError(409, "general_class_comment_unsupported");
    }
    const classe = { N: resource.id, G: genre };
    // 0.16.5: the class sent in the write carries its libellé (the reads keep { N, G }).
    const writeClasse = { ...classe, L: resource.label };
    let subject = null;
    let general = null;
    let rubric = null;
    try {
        if (needsSubject) {
            subject = subjectCells(await call(session, "commentsPage", { ressource: classe, periode: { N: picked.period.N, G: GENRE_PERIOD }, service: { N: service.N } }));
        }
        if (needsGeneral) {
            const found = await readKinds(session, resource, picked.period);
            if (found.kinds.length === 0 && found.reason === "access_denied")
                throw new HttpError(403, "access_denied");
            rubric = generalKindFor(found.kinds, write.generalKind ?? "");
            general = generalCells(await call(session, "generalCommentsPage", {
                classe: { N: resource.id, G: GENRE_CLASS },
                periode: { N: picked.period.N, G: GENRE_PERIOD },
                appreciation: ref(rubric),
                estUneRubrique: false,
            }));
        }
    }
    catch (error) {
        if (isAccessDenied(error))
            throw new HttpError(403, "access_denied");
        throw error;
    }
    if (subject?.closed || general?.closed)
        throw new HttpError(409, "comments_closed");
    const before = [];
    const after = [];
    const requests = [];
    const targets = [];
    for (const item of write.items) {
        const source = item.kind === "general" ? general : subject;
        // 0.17.1: the student is named by its name or by its stable id "e:NOM Prénom" ("~2" for a homonym).
        const cell = item.student
            ? findCell(source.cells, item.student)
            : source.classCell ?? undefined;
        if (!cell)
            throw new HttpError(404, item.student ? `student_not_found:${item.student}` : "class_comment_not_found");
        // 0.16.2: a cell Pronote marks read-only (entry not open to this account for this period, column of another
        // teacher) is refused here, at the plan, rather than sent and cancelled by Pronote without a trace.
        if (cell.editable === false)
            throw new HttpError(409, `comment_not_editable:${cell.student?.L ?? "classe"}`);
        // 0.16.6: nothing to send when the text does not change (an empty cell left empty would be a creation of nothing).
        if (cell.appreciation.L === item.text)
            continue;
        before.push({ student: cell.student?.L ?? null, kind: item.kind, text: cell.appreciation.L });
        after.push({ student: cell.student?.L ?? null, kind: item.kind, text: item.text });
        requests.push(commentRequest(writeClasse, picked.period, service, cell, item.text, item.kind));
        targets.push({ cell, item, key: item.kind === "general" ? "generalCommentSave" : "commentSave" });
    }
    const base = { class: { id: write.class, name: resource.label }, period: { id: picked.periodId, name: String(picked.period.L ?? "") }, maxLength, before, after, requests, validated: false,
        generalKind: rubric ? String(rubric.L ?? "") : "" };
    if (write.dryRun)
        return { ...base, written: false, dryRun: true };
    const answers = [];
    for (const [index, target] of targets.entries()) {
        let sent;
        try {
            sent = await sendWrite(session, target.key, requests[index]);
        }
        catch (error) {
            // 0.16.5: on a refusal, the shape of the request (member names, genres, whether a libellé was sent; never a
            // value) goes to the access log, to compare with what the web client sends.
            const context = currentContext();
            if (context)
                context.shape = requestShape(requests[index]).slice(0, 400);
            throw error;
        }
        // 0.16.2: the messages of the report (Pronote's own text, e.g. a closed entry), or how many there are when empty.
        const messages = sent.report ? reportMessages(sent.report) : "";
        const count = sent.report ? listOf(sent.report._messagesErreur_).length : 0;
        answers.push(`${target.item.kind}:data=${memberNames(sent.data)};report=${memberNames(sent.report)}`
            + (sent.report && "_messagesErreur_" in sent.report ? `;messages(${count})=${messages || "-"}` : ""));
    }
    // 0.16.1: a write Pronote ignores answers HTTP 200 without refusal; the shape of its answers (member names only) goes
    // to the access log and to the error, the only trace to diagnose it.
    const notSaved = (who) => {
        const shape = answers.join("|").slice(0, 400);
        const context = currentContext();
        if (context)
            context.shape = shape;
        return new HttpError(502, `comment_not_saved:${who}`, { detail: shape });
    };
    // Read again: every cell must now carry the requested text.
    const checked = [];
    if (needsSubject) {
        const reread = subjectCells(await call(session, "commentsPage", { ressource: classe, periode: { N: picked.period.N, G: GENRE_PERIOD }, service: { N: service.N } }));
        for (const [index, target] of targets.entries()) {
            if (target.item.kind !== "subject")
                continue;
            const cell = target.item.student ? findCell(reread.cells, target.item.student) : reread.classCell;
            if (!cell || cell.appreciation.L.trim() !== target.item.text.trim())
                throw notSaved(target.cell.student?.L ?? "classe");
            checked[index] = { student: cell.student?.L ?? null, kind: "subject", text: cell.appreciation.L };
        }
    }
    if (needsGeneral && rubric) {
        const reread = generalCells(await call(session, "generalCommentsPage", {
            classe: { N: resource.id, G: GENRE_CLASS },
            periode: { N: picked.period.N, G: GENRE_PERIOD },
            appreciation: ref(rubric),
            estUneRubrique: false,
        }));
        for (const [index, target] of targets.entries()) {
            if (target.item.kind !== "general")
                continue;
            const cell = findCell(reread.cells, target.item.student);
            if (!cell || cell.appreciation.L.trim() !== target.item.text.trim())
                throw notSaved(target.cell.student?.L ?? "");
            checked[index] = { student: cell.student?.L ?? null, kind: "general", text: cell.appreciation.L };
        }
    }
    return { ...base, after: checked.map((cell, index) => cell ?? after[index]), written: true, dryRun: false };
};
//# sourceMappingURL=commentsWrite.js.map