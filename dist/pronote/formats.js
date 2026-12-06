import { HttpError } from "../errors.js";
/** Known members of the "data" member of each function's answer (at least one must be present in a non-empty answer). */
export const FORMATS = {
    PageEmploiDuTemps: ["ListeCours"],
    ListeEleves: ["listeEleves"],
    PageNotes: ["listeDevoirs", "listeEleves", "service"],
    PageSaisieCahierDeTextes: ["listeCahiersDeTexte", "listeClassesEleves", "DateCoursDeb"],
    PageSaisieCahierDeTextes_General: ["ListeCategories"],
    PageSaisieAbsences: ["ListeEleves", "ListeColonnes"],
    ListeMessagerie: ["listeMessagerie", "messagerieDesactivee"],
    ListeMessages: ["listeMessages"],
    Casier: ["listeDocumentsMonCasier", "listeDocumentsDepositaire", "categories"],
    listeQCM: ["listeQCM"],
    RessourceEDT: ["listeRessources"],
    ListeDiffusion: ["liste"],
    CentraleNotifications: ["liste"],
    PageActualitesResultats: ["listeQuestions"],
};
export const DEFAULT_VALIDATED = ["2026.2.8"];
export const validatedVersions = (env = process.env) => {
    const list = String(env.PRONOTEIO_VALIDATED_VERSIONS ?? "").split(",").map((item) => item.trim()).filter(Boolean);
    return list.length > 0 ? list : DEFAULT_VALIDATED;
};
/** Version of the Pronote server of a session ("2026.2.8"), "" when unknown. */
export const pronoteVersion = (session) => {
    const version = session?.instance?.version;
    return Array.isArray(version) ? version.join(".") : "";
};
export const isValidated = (version, env = process.env) => version !== "" && validatedVersions(env).includes(version);
/**
 * 0.20.0: versions on which a format drift was seen since the start (a checkFormat that failed). A corrective version
 * accepted for writes (writability below) is refused again as soon as one of its answers did not have the known shape.
 */
const drifted = new Set();
let lastVersion = "";
/** Forgets the drifts seen (tests). */
export const resetDrifts = () => {
    drifted.clear();
    lastVersion = "";
};
/** Records the version of the session whose answers are being checked (request.ts, before checkFormat). */
export const noteVersion = (version) => {
    if (version !== "")
        lastVersion = version;
};
/** Corrective version of a validated one: same year and major ("2026.2"), higher last number ("2026.2.9" > "2026.2.8"). */
export const correctiveOf = (version, env = process.env) => {
    const parts = version.split(".");
    if (parts.length < 3 || parts.some((part) => !/^\d+$/.test(part)))
        return null;
    const prefix = parts.slice(0, -1).join(".");
    const patch = Number(parts[parts.length - 1]);
    const bases = validatedVersions(env).filter((item) => {
        const other = item.split(".");
        return other.length === parts.length && other.slice(0, -1).join(".") === prefix && /^\d+$/.test(other[other.length - 1])
            && Number(other[other.length - 1]) < patch;
    });
    return bases.length > 0 ? bases[bases.length - 1] : null;
};
/**
 * Whether writes are allowed on a Pronote version (0.20.0):
 * - validated (PRONOTEIO_VALIDATED_VERSIONS) or unknown version (no session yet): yes;
 * - corrective version of a validated one (2026.2.9 after 2026.2.8): yes, unless PRONOTEIO_STRICT_VERSIONS=true or a
 *   format drift was seen on it. Every write reads its target page first, with the format check: a changed page stops
 *   it before anything is sent;
 * - otherwise (2026.3.x, a new year) only with PRONOTEIO_ALLOW_UNVALIDATED_WRITES=true.
 */
export const writability = (version, env = process.env) => {
    const validated = validatedVersions(env);
    const base = { pronoteversion: version, validated };
    if (version === "")
        return { ...base, writable: true, reason: "unknown" };
    if (isValidated(version, env))
        return { ...base, writable: true, reason: "validated" };
    if (env.PRONOTEIO_ALLOW_UNVALIDATED_WRITES === "true")
        return { ...base, writable: true, reason: "allowed" };
    const of = correctiveOf(version, env);
    if (of === null)
        return { ...base, writable: false, reason: "unvalidated" };
    if (env.PRONOTEIO_STRICT_VERSIONS === "true")
        return { ...base, writable: false, reason: "strict", base: of };
    if (drifted.has(version))
        return { ...base, writable: false, reason: "drift", base: of };
    return { ...base, writable: true, reason: "corrective", base: of };
};
/**
 * Refuses a write on a Pronote version that is not writable (0.20.0: 409 pronote_version_unvalidated, until 0.19.0
 * pronote_format_changed with reason unvalidated_version, which was read as a change of the answers of Pronote).
 * The refusal is local, before any call to Pronote.
 */
export const assertWritable = (session, env = process.env) => {
    const state = writability(pronoteVersion(session), env);
    if (state.writable)
        return;
    throw new HttpError(409, "pronote_version_unvalidated", { reason: state.reason === "unvalidated" ? "unvalidated_version"
            : state.reason, pronoteversion: state.pronoteversion, validated: state.validated, ...(state.base ? { base: state.base } : {}) });
};
/** Checks the "data" member of an answer; throws 502 pronote_format_changed:<function>:<member> when it changed. */
export const checkFormat = (name, data, env = process.env) => {
    if (env.PRONOTEIO_FORMAT_CHECK === "off")
        return;
    const known = FORMATS[name];
    if (!known || data === null || typeof data !== "object" || Array.isArray(data))
        return;
    const keys = Object.keys(data);
    if (keys.length === 0 || known.some((key) => key in data))
        return;
    if (lastVersion !== "")
        drifted.add(lastVersion);
    throw new HttpError(502, `pronote_format_changed:${name}:${known[0]}`, { function: name, field: known[0],
        ...(lastVersion !== "" ? { pronoteversion: lastVersion } : {}) });
};
//# sourceMappingURL=formats.js.map