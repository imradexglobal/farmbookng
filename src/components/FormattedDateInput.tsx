import type { InputHTMLAttributes } from 'react';
import type { GeneralSettings } from '../types/farmConfig';
import { formatDisplayDate } from '../utils/farmCalculations';

type FormattedDateInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  dateFormat?: GeneralSettings['dateFormat'];
  tone?: 'default' | 'inverse';
};

const MARGIN_TOKEN_RE = /^(?:m|mt|mb|ml|mr|mx|my|w|min-w|max-w|flex|grow|shrink|sm:w|md:w|lg:w)-/;

/** Native date picker with the admin-configured date format shown in the field. */
export function FormattedDateInput({
  value,
  onChange,
  dateFormat = 'YYYY-MM-DD',
  className = '',
  tone = 'default',
  ...inputProps
}: FormattedDateInputProps) {
  const tokens = className.split(/\s+/).filter(Boolean);
  const outerClasses: string[] = [];
  const inputClasses: string[] = [];

  for (const token of tokens) {
    if (MARGIN_TOKEN_RE.test(token)) {
      outerClasses.push(token);
    } else {
      inputClasses.push(token);
    }
  }

  const textToneClass =
    tone === 'inverse'
      ? value
        ? 'text-white'
        : 'text-emerald-200/80'
      : value
        ? 'text-slate-900 dark:text-slate-100'
        : 'text-slate-400 dark:text-slate-500';

  return (
    <div className={`relative min-w-0 ${outerClasses.join(' ')}`}>
      <input
        {...inputProps}
        type="date"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`w-full ${inputClasses.join(' ')} text-transparent caret-transparent ${
          tone === 'inverse' ? '[color-scheme:dark]' : ''
        }`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 left-3 right-8 flex items-center truncate text-sm tabular-nums ${textToneClass}`}
      >
        {value ? formatDisplayDate(value, dateFormat) : inputProps.placeholder || 'Select date'}
      </span>
    </div>
  );
}
