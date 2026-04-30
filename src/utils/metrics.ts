import { Counter, Histogram, register } from 'prom-client';

export const orderTotalCounter = new Counter({
  name: 'flashsale_orders_total',
  help: 'Total number of order attempts',
  labelNames: ['status', 'reason'],
});

export const orderLatencyHistogram = new Histogram({
  name: 'flashsale_order_latency_seconds',
  help: 'Latency of order processing in seconds',
  buckets: [0.01, 0.05, 0.1, 0.5, 1, 2, 5],
});

export const requestCounter = new Counter({
  name: 'flashsale_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'path', 'status_code'],
});

export const metrics = {
  orderTotalCounter,
  orderLatencyHistogram,
  requestCounter,
};
