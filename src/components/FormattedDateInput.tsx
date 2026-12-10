import type { InputHTMLAttributes } from 'react';
import type { GeneralSettings } from '../types/farmConfig';
import { formatDisplayDate } from '../utils/farmCalculations';

type FormattedDateInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  dateFormat?: GeneralSettings['dateFormat'];
};

/** Native date picker with the admin-configured date format shown in the field. */
export function FormattedDateInput({ value, onChange, dateFormat = 'YYYY-MM-DD', className = '', ...inputProps }: FormattedDateInputProps) {
  return (
    <div className="relative min-w-0">
      <input
        {...inputProps}
        type="date"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${className} text-transparent caret-transparent`}
      />
      <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 left-3 right-8 flex items-center truncate text-sm ${value ? 'text-slate-900' : 'text-slate-400'}`}>
        {value ? formatDisplayDate(value, dateFormat) : inputProps.placeholder || 'Select date'}
      </span>
    </div>
  );
}
