import Stripe from 'stripe';

export const STRIPE_API_VERSION = '2026-08-26.dahlia';

export function stripeClient() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw Object.assign(new Error('stripe_config_missing'), { status: 503 });
  }
  return new Stripe(key, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 1, timeout: 10000 });
}
