import { ApiError } from './errors.js';
import { MENU } from './store.js';

const PAYMENT_METHODS = ['cash', 'saved_card'];
const bad = (message) => new ApiError(400, 'invalid_request', message);

/** Validates the order and prices it server-side; client prices are ignored. */
export function parseOrder(body) {
  const { items, paymentMethod } = body ?? {};
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    throw bad(`paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}`);
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > MENU.length) {
    throw bad('items must be a non-empty list');
  }
  const seen = new Set();
  const lines = items.map((item) => {
    const pizza = MENU.find((p) => p.id === item?.id);
    if (!pizza || seen.has(pizza.id)) throw bad('items contains an unknown or repeated pizza');
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      throw bad('quantity must be between 1 and 20');
    }
    seen.add(pizza.id);
    return { id: pizza.id, name: pizza.name, quantity: item.quantity, unitPriceCents: pizza.priceCents };
  });
  const totalCents = lines.reduce((sum, l) => sum + l.quantity * l.unitPriceCents, 0);
  return { lines, totalCents, paymentMethod };
}

export function parseAddress(body) {
  const address = typeof body?.address === 'string' ? body.address.trim() : '';
  if (address.length < 5 || address.length > 200) throw bad('address must be 5-200 characters');
  return address;
}
