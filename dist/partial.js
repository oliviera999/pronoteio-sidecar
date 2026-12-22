/**
 * Pieces already read of a long read (0.21.0), kept a short time in memory so that the same request, sent again after a
 * 429 rate_limited, goes on where it stopped.
 *
 * Case of 22/12/2026: GET /assessments (one Pronote call per lesson and per service) could not end before the deadline
 * of the queue (20 s); each new try started again from the first call and was refused in turn ("retry in 1 s").
 * - key: main session, request (sorted query), then the name of the piece. The pieces read on the mobile session serve
 *   the replay of the request on the web session (space.ts): they hold stable ids only, never an id of Pronote;
 * - a piece lives PARTIAL_TTL_MS; the pieces of a request are dropped once it has answered (cache.ts then keeps the
 *   answer), those of a session after a write or a logout;
 * - RGPD: only the assessments and the notebook of the teacher are kept, no student, no grade.
 */
export const PARTIAL_TTL_MS = 120_000;
/** No memory: every piece is read. */
export const forget = (_piece, read) => read();
export class PartialReads {
    now;
    requests = new Map();
    constructor(now = Date.now) {
        this.now = now;
    }
    static key(session, request) {
        return `${session}\n${request}`;
    }
    of(session, request) {
        const key = PartialReads.key(session, request);
        return async (piece, read) => {
            for (const [other, entry] of this.requests)
                if (entry.expires <= this.now())
                    this.requests.delete(other);
            const known = this.requests.get(key)?.pieces;
            if (known?.has(piece))
                return structuredClone(known.get(piece));
            const value = await read();
            const entry = this.requests.get(key) ?? { session, expires: 0, pieces: new Map() };
            entry.expires = this.now() + PARTIAL_TTL_MS;
            entry.pieces.set(piece, structuredClone(value));
            this.requests.set(key, entry);
            return value;
        };
    }
    /** The request has answered: its pieces are not needed any more. */
    done(session, request) {
        this.requests.delete(PartialReads.key(session, request));
    }
    dropSession(session) {
        for (const [key, entry] of this.requests)
            if (entry.session === session)
                this.requests.delete(key);
    }
}
export const partialReads = new PartialReads();
//# sourceMappingURL=partial.js.map