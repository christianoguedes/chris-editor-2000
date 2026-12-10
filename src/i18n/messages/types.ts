/** One message in the four languages. */
export interface Tr {
  en: string;
  pt: string;
  es: string;
  zh: string;
}
export type Msgs = Record<string, Tr>;
