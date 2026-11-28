import { randomUUID } from 'node:crypto';

/**
 * In-memory stand-in for Pizza 42's own commerce database. Everything here is
 * keyed by pizza42_customer_id, never by Auth0 user id or email.
 */
export const MENU = [
  { id: 'margherita', name: 'Margherita', emoji: '🍕', category: 'classics', priceCents: 1100, description: 'San Marzano tomato, fior di latte, basil' },
  { id: 'pepperoni', name: 'Pepperoni', emoji: '🔥', category: 'classics', priceCents: 1350, description: 'Crispy cup pepperoni, mozzarella, oregano' },
  { id: 'diavola', name: 'Diavola', emoji: '🌶️', category: 'spicy', priceCents: 1450, description: 'Spicy salami, chili oil, smoked provola' },
  { id: 'nduja', name: "'Nduja & Honey", emoji: '🍯', category: 'spicy', priceCents: 1550, description: 'Calabrian nduja, hot honey, ricotta' },
  { id: 'ortolana', name: 'Ortolana', emoji: '🥦', category: 'veggie', priceCents: 1300, description: 'Grilled zucchini, peppers, aubergine' },
  { id: 'the-42', name: 'The 42', emoji: '🌌', category: 'veggie', priceCents: 4200, description: 'Truffle, wild mushroom, the answer to everything' },
];

export function createStore() {
  const customers = new Map();

  const customer = (id) => {
    if (!customers.has(id)) {
      customers.set(id, {
        address: '42 Galaxy Way, Springfield',
        savedCard: { brand: 'Visa', last4: '4242' },
        orders: [],
      });
    }
    return customers.get(id);
  };

  return {
    getProfile(id) {
      const { address, savedCard } = customer(id);
      return { customerId: id, address, savedCard };
    },
    setAddress(id, address) {
      customer(id).address = address;
      return this.getProfile(id);
    },
    listOrders: (id) => customer(id).orders,
    addOrder(id, { lines, totalCents, paymentMethod }) {
      const { address, orders } = customer(id);
      const order = {
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        status: 'confirmed',
        lines,
        totalCents,
        paymentMethod,
        deliverTo: address,
      };
      orders.unshift(order);
      return order;
    },
  };
}
