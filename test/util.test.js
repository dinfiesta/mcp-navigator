import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEuro, parseRating, discountPct } from '../src/util.js';

test('parseEuro handles Spanish number formats', () => {
  assert.equal(parseEuro('29,99 €'), 29.99);
  assert.equal(parseEuro('Precio de la oferta: 44,99 €'), 44.99);
  assert.equal(parseEuro('1.234,56 €'), 1234.56);
  assert.equal(parseEuro('119€'), 119);
  assert.equal(parseEuro(''), null);
  assert.equal(parseEuro(undefined), null);
});

test('parseRating reads "x de 5 estrellas"', () => {
  assert.equal(parseRating('3,7 de 5 estrellas'), 3.7);
  assert.equal(parseRating('5 de 5 estrellas'), 5);
  assert.equal(parseRating(''), null);
});

test('discountPct', () => {
  assert.equal(discountPct(29.99, 74.99), 60);
  assert.equal(discountPct(100, 100), null);
  assert.equal(discountPct(null, 10), null);
});
