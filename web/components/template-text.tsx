import { useLocale } from "../lib/i18n";
export function TemplateText({
  text,
  variables,
}: {
  text: string;
  variables: Record<string, string>;
}) {
  const { t: ui } = useLocale();
  return (
    <span className="exact-text">
      {text.split(/(\{[^{}]+\})/g).map((part, index) => {
        if (!part.startsWith("{") || !part.endsWith("}"))
          return <span key={index}>{part}</span>;
        const key = part.slice(1, -1);
        return Object.hasOwn(variables, key) ? (
          <span key={index} className="resolved-variable" title={part}>
            {variables[key]}
          </span>
        ) : (
          <mark
            key={index}
            className="unknown-variable"
            title={ui("Unknown variable: {0}", { 0: key })}
          >
            {part}
          </mark>
        );
      })}
    </span>
  );
}
