// Link and path checks for the docs shipped in the npm tarball, used by
// check-package.mjs and unit-tested in tests/document-links.test.ts.
// Not modelled (they show up as broken anchors rather than pass): setext,
// blockquoted and HTML headings, and emphasis markers inside heading slugs.

// A closing fence carries no info string; an unclosed fence runs to the end.
const fence =
  /^ {0,3}(([`~])\2{2,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1\2*[ \t]*$|(?![\s\S]))/gmu;
// A code span never crosses a blank line (the end of a paragraph).
const codeSpan = /(`+)(?!`)((?:(?!\n[ \t]*\n)[\s\S])*?[^`])\1(?!`)/gu;

/**
 * Markdown with fenced code blocks and inline code spans blanked out.
 *
 * @param {string} markdown
 * @returns {string}
 */
export function withoutCode(markdown) {
  return markdown.replaceAll(fence, "").replaceAll(codeSpan, "");
}

/**
 * PascalCase names in the code spans of `markdown` that read as type
 * expressions, e.g. `Promise<ToolDef> \| undefined` in a table. Quoted strings
 * and all-caps names (error codes, HTTP methods) are dropped.
 *
 * @param {string} markdown
 * @returns {string[]}
 */
export function codeTypeNames(markdown) {
  const text = markdown.replaceAll(fence, "");
  return [...text.matchAll(codeSpan)].flatMap((match) => {
    const code = (match[2] ?? "")
      .trim()
      .replaceAll("\\|", "|")
      .replaceAll(/"[^"]*"|'[^']*'/gu, "");
    if (!/^[\w<>[\]|&;,.()=>?:{} ]+$/u.test(code)) return [];
    return [...code.matchAll(/\b[A-Z]\w+\b/gu)]
      .map((name) => name[0])
      .filter((name) => !/^[A-Z\d_]+$/u.test(name));
  });
}

const linkForms = [
  // Inline link or image: [text](dest) or [text](dest "title"), dest may be <...>.
  /\]\(\s*(<[^>\n]*>|[^\s()<>]+(?:\([^\s()]*\)[^\s()<>]*)*)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/gu,
  // Reference definition: [label]: dest "title"
  /^ {0,3}\[[^\]\n]+\]:\s*(<[^>\n]*>|\S+)/gmu,
  // HTML attributes: <a href="..."> and <img src="...">
  /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/giu,
];

/**
 * Every link destination in `markdown` (inline, reference and HTML forms), outside code.
 *
 * @param {string} markdown
 * @returns {string[]}
 */
export function linkTargets(markdown) {
  const text = withoutCode(markdown);
  return linkForms.flatMap((form) =>
    [...text.matchAll(form)].map((match) => {
      const target = match[1] ?? match[2] ?? "";
      return target.startsWith("<") ? target.slice(1, -1) : target;
    }),
  );
}

/**
 * Whether a link target is absolute (has a scheme) rather than a path or anchor.
 *
 * @param {string} target
 * @returns {boolean}
 */
export function isAbsolute(target) {
  return /^[a-z][a-z\d+.-]*:/iu.test(target);
}

/**
 * GitHub's heading anchor for the heading text `text`.
 *
 * @param {string} text
 * @returns {string}
 */
export function slug(text) {
  return text
    .replaceAll(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replaceAll(/[\\`*~]/gu, "")
    .trim()
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s_-]/gu, "")
    .replaceAll(/\s/gu, "-");
}

/**
 * The anchors GitHub generates for the headings of `markdown`, duplicates numbered.
 *
 * @param {string} markdown
 * @returns {Set<string>}
 */
export function headingAnchors(markdown) {
  /** @type {Map<string, number>} */
  const seen = new Map();
  return new Set(
    [
      ...markdown
        .replaceAll(fence, "")
        .matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/gmu),
    ].map(([, heading = ""]) => {
      const base = slug(heading);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return count === 0 ? base : `${base}-${String(count)}`;
    }),
  );
}

/**
 * Relative links in the shipped `documents` that do not resolve inside the tarball.
 *
 * @param {ReadonlyMap<string, string>} documents - Map of shipped source path to its markdown
 * @param {ReadonlySet<string>} packed - Set of every path in the tarball
 * @param {{ dirname: (path: string) => string; join: (...paths: string[]) => string }} path - posix
 *   `dirname` and `join`
 * @returns {string[]} One `source -> target` string per broken link
 */
export function brokenLinks(documents, packed, { dirname, join }) {
  /**
   * The tarball path a relative link points at, or undefined when it cannot be decoded.
   *
   * @param {string} source
   * @param {string} path
   */
  const resolveLink = (source, path) => {
    try {
      return path === "" ? source : join(dirname(source), decodeURI(path));
    } catch {
      return;
    }
  };
  /**
   * @param {string} source
   * @param {string} target
   * @returns {string[]}
   */
  const problems = (source, target) => {
    if (isAbsolute(target)) return [];
    const [path = "", anchor] = target.split("#");
    const file = resolveLink(source, path);
    if (file === undefined || !packed.has(file))
      return [`${source} -> ${target}`];
    if (anchor === undefined || anchor === "") return [];
    const targetDocument = documents.get(file);
    return targetDocument === undefined ||
      !headingAnchors(targetDocument).has(anchor)
      ? [`${source} -> ${target} (no such heading)`]
      : [];
  };
  return [...documents].flatMap(([document, markdown]) =>
    linkTargets(markdown).flatMap((target) => problems(document, target)),
  );
}

/** @param {string} text */
const escape = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * Repository files named in `text` that the tarball does not contain. A name is
 * allowed only as the text of a link to an absolute URL, or inside that URL.
 *
 * @param {string} text - A shipped file's contents
 * @param {readonly string[]} repoOnly - Paths tracked in git but not packed
 * @returns {string[]} The repo-only paths `text` names
 */
export function repoOnlyMentions(text, repoOnly) {
  const plain = text
    .replaceAll(
      /\[[^\]\n]*\]\(\s*<?[a-z][a-z\d+.-]*:[^)\s]*>?(?:\s+"[^"]*")?\s*\)/giu,
      "",
    )
    .replaceAll(/[a-z][a-z\d+.-]*:\/\/[^\s)>\]]+/giu, "");
  // A leading `./` still names the same file.
  return repoOnly.filter((path) =>
    new RegExp(`(?<![\\w./-])(?:\\./)?${escape(path)}(?![\\w/-])`, "u").test(
      plain,
    ),
  );
}
