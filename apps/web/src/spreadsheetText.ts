// Markdown uses $ for math and * for emphasis. A spreadsheet formula uses
// the same characters for absolute references and multiplication.
const anchor = /\$[A-Z]{1,3}\$?\d+|[A-Z]{1,3}\$\d+/;
export function spreadsheetText(text: string) {
  if (!anchor.test(text)) return text;
  return text.replace(
    /^(?:```|~~~)[\s\S]*?^(?:```|~~~)[ \t]*$|`+[^`\n]*`+|\$[A-Z]{1,3}\d+\$|[=\wА-Яа-я$][=+*:/()$\wА-Яа-я-]*[\d)]/gm,
    (token) => {
      if (/^[`~]/.test(token) || token.endsWith("$") || !anchor.test(token))
        return token;
      const trailing = token.endsWith(")") && !token.includes("(");
      return (
        "`" +
        (trailing ? token.slice(0, -1) : token) +
        "`" +
        (trailing ? ")" : "")
      );
    },
  );
}

// In a mixed-reference exercise a standalone $ is itself part of the
// explanation. It must not start math across adjacent prose and code.
export function describesCellAnchors(text: string) {
  return (
    anchor.test(text) || /(?:знак[аи]?|символ|столбец|строку)\s*\$/i.test(text)
  );
}
