import { useRef, useState } from 'react';
import { Icon } from './Icon';

export interface ComboOption {
  id: string;
  label: string;
  sub?: string;
  disabled?: boolean;
  group?: string;
}

/**
 * A type-to-search single picker. Filters options by label AND sub text, so an item can be
 * found by its name, its ID, or its description. Keyboard: ↑/↓ to move, Enter to pick, Esc to close.
 */
export function Combobox({
  value,
  onChange,
  options,
  placeholder = 'Search…',
  required,
  autoFocus,
  emptyText = 'No matches',
  inputId,
}: {
  value: string;
  onChange: (id: string) => void;
  options: ComboOption[];
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
  emptyText?: string;
  inputId?: string;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = options.find((o) => o.id === value) || null;

  const q = query.trim().toLowerCase();
  const filtered = q ? options.filter((o) => `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(q)) : options;
  const shown = filtered.slice(0, 200);
  const display = open ? query : selected?.label ?? '';

  const pick = (o: ComboOption) => {
    if (o.disabled) return;
    onChange(o.id);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, shown.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      const o = shown[active];
      if (o) pick(o);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className="combo">
      <span className="combo-icon" aria-hidden="true">
        <Icon name="search" size={15} />
      </span>
      <input
        ref={inputRef}
        id={inputId}
        type="text"
        className="combo-input"
        role="combobox"
        aria-expanded={open}
        autoComplete="off"
        value={display}
        placeholder={placeholder}
        required={required && !value}
        autoFocus={autoFocus}
        onFocus={() => {
          setOpen(true);
          setQuery('');
          setActive(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
          if (value) onChange('');
        }}
        onKeyDown={onKey}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
      />
      {value && !open && (
        <button type="button" className="combo-clear" aria-label="Clear"
          onMouseDown={(e) => {
            e.preventDefault();
            onChange('');
            setQuery('');
          }}>
          ×
        </button>
      )}
      {open && (
        <ul className="combo-list" role="listbox">
          {shown.length === 0 && <li className="combo-empty">{emptyText}</li>}
          {shown.map((o, i) => (
            <div key={o.id}>
              {o.group && o.group !== shown[i - 1]?.group && <div className="combo-group">{o.group}</div>}
              <li
                role="option"
                aria-selected={o.id === value}
                className={`combo-opt${o.disabled ? ' disabled' : ''}${i === active ? ' active' : ''}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(o);
                }}
              >
                <span className="combo-opt-label">{o.label}</span>
                {o.sub && <span className="combo-opt-sub">{o.sub}</span>}
              </li>
            </div>
          ))}
        </ul>
      )}
    </div>
  );
}
