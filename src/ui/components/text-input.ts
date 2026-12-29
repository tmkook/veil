// Hono removes boolean false, but spellcheck needs the literal attribute value.
export const textInput: Record<string, string> = {
  autocapitalize: "off",
  autocorrect: "off",
  spellcheck: "false",
  writingsuggestions: "false",
};
