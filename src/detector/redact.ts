/**
 * Strips phone numbers, email addresses, and @mentions before sending
 * ambiguous messages to Gemini AI for classification.
 */
export function redactPii(text: string): string {
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL]')
    .replace(/@[\w.-]+/g, '@[USER]')
    .replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4,5}/g, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 7 ? '[PHONE]' : match;
    });
}
