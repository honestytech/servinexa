import { useLocale } from "../lib/i18n";
import { Button, Dropdown, Label, Option } from "./ui";
import { resourceLabels, type Action } from "../lib/menu";
import { ArrowDown, ArrowUp, X } from "lucide-react";

export default function ActionSelect({
  label,
  value,
  actions,
  onChange,
}: {
  label: string;
  value: string[] | undefined;
  actions: Record<string, Action> | undefined;
  onChange: (ids: string[]) => void;
}) {
  const { t: ui } = useLocale();
  const ids = Array.from(
    new Set([...Object.keys(actions || {}), ...(value || [])]),
  );
  const names = resourceLabels(
    Object.fromEntries(ids.map((id) => [id, actions?.[id] || {}])),
    ui("Unnamed action"),
  );
  return (
    <div className="action-assignment">
      <Label>
        {label}
        <Dropdown
          multiselect
          aria-label={label}
          selectedOptions={value || []}
          value={(value || []).map((id) => names[id]).join(", ")}
          placeholder={ui("Choose actions")}
          onOptionSelect={(_, data) => onChange(data.selectedOptions)}
        >
          {ids.map((id) => (
            <Option key={id} value={id}>
              {names[id] + (!actions?.[id] ? ui(" · missing") : "")}
            </Option>
          ))}
        </Dropdown>
        <span className="muted small">
          {ui("Select one or more actions. Adjust execution order below.")}
        </span>
      </Label>
      <ol className="assigned-actions">
        {(value || []).map((id, index) => (
          <li key={`${id}-${index}`}>
            <span className="assigned-action-name">{names[id]}</span>
            <Button
              type="button"
              className="icon-button"
              aria-label={ui("Move {0} earlier in {1}", {
                0: names[id],
                1: label,
              })}
              disabled={index === 0}
              onClick={() => {
                const next = [...value!];
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
                onChange(next);
              }}
            >
              <ArrowUp size={13} />
            </Button>
            <Button
              type="button"
              className="icon-button"
              aria-label={ui("Move {0} later in {1}", {
                0: names[id],
                1: label,
              })}
              disabled={index === value!.length - 1}
              onClick={() => {
                const next = [...value!];
                [next[index + 1], next[index]] = [next[index], next[index + 1]];
                onChange(next);
              }}
            >
              <ArrowDown size={13} />
            </Button>
            <Button
              type="button"
              className="icon-button"
              aria-label={ui("Remove {0} from {1}", { 0: names[id], 1: label })}
              onClick={() => onChange(value!.filter((_, i) => i !== index))}
            >
              <X size={13} />
            </Button>
          </li>
        ))}
      </ol>
      <Button
        icon={<X />}
        type="button"
        className="text-button"
        onClick={() => onChange([])}
      >
        {ui("Clear assignments")}
      </Button>
    </div>
  );
}
