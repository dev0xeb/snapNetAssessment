import http from 'k6/http';
import { check, sleep } from 'k6';
import { uuidv4 } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

export const options = {
  scenarios: {
    burst: {
      executor: 'constant-arrival-rate',
      rate: 200,
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 50,
      maxVUs: 100,
    },
  },
};

const BASE_URL = 'http://localhost:3000/api';
const TENANT_ID = '00000000-0000-0000-0000-000000000000'; // Mock/Initial Tenant
const CAMPAIGN_ID = '11111111-1111-1111-1111-111111111111'; // Mock/Initial Campaign

export default function () {
  const payload = JSON.stringify({
    campaign_id: CAMPAIGN_ID,
    user_id: uuidv4(),
    idempotency_key: uuidv4(),
  });

  const params = {
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-ID': TENANT_ID,
    },
  };

  const res = http.post(`${BASE_URL}/orders`, payload, params);

  check(res, {
    'is status 200 or 400': (r) => r.status === 200 || r.status === 400,
    'is not 5xx': (r) => r.status < 500,
  });
}
