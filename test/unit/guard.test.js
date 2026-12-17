import test from 'node:test';
import assert from 'node:assert/strict';
import { hostOf, parseSites, hostMatches, siteRule, riskyLabel, actionRisk } from '../../src/agent/guard.js';

test('site lists: parsing, subdomains, block vs act-only', () => {
  assert.deepEqual(parseSites('https://www.Bank.com/login\n*.paypal.com # money\n\n# off\nmail.google.com'), ['bank.com', 'paypal.com', 'mail.google.com']);
  assert.equal(hostOf('https://www.bank.com/x'), 'bank.com');
  assert.equal(hostOf('chrome://settings'), '');
  assert.ok(hostMatches('online.bank.com', 'bank.com'));
  assert.ok(!hostMatches('notbank.com', 'bank.com'));
  const s = { blockSites: 'bank.com', onlySites: '' };
  assert.equal(siteRule(s, 'https://online.bank.com/'), 'blocked');
  assert.equal(siteRule(s, 'https://example.com/'), null);
  const only = { blockSites: '', onlySites: 'example.com' };
  assert.equal(siteRule(only, 'https://example.com/a'), null);
  assert.equal(siteRule(only, 'https://other.org/'), 'readonly');
  assert.equal(siteRule(only, 'about:blank'), null);
});

test('risky labels in English and Russian, harmless ones pass', () => {
  for (const t of ['Place order', 'Pay now', 'Buy now', 'Delete account', 'Send', 'Оплатить', 'Удалить письмо', 'Отправить', 'Оформить заказ', 'Перевести 500 ₽']) assert.ok(riskyLabel(t), t);
  for (const t of ['Search', 'Next', 'Archive', 'Postcode', 'Найти', 'Далее', 'Архивировать', 'Sender name']) assert.equal(riskyLabel(t), '', t);
});

test('actionRisk: clicks, Enter in checkout forms, secret fields, strict submits', () => {
  assert.equal(actionRisk({ action: 'click', id: 1 }, { text: 'Pay $20', tag: 'button' }).kind, 'risky');
  assert.equal(actionRisk({ action: 'click', id: 1 }, { text: 'Next', tag: 'button', submit: true, inForm: true }), null);
  assert.equal(actionRisk({ action: 'click', id: 1 }, { text: 'Next', tag: 'button', submit: true, inForm: true }, { strict: true }).kind, 'submit');
  assert.equal(actionRisk({ action: 'type', id: 2, text: 'x' }, { tag: 'input', password: true }).kind, 'secret');
  assert.equal(actionRisk({ action: 'type', id: 2, text: '4111' }, { tag: 'input', card: true }).label, 'card field');
  assert.equal(actionRisk({ action: 'type', id: 3, text: 'q' }, { tag: 'input', inForm: true, formSubmit: 'Search' }), null);
  assert.equal(actionRisk({ action: 'type', id: 3, text: 'q', enter: true }, { tag: 'input', inForm: true, formSubmit: 'Place order' }).kind, 'risky');
  assert.equal(actionRisk({ action: 'key', key: 'Enter' }, { tag: 'input', inForm: true, formSubmit: 'Оплатить' }).kind, 'risky');
  assert.equal(actionRisk({ action: 'key', key: 'Escape' }, { tag: 'button', text: 'Delete' }), null);
  assert.equal(actionRisk({ action: 'scroll' }, { text: 'Delete' }), null);
  assert.equal(actionRisk({ action: 'click', x: 1, y: 2 }, null), null);
});

test('maskCards: Luhn-valid card numbers keep only the last 4 digits', async () => {
  const { maskCards } = await import('../../src/agent/guard.js');
  assert.equal(maskCards('Pay with 4111 1111 1111 1111 now'), 'Pay with •••• 1111 now');
  assert.equal(maskCards('order 1234567890123'), 'order 1234567890123'); // not a card (Luhn fails)
  assert.equal(maskCards(''), '');
});
