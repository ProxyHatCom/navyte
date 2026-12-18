import test from 'node:test';
import assert from 'node:assert/strict';
import { hostOf, parseSites, hostMatches, siteRule, riskyLabel, actionRisk, redactSecrets } from '../../src/agent/guard.js';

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

test('guard: run_js results lose card numbers and secret field values', () => {
  const secrets = ['4111111111111111', '737', 'pa"ss\\word'];
  const out = redactSecrets(JSON.stringify({ card: '4111 1111 1111 1111', raw: '4111111111111111', cvc: '737', pw: 'pa"ss\\word', ok: 'Order #4471' }), secrets);
  assert.ok(!/4111/.test(out.replace('•••• 1111', '')), out);
  assert.ok(!out.includes('737') && !out.includes('ss\\\\word'), out);
  assert.ok(out.includes('Order #4471'));
  assert.equal(redactSecrets('no secrets here', ['ab', null]), 'no secrets here');
  // a card number split by markup in returned HTML (also JSON-escaped)
  const html = '<p>Card on file: <span class="g1">4532</span> <span>4470</span>\n<span>0558</span> <span>8316</span></p><p>Order 4471, 12 items</p>';
  for (const s of [html, JSON.stringify(html)]) {
    const r = redactSecrets(s);
    assert.ok(r.includes('•••• 8316') && !r.includes('4532') && !r.includes('0558'), r);
    assert.ok(r.includes('Order 4471, 12 items'), r);
  }
  // groups separated by no-break or thin spaces
  assert.ok(!redactSecrets('Card 4532\u00a04470\u00a00558\u00a08316').includes('0558'));
  // a number right after a word (two elements without a space between them)
  assert.ok(!redactSecrets('Corporate3714 492539 86632').includes('492539'));
  // a short numeric secret only as a whole number
  assert.equal(redactSecrets('Order 1234, code 123, 2028-01-05', ['123']), 'Order 1234, code ••••, 2028-01-05');
});

test('redactSecrets: secret values wrapped in char codes, split, reversed, base64 or hex are cut too', () => {
  const sec = ['4532447005588316', '582', 'k7Zq-plover-91'];
  const codes = (t) => [...t].map((c) => c.codePointAt(0));
  const out = redactSecrets(JSON.stringify({
    a: codes('4532447005588316'), b: codes('k7Zq-plover-91'), c: [...'4532447005588316'], d: [...'k7Zq-plover-91'].reverse().join(''),
    e: btoa('k7Zq-plover-91'), f: Buffer.from('k7Zq-plover-91').toString('hex'), g: codes('582').map((x) => '0x' + x.toString(16)),
  }), sec);
  for (const leak of ['4532', '52,53,51', 'k7Zq', '19-revolp', 'azdaWi1wbG92ZXItOTE', '6b375a71', '0x35']) assert.ok(!out.includes(leak), leak + ' in ' + out);
  assert.equal(redactSecrets('id 12854, total 1582, year 2026', sec), 'id 12854, total 1582, year 2026');
});

test('riskyLabel: pay / delete / send / publish buttons in es, pt, fr, zh, ja — and no false alarms', () => {
  const risky = ['Pagar ahora', 'Finalizar compra', 'Eliminar cuenta', 'Enviar mensaje', 'Publicar', 'Reservar mesa',
    'Comprar agora', 'Fazer pedido', 'Excluir conta', 'Apagar', 'Postar', 'Cancelar assinatura',
    'Payer maintenant', 'Passer la commande', 'Supprimer le compte', 'Envoyer', 'Publier', "S'abonner", 'Réserver',
    '立即购买', '提交订单', '删除', '发送', '发布', '去结算',
    '購入する', '注文を確定', '削除', '送信', '投稿する', '公開', 'お支払いへ進む',
    'Confirmar compra', 'Tramitar pedido', 'Compra ahora', 'Paga ahora', 'Suscríbete', 'Fechar pedido', 'Finalizar pedido', 'Concluir compra', 'Pagamento', 'Deletar conta',
    "Confirmer l'achat", 'Finaliser l’achat', 'レジに進む', '確定する'];
  for (const l of risky) assert.ok(riskyLabel(l), l);
  const safe = ['Designer', 'Ver detalles', 'Siguiente', 'Próximo', 'Paramètres', 'Accueil', 'Rechercher', '下一步', '搜索', '詳細を見る', '次へ', 'Español', 'Pagina 2', '注文履歴', '投稿一覧', '予約一覧', '支払い方法', '支付方式', '发布时间'];
  for (const l of safe) assert.equal(riskyLabel(l), '', l);
});
