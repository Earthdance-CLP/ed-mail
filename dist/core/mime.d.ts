export interface MimeAttachment {
    filename: string;
    contentType: string;
    data: Uint8Array;
}
/**
 * A bulk email's unsubscribe links, for the List-Unsubscribe header (RFC 2369) and Gmail's and
 * Yahoo's one-click unsubscribe (RFC 8058): `url` must take a POST of "List-Unsubscribe=One-Click"
 * and unsubscribe the recipient without asking anything more.
 */
export interface ListUnsubscribe {
    /** An https address, unique to the recipient. */
    url: string;
    /** An address that unsubscribes whoever writes to it, as well. */
    mailto?: string;
}
export interface MimeMail {
    from: {
        email: string;
        name?: string;
    };
    to: string[];
    cc?: string[];
    replyTo?: string;
    subject: string;
    html: string;
    text?: string;
    attachments?: MimeAttachment[];
    listUnsubscribe?: ListUnsubscribe;
}
export declare function bytesToBase64(bytes: Uint8Array): string;
/** A header value: as is when plain ASCII, else an RFC 2047 encoded word. */
export declare function headerText(value: string): string;
/** "Name" <email>, or just the email. */
export declare function formatAddress(email: string, name?: string): string;
/**
 * Why these unsubscribe links can't go in a header, or null when they can. Header text is checked
 * here, not cleaned, so a link can't add a header of its own (no line breaks, no angle brackets).
 */
export declare function listUnsubscribeProblem(lu: ListUnsubscribe): string | null;
/** The whole message, with CRLF line ends. `boundary` is fixed only by tests. */
export declare function buildMime(mail: MimeMail, boundary?: string): string;
//# sourceMappingURL=mime.d.ts.map