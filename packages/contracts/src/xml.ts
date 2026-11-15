import { DOMParser, onWarningStopParsing } from "@xmldom/xmldom";

export const xmlName = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(name);

export function parseFlatXml(text: string) {
  if (
    new TextEncoder().encode(text).length > 262144 ||
    /<!|<\?(?!xml(?:\s|\?>))/i.test(text)
  )
    throw new Error(
      "Use flat XML without DTDs, entities, comments or processing instructions.",
    );
  const document = new DOMParser({
    onError: onWarningStopParsing,
  }).parseFromString(text, "application/xml");
  const root = document.documentElement;
  if (!root || !xmlName(root.tagName) || root.attributes.length)
    throw new Error(
      "XML needs one named root without attributes or namespaces.",
    );
  const fields: Record<string, string> = Object.create(null);
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === 3 && !child.textContent?.trim()) continue;
    if (
      child.nodeType !== 1 ||
      !xmlName(child.nodeName) ||
      Object.hasOwn(fields, child.nodeName)
    )
      throw new Error("Use unique flat XML fields without mixed text.");
    const element = child as typeof root;
    if (
      element.attributes.length ||
      Array.from(element.childNodes).some((node) => node.nodeType !== 3)
    )
      throw new Error(
        "Nested XML, attributes and namespaces are not supported.",
      );
    fields[element.tagName] = element.textContent ?? "";
  }
  if (!Object.keys(fields).length || Object.keys(fields).length > 32)
    throw new Error("Use between 1 and 32 flat XML fields.");
  return { root: root.tagName, fields };
}

export function serializeFlatXml(
  root: string,
  fields: Record<string, string>,
  pretty = false,
) {
  if (!xmlName(root) || Object.keys(fields).some((name) => !xmlName(name)))
    throw new Error("Invalid XML element name.");
  const escape = (text: string) => {
    if (
      !text.isWellFormed() ||
      [...text].some((char) => {
        const point = char.codePointAt(0)!;
        return (
          (point < 32 && ![9, 10, 13].includes(point)) ||
          point === 0xfffe ||
          point === 0xffff
        );
      })
    )
      throw new Error("Invalid XML text.");
    return text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\r", "&#13;");
  };
  const newline = pretty ? "\n" : "";
  const body = Object.entries(fields).map(
    ([name, text]) => `${pretty ? "  " : ""}<${name}>${escape(text)}</${name}>`,
  );
  return `<${root}>${newline}${body.join(newline)}${newline}</${root}>`;
}
