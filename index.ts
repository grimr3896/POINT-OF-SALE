import express from 'express';
import { createServerApp } from './server.ts';

// Vercel detects this root entrypoint as the Express application.
// The existing server factory performs database initialization and registers
// every API route before returning the application.
const app = await createServerApp();

export default app;
