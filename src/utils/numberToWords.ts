const UNITS = [
  '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen',
  'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

function threeDigitsToWords(num: number): string {
  const hundreds = Math.floor(num / 100);
  const remainder = num % 100;
  let result = '';
  if (hundreds > 0) {
    result = `${UNITS[hundreds]} hundred`;
    if (remainder > 0) result += ' and ';
  }
  if (remainder > 0) {
    if (remainder < 20) {
      result += UNITS[remainder];
    } else {
      result += TENS[Math.floor(remainder / 10)];
      if (remainder % 10 > 0) {
        result += `-${UNITS[remainder % 10]}`;
      }
    }
  }
  return result;
}

function convertToWords(num: number): string {
  if (num === 0) return 'zero';
  const groups: number[] = [];
  let n = Math.floor(num);
  for (let i = 0; i < 5; i++) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }
  const parts: string[] = [];
  for (let i = 4; i >= 0; i--) {
    if (groups[i] > 0) {
      const seg = threeDigitsToWords(groups[i]);
      parts.push(SCALES[i] ? `${seg} ${SCALES[i]}` : seg);
    }
  }
  return parts.join(', ');
}

function toProperCase(str: string): string {
  return str.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Reproduces VBA currencyTOWord.NumberToWords in Nigerian Naira & Kobo.
 */
export function numberToWordsNaira(amount: number): string {
  const rounded = Math.round(Math.abs(amount) * 100) / 100;
  const naira = Math.floor(rounded);
  const kobo = Math.round((rounded - naira) * 100);
  const parts: string[] = [];
  if (naira > 0) parts.push(`${convertToWords(naira)} naira`);
  if (kobo > 0) parts.push(`${convertToWords(kobo)} kobo`);
  if (parts.length === 0) return 'Zero Naira';
  return toProperCase(parts.join(', '));
}
