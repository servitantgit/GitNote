import { describe, expect, it } from 'vitest';
import { unpublishedChangesLabel } from './publish-language';

describe('unpublishedChangesLabel', () => {
  it('uses Ukrainian plural forms', () => {
    expect(unpublishedChangesLabel(1)).toBe('1 зміна ще не опубліковано');
    expect(unpublishedChangesLabel(3)).toBe('3 зміни ще не опубліковано');
    expect(unpublishedChangesLabel(5)).toBe('5 змін ще не опубліковано');
    expect(unpublishedChangesLabel(11)).toBe('11 змін ще не опубліковано');
    expect(unpublishedChangesLabel(21)).toBe('21 зміна ще не опубліковано');
  });
});
