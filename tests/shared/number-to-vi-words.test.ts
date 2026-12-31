import { describe, expect, it } from 'vitest';
import { numberToVietnameseWords } from '../../src/shared/number-to-vi-words';

describe('numberToVietnameseWords', () => {
  it('handles zero', () => {
    expect(numberToVietnameseWords(0)).toBe('Không đồng');
  });

  it('handles fifteen thousand', () => {
    expect(numberToVietnameseWords(15000)).toBe('Mười lăm nghìn đồng chẵn');
  });

  it('handles twelve million five hundred thousand', () => {
    expect(numberToVietnameseWords(12500000)).toBe('Mười hai triệu năm trăm nghìn đồng chẵn');
  });

  it('handles over one billion with zero hundred and zero tens', () => {
    expect(numberToVietnameseWords(1005000000)).toBe('Một tỷ không trăm linh năm triệu đồng chẵn');
  });

  it('handles one hundred and five thousand', () => {
    expect(numberToVietnameseWords(105000)).toBe('Một trăm linh năm nghìn đồng chẵn');
  });

  it('handles twenty-one thousand', () => {
    expect(numberToVietnameseWords(21000)).toBe('Hai mươi mốt nghìn đồng chẵn');
  });

  it('handles negative amounts', () => {
    expect(numberToVietnameseWords(-500000)).toBe('Âm năm trăm nghìn đồng chẵn');
  });
});
