export type Translate = (zh: string, en: string) => string;
export type Draft = Record<string, string>;
export type Fields = {
  form: Draft;
  patch: (fields: Draft) => void;
  t: Translate;
};
