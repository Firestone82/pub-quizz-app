// Texts of the whole app. To add a language, copy en.ts, translate it and list it in LANGUAGES.
import { cs } from './cs';
import { en, type Messages } from './en';

export type { Messages };

/** The first one is the default. */
export const LANGUAGES: Record<string, Messages> = { en, cs };
export const DEFAULT_LANG = 'en';

/** Texts in the language of the app, or on the presentation and the phones in that of the quiz. Read them when drawing, not when a module loads. */
export let t: Messages = en;
export let lang = DEFAULT_LANG;

export const isLang = (code: unknown): code is string => typeof code === 'string' && Object.hasOwn(LANGUAGES, code);

export function setLang(code: string): void {
  lang = isLang(code) ? code : DEFAULT_LANG;
  t = LANGUAGES[lang] ?? en;
}

/** Finds a text by its path, such as `admin.back`. Used by the `data-t` attributes in the pages. */
export function textAt(path: string, messages: Messages = t): string | undefined {
  const found = path.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], messages);
  return typeof found === 'string' ? found : undefined;
}
