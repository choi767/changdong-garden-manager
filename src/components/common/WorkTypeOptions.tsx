import { WORK_TYPE_OPTIONS } from "../../domain/services/workTypes";

export default function WorkTypeOptions({ selected, onChange, disabled, options = WORK_TYPE_OPTIONS }: {
  selected: string[];
  onChange: (values: string[]) => void;
  disabled?: boolean;
  options?: string[];
}) {
  return <div className="work-type-options">
    {options.map((option) => {
      const checked = selected.includes(option);
      return <label className={`work-type-option ${checked ? "checked" : ""}`} key={option}>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => {
          onChange(event.target.checked ? [...selected, option] : selected.filter((value) => value !== option));
        }} />
        <span>{option}</span>
      </label>;
    })}
  </div>;
}
