import { describe, expect, it } from 'vitest';
import { codeFrom, parseCoords, parseImport } from './coords';
import { parseStationToken } from './qr';

describe('parseCoords', () => {
  it('reads typed positions and Google Maps links', () => {
    expect(parseCoords('20.5, 10.25')).toEqual([10.25, 20.5]);
    expect(parseCoords(' (-20.5 10.25) ')).toEqual([10.25, -20.5]);
    expect(parseCoords('https://www.google.com/maps/@20.5,10.25,15z')).toEqual([10.25, 20.5]);
    expect(parseCoords('https://maps.google.com/?q=20.5,10.25')).toEqual([10.25, 20.5]);
    expect(parseCoords('https://www.google.com/maps/place/X/@1.5,2.5,15z/data=!3d20.5!4d10.25')).toEqual([10.25, 20.5]);
  });
  it('refuses anything else', () => {
    for (const t of ['', 'beach', '20.5', '95.1, 10.2', 'https://maps.app.goo.gl/abc']) expect(parseCoords(t)).toBeNull();
  });
});

describe('parseImport', () => {
  it('reads a name with an optional code and position', () => {
    expect(parseImport('Tap 1\nTap 2, dk-test-02\n\nTap 3, 417, 20.5, 10.25\nTap 4, 20.5, 10.25')).toEqual([
      { name: 'Tap 1', location: null },
      { name: 'Tap 2', location: null, code: { kind: 'qr', code: 'dk-test-02', enabled: true } },
      { name: 'Tap 3', location: [10.25, 20.5], code: { kind: 'number', code: '417', enabled: true } },
      { name: 'Tap 4', location: [10.25, 20.5] },
    ]);
  });
});

describe('station codes', () => {
  it('reads our links, and passes any other code on as it is', () => {
    expect(parseStationToken('https://app.example/r/dk-test-01')).toBe('dk-test-01');
    expect(parseStationToken('https://old.example/r/dk-test-01/')).toBe('dk-test-01');
    expect(parseStationToken(' 417 ')).toBe('417');
    expect(parseStationToken('https://dispenser.example/unit?id=42')).toBe('https://dispenser.example/unit?id=42');
    expect(parseStationToken('UNIT 42')).toBe('UNIT 42');
    expect(parseStationToken('  ')).toBeNull();
    expect(parseStationToken('x'.repeat(301))).toBeNull();
  });
  it('are recognised by kind', () => {
    expect([codeFrom('417').kind, codeFrom('dk-test-01').kind, codeFrom('https://a.example/x').kind]).toEqual(['number', 'qr', 'extra']);
  });
});
