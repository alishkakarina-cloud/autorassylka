import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { extractEmails, extractSocialLinks, isPrivateAddress, assertSafeUrl, enrichFromWebsite } from '../src/enrich/website';

const html = readFileSync(new URL('./fixtures/site-coffee.html', import.meta.url), 'utf8');

describe('extractEmails', () => {
  it('keeps real emails, drops images/example/sentry, site domain first, dedupes', () => {
    expect(extractEmails(html, 'coffee.kg')).toEqual(['info@coffee.kg', 'sales@gmail.com']);
  });
  it('sorts own domain first', () => {
    expect(extractEmails('a@gmail.com b@shop.kg', 'shop.kg')).toEqual(['b@shop.kg', 'a@gmail.com']);
  });
  it('ignores platform domains', () => {
    expect(extractEmails('x@wixpress.com y@domain.com z@email.com q@sentry-next.wixpress.com', null)).toEqual([]);
  });
  it('empty when none', () => expect(extractEmails('<p>hi</p>', 'a.kg')).toEqual([]));
});

describe('extractSocialLinks', () => {
  it('finds instagram', () => expect(extractSocialLinks(html)).toEqual({ instagram: 'coffee_bishkek' }));
  it('skips reserved paths', () =>
    expect(extractSocialLinks('<a href="https://instagram.com/p/abc">')).toEqual({ instagram: null }));
});

describe('SSRF guard', () => {
  it.each(['10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1', '127.0.0.1', '169.254.169.254', '::1', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1'])(
    'private %s',
    (a) => expect(isPrivateAddress(a)).toBe(true),
  );
  it.each(['8.8.8.8', '172.32.0.1', '93.184.216.34', '2606:4700::1111'])('public %s', (a) =>
    expect(isPrivateAddress(a)).toBe(false),
  );
  it.each(['file:///etc/passwd', 'ftp://a.com', 'http://scraper', 'http://localhost', 'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/'])(
    'rejects %s',
    (u) => expect(() => assertSafeUrl(u)).toThrow(),
  );
  it('allows public', () => expect(assertSafeUrl('https://coffee.kg/x').hostname).toBe('coffee.kg'));
  it('enrichFromWebsite on private target returns nulls without throwing', async () => {
    expect(await enrichFromWebsite('http://127.0.0.1:1/')).toEqual({ email: null, instagram: null });
    expect(await enrichFromWebsite('http://localhost/')).toEqual({ email: null, instagram: null });
  });
});
