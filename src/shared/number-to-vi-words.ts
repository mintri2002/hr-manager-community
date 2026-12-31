const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const GROUP_UNITS = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ', 'tỷ tỷ'];

function readThreeDigits(value: number, showZeroHundred: boolean): string {
  const hundreds = Math.floor(value / 100);
  const tens = Math.floor((value % 100) / 10);
  const ones = value % 10;

  const parts: string[] = [];

  if (hundreds > 0 || showZeroHundred) {
    parts.push(`${DIGITS[hundreds]} trăm`);
  }

  if (tens === 0) {
    if (ones > 0) {
      if (hundreds > 0 || showZeroHundred) {
        parts.push('linh');
      }
      parts.push(DIGITS[ones]);
    }
  } else if (tens === 1) {
    parts.push('mười');
    if (ones === 5) {
      parts.push('lăm');
    } else if (ones > 0) {
      parts.push(DIGITS[ones]);
    }
  } else {
    parts.push(`${DIGITS[tens]} mươi`);
    if (ones === 1) {
      parts.push('mốt');
    } else if (ones === 4) {
      parts.push('tư');
    } else if (ones === 5) {
      parts.push('lăm');
    } else if (ones > 0) {
      parts.push(DIGITS[ones]);
    }
  }

  return parts.join(' ');
}

function capitalizeFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Convert an integer VND amount into Vietnamese words.
 * Examples:
 * - 0 -> "Không đồng"
 * - 12500000 -> "Mười hai triệu năm trăm nghìn đồng chẵn"
 * - -500000 -> "Âm năm trăm nghìn đồng chẵn"
 */
export function numberToVietnameseWords(amount: number): string {
  if (!Number.isFinite(amount)) {
    return 'Không đồng';
  }

  const rounded = Math.round(amount);
  if (rounded === 0) {
    return 'Không đồng';
  }

  const isNegative = rounded < 0;
  let remaining = Math.abs(rounded);

  const groups: number[] = [];
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const words: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const groupValue = groups[i];
    if (groupValue === 0) continue;

    const isHighestGroup = i === groups.length - 1;
    const chunk = readThreeDigits(groupValue, !isHighestGroup);
    const unit = GROUP_UNITS[i] ?? '';
    words.push(unit ? `${chunk} ${unit}` : chunk);
  }

  const body = `${words.join(' ')} đồng chẵn`;
  if (isNegative) {
    return `Âm ${body}`;
  }
  return capitalizeFirst(body);
}
