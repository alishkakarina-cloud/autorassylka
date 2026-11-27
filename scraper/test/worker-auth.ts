// Общий секрет для тестов маршрутов /jobs/*: воркер без него отвечает 401.
process.env.INBOUND_SECRET = 'test-worker-secret';
export const AUTH = { 'x-worker-secret': 'test-worker-secret' };
