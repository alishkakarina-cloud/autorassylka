import Fastify from 'fastify';

export function buildServer() {
  const app = Fastify({ logger: true });
  app.get('/health', async () => ({ ok: true }));
  return app;
}

const entry = process.argv[1]?.replace(/\\/g, '/').split('/').pop();
if (entry && import.meta.url.endsWith('/' + entry)) {
  buildServer()
    .listen({ port: 8090, host: '0.0.0.0' })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
