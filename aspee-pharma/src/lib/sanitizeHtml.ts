import { escapeHtml } from '@/lib/escapeHtml';

const BLOCKED_TAGS = ['script', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'style'];
const URL_ATTRS = ['href', 'src', 'xlink:href', 'action', 'formaction'];

// Strips active content from untrusted HTML before it is rendered into the
// app's own DOM. Browser-only (DOMParser); on the server it falls back to
// fully escaping the input.
export const sanitizeHtml = (html: string): string => {
    if (typeof DOMParser === 'undefined') return escapeHtml(html);

    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll(BLOCKED_TAGS.join(',')).forEach((el) => el.remove());

    doc.body.querySelectorAll('*').forEach((el) => {
        Array.from(el.attributes).forEach((attr) => {
            const name = attr.name.toLowerCase();
            const value = attr.value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase();
            const isScriptUrl = URL_ATTRS.includes(name) && /^(javascript|vbscript|data):/.test(value);
            if (name.startsWith('on') || name === 'srcdoc' || isScriptUrl) {
                el.removeAttribute(attr.name);
            }
        });
    });

    return doc.body.innerHTML;
};
