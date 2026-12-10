import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  stages: [
    { duration: "15s", target: 10 },
    { duration: "30s", target: 25 },
    { duration: "15s", target: 0 },
  ],
  thresholds: {
    http_req_duration: ["p(95)<2000"],
    http_req_failed: ["rate<0.01"],
  },
};

const BASE_URL = __ENV.VELORA_URL || "http://localhost:3000";

export default function () {
  const healthRes = http.get(`${BASE_URL}/api/health`);
  check(healthRes, {
    "health status is 200 or 503": (r) => r.status === 200 || r.status === 503,
  });

  const runRes = http.post(
    `${BASE_URL}/api/run`,
    JSON.stringify({
      language: "python",
      code: 'print("load test ok")',
      stdin: "",
    }),
    {
      headers: { "Content-Type": "application/json" },
    },
  );

  check(runRes, {
    "run returns valid status": (r) =>
      r.status === 200 || r.status === 429 || r.status === 503,
  });

  sleep(1);
}
