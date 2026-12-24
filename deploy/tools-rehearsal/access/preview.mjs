import { createServer } from 'node:http';
import { createGate } from './gate.mjs';

const address = '127.0.0.1';
const port = 18200;
const origin = `http://${address}:${port}`;
const tool = process.argv[2] ?? 'mailpit';
const server = createServer(createGate({ origin, tool, preview: true }));
server.listen(port, address, () => console.log(`${origin}/auth/`));
