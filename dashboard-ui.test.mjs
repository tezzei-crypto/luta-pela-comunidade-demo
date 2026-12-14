import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {JSDOM} from 'jsdom';

const portal = file => fs.readFileSync(new URL('./dist/portal/' + file, import.meta.url), 'utf8');

test('Painel separa medidas e uniformes opcionais da situação das inscrições', async t => {
  const dom = new JSDOM(portal('index.html'), {
    url: 'https://example.test/administracao/',
    runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.$ = id => w.document.getElementById(id);
  w.el = (tag, text, attrs = {}) => {
    const node = w.document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
    return node;
  };
  w.action = fn => fn;
  const data = {
    approved: 8, students: 8, incomplete: 8, units: [], documents: 0,
    registrations: {pending: 3, needs_info: 1, period_received: 4},
    generated_at: '2026-01-01T12:00:00Z'
  };
  w.api = async () => data;
  w.eval(portal('admin.js') + '\nwindow.renderDashboard = dashboard;');
  for (const role of ['admin', 'secretary']) {
    w.me = {role};
    for (const count of [8, 2, 0]) {
      data.incomplete = count;
      await w.renderDashboard();
      const cards = [...w.$('dashboard-cards').children];
      assert.deepEqual(cards.map(c => c.querySelector('p').textContent), [
        'Alunos aprovados', 'Inscrições pendentes', 'Complementações', 'Medidas e uniformes pendentes'
      ]);
      assert.deepEqual(cards.map(c => Number(c.querySelector('strong').textContent)), [8, 3, 1, count]);
      assert.match(cards[3].querySelector('small').textContent, /opcionais/i);
    }
  }
});
