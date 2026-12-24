import { decodeEntities, htmlToText } from './emailHtml.js';
import { PLACEHOLDER } from './template.js';
/** Tags that end a line of text; text on both sides of any other tag reads as one word. */
const BREAK = /^<\/?(p|div|br|hr|h[1-6]|ul|ol|li|blockquote|table|tr|td)\b/i;
const WHOLE_HREF = /\shref\s*=\s*(["'])\{(\w+)\}\1/i;
/** What an address has: a slash, an @, a dot between letters or digits, or an entity that could stand for one. */
const ADDRESS = /[/\\@]|[\p{L}\p{N}][.\u{3002}\u{ff0e}\u{ff61}][\p{L}\p{N}]|&#?\w+;/u;
/** A dot right against a secret, unless it ends the sentence: a host name could go on from it. */
const DOT_TOUCHING = /[.\u{3002}\u{ff0e}\u{ff61}]\{\w+\}|\{\w+\}[.\u{3002}\u{ff0e}\u{ff61}]\S/u;
/** Characters nobody sees. Some count as a space here (U+FEFF) while a mail app reads on through them. */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
/** Why this wording could send a secret placeholder to another address, or null when it can't. */
export function secretProblem(spec, t) {
    const secrets = new Map(spec.placeholders.flatMap((p) => (p.secret ? [[p.key, p.secret]] : [])));
    if (!secrets.size)
        return null;
    const secretIn = (s) => [...s.matchAll(PLACEHOLDER)].map(([, key]) => key).find((key) => secrets.has(key));
    const refused = (key) => `{${key}} may only stand on its own in the text${secrets.get(key) === 'link' ? ' or be a link’s whole address' : ''}: inside another address, an image or a style it would be sent to someone else.`;
    let text = '';
    for (const [part] of t.body.matchAll(/<[^>]*(?:>|$)|[^<]+/g)) {
        if (!part.startsWith('<')) {
            text += part;
            continue;
        }
        const rest = /^<a\s/i.test(part) ? part.replace(WHOLE_HREF, (whole, _quote, key) => (secrets.get(key) === 'link' ? '' : whole)) : part;
        const key = secretIn(rest);
        if (key)
            return refused(key);
        if (BREAK.test(part))
            text += '\n';
    }
    // The plain-text part is checked as well: it writes a link's address and an image's alt text beside the words around them.
    const read = `${t.subject}\n${decodeEntities(text)}\n${htmlToText(t.body)}`.replace(INVISIBLE, '');
    for (const word of read.split(/\s+/)) {
        const key = secretIn(word);
        // Another placeholder's value could be the address.
        if (key && ((word.match(PLACEHOLDER)?.length ?? 0) > 1 || DOT_TOUCHING.test(word) || ADDRESS.test(word.replace(PLACEHOLDER, '0'))))
            return refused(key);
    }
    return null;
}
//# sourceMappingURL=secrets.js.map